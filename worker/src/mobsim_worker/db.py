"""The database connection of a run: one that comes back after a short outage.

A run lasts hours, and the database may be away for a moment meanwhile (a restart of PostgreSQL, a network
blip). ``LiveConnection`` opens a new connection when the old one is gone, and raises ``ConnectionLost``:
what may be missed (progress, a heartbeat) is left for the next time, and what must be saved (results, how the
run ended) is tried again with ``until_back``.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Any, Protocol

import psycopg
import structlog

log = structlog.get_logger("mobsim_worker")

#: Seconds after a failed attempt to reach the database during which no other is made: a run that asks every
#: second whether to stop does not spend its time connecting.
RECONNECT_WAIT_S = 2.0

#: Longest the worker tries to save a run's results or end while the database is away, s.
OUTAGE_LIMIT_S = 900.0

#: Longest wait between two of those tries, s.
MAX_WAIT_S = 15.0

#: Errors of a server that is stopping or starting: the connection is, or is about to be, closed.
GOING_DOWN = (
    psycopg.errors.AdminShutdown,
    psycopg.errors.CrashShutdown,
    psycopg.errors.CannotConnectNow,
)


class ConnectionLost(psycopg.OperationalError):
    """The database cannot be reached now; the same statement may work a moment later."""


class RawConnection(Protocol):
    """The part of an autocommit psycopg connection a ``LiveConnection`` uses."""

    @property
    def closed(self) -> bool: ...  # noqa: D102

    def execute(self, query: Any, params: Any = ...) -> Any: ...  # noqa: D102

    def close(self) -> None: ...  # noqa: D102


class Stop(Protocol):
    """Set when the worker is stopping."""

    def is_set(self) -> bool: ...  # noqa: D102

    def wait(self, timeout: float | None = None) -> bool: ...  # noqa: D102


class LiveConnection:
    """A connection that is opened again when it was lost. Safe to use from several threads."""

    def __init__(
        self,
        conn: RawConnection,
        connect: Callable[[], RawConnection],
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        """Start from an open connection.

        Args:
            conn: The open connection; its owner closes it.
            connect: Opens another one; raises ``psycopg.OperationalError`` when it cannot.
            clock: The time in seconds, for the wait between attempts.
        """
        self._first = conn
        self._conn = conn
        self._connect = connect
        self._clock = clock
        self._lock = threading.Lock()
        self._retry_at = 0.0

    @property
    def renewed(self) -> bool:
        """Whether the connection it started from was lost and replaced."""
        return self._conn is not self._first

    def execute(self, query: Any, params: Any = None) -> Any:
        """Run one statement, on a new connection when the last one was lost.

        Raises:
            ConnectionLost: The connection was lost during the statement (which may or may not have run), or
                no new one can be opened now.
            psycopg.Error: The statement failed for another reason.
        """
        conn = self._open()
        try:
            return conn.execute(query, params)
        except (psycopg.OperationalError, psycopg.InterfaceError) as e:
            if isinstance(e, GOING_DOWN):
                conn.close()
            if conn.closed:
                raise ConnectionLost(str(e) or type(e).__name__) from e
            raise

    def close(self) -> None:
        """Close the connection it opened itself, if any."""
        if self.renewed:
            self._conn.close()

    def _open(self) -> RawConnection:
        with self._lock:
            if not self._conn.closed:
                return self._conn
            if self._clock() < self._retry_at:
                raise ConnectionLost("the database is not reachable")
            try:
                new = self._connect()
            except psycopg.OperationalError as e:
                self._retry_at = self._clock() + RECONNECT_WAIT_S
                raise ConnectionLost(str(e) or type(e).__name__) from e
            self._conn = new
            log.info("connected to the database again")
            return new


def until_back[T](do: Callable[[], T], stop: Stop, limit_s: float | None = None) -> T:
    """Do something with the database, again and again while the connection is lost.

    Args:
        do: What to do. It may run twice (a connection can be lost after the statement ran), so it must give
            the same either way.
        stop: Set when the worker is stopping: then it is tried once more and no longer waited for.
        limit_s: How long to go on; ``OUTAGE_LIMIT_S`` by default.

    Returns:
        What ``do`` returned.

    Raises:
        ConnectionLost: The database did not come back in time.
    """
    limit = OUTAGE_LIMIT_S if limit_s is None else limit_s
    began = time.monotonic()
    wait = 1.0
    while True:
        last = stop.is_set() or time.monotonic() - began >= limit
        try:
            return do()
        except ConnectionLost as e:
            if last:
                raise
            log.warning("database not reachable, trying again", error=str(e).splitlines()[0], retry_s=wait)
            stop.wait(wait)
            wait = min(wait * 2, MAX_WAIT_S)
