"""The run's database connection comes back after an outage (``db.py``); a bad job does not end the worker."""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

import psycopg
import pytest

from mobsim_worker import db, main, runner
from mobsim_worker.config import WorkerConfig
from mobsim_worker.db import ConnectionLost, LiveConnection, until_back
from mobsim_worker.queue import FAIL, FETCH, READY


class Conn:
    """A connection that answers with its name until it is cut."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.closed = False
        self.error: Exception | None = None

    def cut(self, error: Exception, closed: bool = True) -> None:
        self.error = error
        self._closes = closed

    def execute(self, query: Any, params: Any = None) -> str:
        if self.error is not None:
            self.closed = self.closed or self._closes
            raise self.error
        return self.name

    def close(self) -> None:
        self.closed = True


class Server:
    """Opens numbered connections while it is up."""

    def __init__(self) -> None:
        self.up = True
        self.asked = 0

    def connect(self) -> Conn:
        self.asked += 1
        if not self.up:
            raise psycopg.OperationalError("connection refused")
        return Conn(f"new {self.asked}")


class NoWait(threading.Event):
    waits = 0

    def wait(self, timeout: float | None = None) -> bool:
        self.waits += 1
        return self.is_set()


def test_opens_a_new_connection_when_the_old_one_is_lost() -> None:
    first, server = Conn("first"), Server()
    live = LiveConnection(first, server.connect)
    assert live.execute("SELECT 1") == "first" and not live.renewed
    first.cut(psycopg.OperationalError("server closed the connection unexpectedly"))
    with pytest.raises(ConnectionLost):
        live.execute("SELECT 1")
    assert live.execute("SELECT 1") == "new 1" and live.renewed


def test_a_server_that_shuts_down_counts_as_lost_at_once() -> None:
    first, server = Conn("first"), Server()
    live = LiveConnection(first, server.connect)
    first.cut(psycopg.errors.AdminShutdown("terminating connection"), closed=False)
    with pytest.raises(ConnectionLost):
        live.execute("SELECT 1")
    assert first.closed and live.execute("SELECT 1") == "new 1"


def test_an_error_of_the_statement_itself_is_not_an_outage() -> None:
    first = Conn("first")
    live = LiveConnection(first, Server().connect)
    first.cut(psycopg.errors.DiskFull("no space left"), closed=False)
    with pytest.raises(psycopg.errors.DiskFull):
        live.execute("SELECT 1")
    assert not live.renewed


def test_does_not_try_to_connect_at_every_statement_while_the_server_is_down() -> None:
    first, server, now = Conn("first"), Server(), [100.0]
    first.closed, server.up = True, False
    live = LiveConnection(first, server.connect, clock=lambda: now[0])
    for _ in range(5):
        with pytest.raises(ConnectionLost):
            live.execute("SELECT 1")
    assert server.asked == 1
    now[0] += db.RECONNECT_WAIT_S
    server.up = True
    assert live.execute("SELECT 1") == "new 2"


def test_until_back_tries_again_only_for_a_lost_connection() -> None:
    left = [2]

    def lost_twice() -> str:
        if left[0]:
            left[0] -= 1
            raise ConnectionLost("gone")
        return "saved"

    stop = NoWait()
    assert until_back(lost_twice, stop) == "saved" and stop.waits == 2

    def refused() -> None:
        raise psycopg.errors.CheckViolation("too large")

    with pytest.raises(psycopg.errors.CheckViolation):
        until_back(refused, stop)
    assert stop.waits == 2


def test_until_back_gives_up_after_its_limit_or_when_the_worker_stops() -> None:
    def gone() -> None:
        raise ConnectionLost("gone")

    with pytest.raises(ConnectionLost):
        until_back(gone, NoWait(), limit_s=0.0)
    stopping = NoWait()
    stopping.set()
    with pytest.raises(ConnectionLost):
        until_back(gone, stopping)
    assert stopping.waits == 0


class Rows:
    rowcount = 1

    def __init__(self, row: Any) -> None:
        self.row = row

    def fetchone(self) -> Any:
        return self.row


class QueueConn:
    """The worker's connection with two jobs in the queue; the first names something that is not a run."""

    closed = False

    def __init__(self, stop: threading.Event) -> None:
        self.stop = stop
        self.jobs = [("job-1", {"runId": "not a uuid"}, 0, 0.0), ("job-2", {"runId": "gone"}, 0, 0.0)]
        self.failed: list[str] = []
        self.taken: list[str] = []

    def __enter__(self) -> QueueConn:
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def close(self) -> None:
        self.closed = True

    def execute(self, sql: str, params: Any = None) -> Rows:
        if sql == READY:
            return Rows((True,))
        if sql == FETCH:
            if not self.jobs:
                self.stop.set()
                return Rows(None)
            return Rows(self.jobs.pop(0))
        if sql in (runner.TAKE, runner.SETTLE) and params["id"] == "not a uuid":
            raise psycopg.errors.InvalidTextRepresentation("invalid input syntax for type uuid")
        if sql == runner.TAKE:
            self.taken.append(params["id"])
            return Rows(None)
        if sql == FAIL:
            self.failed.append(params["id"])
        return Rows(None)


def test_a_job_that_cannot_be_run_fails_and_the_worker_goes_on(tmp_path: Path) -> None:
    # Code review 30 Dec 2026: an error of the database other than a lost connection ended the worker process.
    stop = threading.Event()
    conn = QueueConn(stop)
    cfg = WorkerConfig(db_host="db", db_password="x", data_dir=tmp_path)
    main.work(cfg, stop, lambda _cfg: conn)  # type: ignore[arg-type,return-value]
    assert conn.failed == ["job-1"]
    assert conn.taken == ["gone"]
