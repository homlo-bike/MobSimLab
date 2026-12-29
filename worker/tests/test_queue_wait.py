"""The worker asks whether the run queue exists before polling it."""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

from mobsim_worker import main
from mobsim_worker.config import WorkerConfig
from mobsim_worker.queue import CAN_READ_MIGRATIONS, MIGRATIONS_IN, READY


class Rows:
    def __init__(self, row: Any) -> None:
        self.row = row

    def fetchone(self) -> Any:
        return self.row


class FakeConn:
    """Answers the readiness question 'no' twice, then 'yes'; records every statement."""

    def __init__(self, stop: threading.Event) -> None:
        self.stop = stop
        self.sql: list[str] = []
        self.ready_answers = [False, False, True]

    def __enter__(self) -> FakeConn:
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def execute(self, sql: str, params: Any = None) -> Rows:
        self.sql.append(sql)
        if sql == READY:
            return Rows((self.ready_answers.pop(0),))
        self.stop.set()  # the first real poll ends the test
        return Rows(None)


def test_does_not_poll_the_queue_until_it_exists(tmp_path: Path, monkeypatch: Any) -> None:
    monkeypatch.setattr(main, "IDLE_WAIT_S", 0.001)
    stop = threading.Event()
    conn = FakeConn(stop)
    cfg = WorkerConfig(db_host="db", db_password="x", data_dir=tmp_path)
    main.work(cfg, stop, lambda _cfg: conn)  # type: ignore[arg-type,return-value]
    assert conn.sql[:3] == [READY, READY, READY]
    assert "pgboss.job" in conn.sql[3] and conn.sql[3] != READY
    assert len(conn.sql) == 4


class MigrationsConn(FakeConn):
    """Lets the worker read the migrations only on the second ask, and has one of two applied on the third."""

    def __init__(self, stop: threading.Event) -> None:
        super().__init__(stop)
        self.ready_answers = [True]
        self.can_read = [False, True, True]
        self.applied = [1, 2]

    def execute(self, sql: str, params: Any = None) -> Rows:
        if sql == CAN_READ_MIGRATIONS:
            self.sql.append(sql)
            return Rows((self.can_read.pop(0),))
        if sql == MIGRATIONS_IN:
            self.sql.append(sql)
            assert params == {"names": ["0001_a.sql", "0002_b.sql"]}
            return Rows((self.applied.pop(0),))
        return super().execute(sql, params)


def test_takes_no_run_until_its_migrations_are_applied(tmp_path: Path, monkeypatch: Any) -> None:
    monkeypatch.setattr(main, "IDLE_WAIT_S", 0.001)
    folder = tmp_path / "migrations"
    folder.mkdir()
    for name in ("0002_b.sql", "0001_a.sql", "README.md", "draft.sql"):
        (folder / name).write_text("")
    stop = threading.Event()
    conn = MigrationsConn(stop)
    cfg = WorkerConfig(db_host="db", db_password="x", data_dir=tmp_path, migrations_dir=folder)
    main.work(cfg, stop, lambda _cfg: conn)  # type: ignore[arg-type,return-value]
    can, count = CAN_READ_MIGRATIONS, MIGRATIONS_IN
    assert conn.sql[:5] == [can, can, count, can, count]
    assert conn.sql[5] == READY
    assert "pgboss.job" in conn.sql[6]


def test_no_migrations_folder_means_no_wait(tmp_path: Path) -> None:
    assert main.migration_names(None) == []
    assert main.migration_names(tmp_path / "missing") == []
