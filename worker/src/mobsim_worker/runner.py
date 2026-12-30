"""Runs one simulation run job: takes the run, runs it, writes progress and the result, settles the job.

The run's row in ``simulation.run`` is the source of truth. The worker only starts a run that is still
``queued`` (a planner may have cancelled it), writes only while it is ``running`` on the worker's own job (a
run may have been resumed on another worker meanwhile), and settles the run before the job, so the API never
shows a finished job with an open run. A short database outage does not end a run (``db.py``).
"""

from __future__ import annotations

import gzip
import json
import shutil
import threading
import time
import traceback
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any, Protocol

import psycopg
import structlog
from psycopg.types.json import Jsonb

from mobsim_worker.db import ConnectionLost, until_back
from mobsim_worker.jobs.calendar import run_calendar
from mobsim_worker.jobs.capacity import KernelLoader, load_kernel, run_capacity
from mobsim_worker.jobs.demand import RunFile, run_demand_job, street_tiles, with_tiles
from mobsim_worker.jobs.dwells import plan_dwells, with_stop_dwells
from mobsim_worker.jobs.own_process import StepStopped, run_apart
from mobsim_worker.jobs.simulation import StepFailed
from mobsim_worker.jobs.sweep import run_sweep
from mobsim_worker.queue import Connection, Job, Queue

if TYPE_CHECKING:
    from mobsim_worker.jobs.line_design import DemandLoader
    from mobsim_worker.jobs.road.demand_matrix import Loader as RoadMatrixLoader

#: Runs the road simulation: settings, scenario, street tiles, reporter (``jobs/road/job.py`` ``run_road``).
RoadRunner = Callable[[Any, Any, list[str], Any], tuple[str, dict[str, Any], bytes | None]]

log = structlog.get_logger("mobsim_worker")

#: Seconds between heartbeats while a run is running (the queue fails a job after 120 s without one). They
#: come from a timer, not from the run's progress, as some steps (background traffic, netconvert) report
#: nothing for minutes.
HEARTBEAT_EVERY_S = 30.0

#: Seconds between checks of ``cancel_requested`` while a run reports progress.
CANCEL_CHECK_EVERY_S = 1.0

#: A run that reports progress keeps its job: the job's time limit (6 h when it is queued,
#: apps/api/src/simulation/queue.ts) is moved to this long after the latest progress, at most every
#: ``EXTEND_EVERY_S``. Only a run with no progress at all for this long is cut.
NO_PROGRESS_LIMIT_S = 6 * 3600
EXTEND_EVERY_S = 300.0

#: Why a simulation stopped when its job was taken from it or the worker stopped: it is paused, so Resume goes
#: on from where it was.
PAUSED_STOPPED = (
    "the server stopped this run before it finished (the worker restarted, or the run made no progress for "
    "6 hours); Resume goes on from where it stopped"
)

#: A run that waited at least this long for a worker is logged as a warning (seconds).
SLOW_QUEUE_S = 10.0

STOPPED = "the background worker was stopped before the run finished; start it again"

# A resumed simulation keeps when it first started, and reads the steps it has done from its result. The run
# is noted as on this job (the API writes the job's id too, but maybe only after the worker took it); a run
# queued again on another job is left to that one. A run already running on this very job was taken by this
# worker, whose connection was lost before the answer came.
TAKE = """
UPDATE simulation.run
SET status = 'running', started_at = COALESCE(started_at, now()), job_id = %(job)s::uuid
WHERE id = %(id)s::uuid
  AND ((status = 'queued' AND job_id IS NULL)
    OR (status IN ('queued', 'running') AND job_id = %(job)s::uuid))
RETURNING kind, input, network, lines, cancel_requested, result,
  (SELECT data FROM simulation.street_tiles t WHERE t.id = tiles_id)
"""

PROGRESS = """
UPDATE simulation.run SET progress = %(progress)s, result = %(result)s
WHERE id = %(id)s::uuid AND status = 'running' AND job_id = %(job)s::uuid
"""

# Settling twice the same way changes nothing (the connection may be lost after the first).
SETTLE = """
UPDATE simulation.run
SET status = %(status)s, progress = NULL, result = %(result)s, error = %(error)s, finished_at = now()
WHERE id = %(id)s::uuid AND status IN ('running', %(status)s) AND job_id = %(job)s::uuid
"""


class StopSignal(Protocol):
    """Set when the worker is stopping (a ``threading.Event`` or a ``multiprocessing`` event)."""

    def is_set(self) -> bool: ...  # noqa: D102

    def wait(self, timeout: float | None = None) -> bool: ...  # noqa: D102


# A file already there is kept: it was saved just before the connection was lost, or, for the Ridership step's
# trips (``od.omx``, saved with the simulation for line design), before a pause.
SAVE_FILE = """
INSERT INTO simulation.run_file (run_id, name, media_type, content)
SELECT id, %(name)s, %(media_type)s, %(content)s FROM simulation.run
WHERE id = %(id)s::uuid AND status = 'running' AND job_id = %(job)s::uuid
ON CONFLICT DO NOTHING
"""

REPLAY = """
INSERT INTO simulation.run_replay (run_id, data)
SELECT id, %(data)s FROM simulation.run
WHERE id = %(id)s::uuid AND status = 'running' AND job_id = %(job)s::uuid
ON CONFLICT DO NOTHING
"""

# Whether to stop, whether to pause, and whether the run is on another job now (it was resumed elsewhere).
CANCELLED = """
SELECT cancel_requested OR status <> 'running', pause_requested, job_id IS DISTINCT FROM %(job)s::uuid
FROM simulation.run WHERE id = %(id)s::uuid
"""

# A part of a simulation's replay; a step run again after a pause replaces its part.
LOAD_PART = """
SELECT data FROM simulation.run_replay_part WHERE run_id = %(id)s::uuid AND part = %(part)s
"""

PART = """
INSERT INTO simulation.run_replay_part (run_id, part, data)
SELECT id, %(part)s, %(data)s FROM simulation.run
WHERE id = %(id)s::uuid AND status = 'running' AND job_id = %(job)s::uuid
ON CONFLICT (run_id, part) DO UPDATE SET data = EXCLUDED.data, created_at = now()
"""


class RunReporter:
    """Writes a run's progress to its row, beats the job's heartbeat and tells the run when to stop.

    The heartbeat is beaten from a timer thread between ``start`` and ``close``, on the same connection
    (psycopg serialises statements from several threads on one connection).
    """

    def __init__(
        self,
        conn: Connection,
        queue: Queue,
        job: Job,
        run_id: str,
        stop: StopSignal,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        """Create a reporter for one run."""
        self.conn = conn
        self.queue = queue
        self.job = job
        self.run_id = run_id
        self.stop = stop
        self.clock = clock
        self.cancelled = False
        self.paused = False
        self.lost = False
        self._checked = -CANCEL_CHECK_EVERY_S
        self._extended = clock()
        self._closed = threading.Event()
        self._timer: threading.Thread | None = None

    def start(self) -> None:
        """Beat the job's heartbeat every ``HEARTBEAT_EVERY_S`` until ``close``, whatever the run is doing."""
        self._timer = threading.Thread(
            target=self._beat_until_closed,
            args=(HEARTBEAT_EVERY_S,),
            name=f"heartbeat-{self.job.id}",
            daemon=True,
        )
        self._timer.start()

    def close(self) -> None:
        """Stop the heartbeat timer and wait for it, so it never touches the connection after the run."""
        self._closed.set()
        if self._timer is not None:
            self._timer.join()
            self._timer = None

    def beat(self) -> None:
        """Beat the job's heartbeat once; if the job is no longer this worker's, the run should stop."""
        if not self.queue.touch(self.job):
            self.lost = True

    def _beat_until_closed(self, every_s: float) -> None:
        while not self._closed.wait(every_s) and not self.lost:
            try:
                self.beat()
            except Exception as e:  # noqa: BLE001 (one failed beat is not the last: the next may get through)
                log.warning("heartbeat failed", job=self.job.id, error=str(e) or type(e).__name__)

    def report(self, step: dict[str, Any], result: dict[str, Any]) -> None:
        """Save the current step and what the run has found so far, and keep the job while it progresses.

        While the database is away the run goes on, and the next report says where it is.
        """
        try:
            self.conn.execute(
                PROGRESS,
                {
                    "id": self.run_id,
                    "job": self.job.id,
                    "progress": Jsonb(step),
                    "result": Jsonb(result),
                },
            )
            now = self.clock()
            if now - self._extended >= EXTEND_EVERY_S:
                if not self.queue.extend(self.job, NO_PROGRESS_LIMIT_S):
                    self.lost = True
                self._extended = now
        except ConnectionLost as e:
            log.warning("progress not saved", run=self.run_id, error=str(e))

    def should_stop(self) -> bool:
        """Whether to stop: the worker is stopping, the job was lost, or a planner cancelled or paused it.

        While the database is away the last answer holds.
        """
        if self.stop.is_set() or self.lost:
            return True
        now = self.clock()
        if now - self._checked >= CANCEL_CHECK_EVERY_S:
            self._checked = now
            try:
                row = self.conn.execute(CANCELLED, {"id": self.run_id, "job": self.job.id}).fetchone()
            except ConnectionLost:
                return self.cancelled or self.paused
            if row is not None and row[2]:
                self.lost = True
                return True
            self.cancelled = bool(row is None or row[0])
            self.paused = bool(row is not None and row[1])
        return self.cancelled or self.paused


# The runs whose street peak checkpoints are kept: a paused simulation can be resumed, a queued or running one
# goes on from them.
KEPT_CHECKPOINTS = """
SELECT id::text FROM simulation.run
WHERE id::text = ANY(%(ids)s) AND kind = 'simulation' AND status IN ('paused', 'queued', 'running')
"""


def sweep_checkpoints(conn: Connection, checkpoints: Path) -> int:
    """Remove the checkpoint folders of runs that will not go on (deleted, done, cancelled or failed).

    A worker stopped mid-run, or a paused run deleted, leaves its folder behind; the worker removes those
    when it starts. Returns how many it removed.
    """
    try:
        names = [d.name for d in checkpoints.iterdir() if d.is_dir()]
    except FileNotFoundError:
        return 0
    if not names:
        return 0
    kept = {str(r[0]) for r in conn.execute(KEPT_CHECKPOINTS, {"ids": names}).fetchall()}
    gone = [n for n in names if n not in kept]
    for n in gone:
        shutil.rmtree(checkpoints / n, ignore_errors=True)
    return len(gone)


def drop_checkpoints(conn: Connection, checkpoints: Path, run_id: str) -> None:
    """Remove a run's checkpoint folder unless the run may go on from it.

    What the run's row says counts, not how this worker's part of it ended: the run may be paused, or running
    on another worker by now. When the row cannot be read the folder stays, for ``sweep_checkpoints``.
    """
    folder = checkpoints / run_id
    if not folder.is_dir():
        return
    try:
        kept = conn.execute(KEPT_CHECKPOINTS, {"ids": [run_id]}).fetchall()
    except psycopg.Error as e:
        log.warning("checkpoints kept", run=run_id, error=str(e))
        return
    if not kept:
        shutil.rmtree(folder, ignore_errors=True)


def settle(
    conn: Connection, run_id: str, job: Job, stop: StopSignal, status: str, result: Any, error: str | None
) -> bool:
    """Settle the run the worker has on this job: done, paused, cancelled or failed.

    Tried again while the database is away (``until_back``).

    Returns:
        False when the run is no longer on this job (settled or queued again meanwhile): nothing changed.
    """
    params = {
        "id": run_id,
        "job": job.id,
        "status": status,
        "result": None if result is None else Jsonb(result),
        "error": None if error is None else error[:2000],
    }
    settled = bool(until_back(lambda: conn.execute(SETTLE, params), stop).rowcount)
    if not settled:
        log.warning("run not settled: it is no longer this worker's", run=run_id, job=job.id, status=status)
    return settled


def give_up(conn: Connection, queue: Queue, job: Job, stop: StopSignal, error: Exception) -> None:
    """Fail a job, and its run if the worker has it, after an error ``process`` could not settle itself."""
    message = str(error) or type(error).__name__
    log.error(
        "run job failed",
        job=job.id,
        error=message,
        error_type=type(error).__name__,
        traceback="".join(traceback.format_exception(error))[-4000:],
    )
    try:
        settle(conn, str(job.data.get("runId", "")), job, stop, "failed", None, message)
    except ConnectionLost:
        raise
    except psycopg.Error as e:  # not a run at all, or a message the database does not take
        log.warning("run not settled", job=job.id, error=str(e))
    # Without its message, so that this always goes through; the API fails a run whose job failed.
    until_back(lambda: queue.fail(job, "the worker could not finish this job"), stop)


def save_file(conn: Connection, run_id: str, job: Job, stop: StopSignal, file: RunFile) -> None:
    """Save a file of the run, unless the run has one of that name; tried again while the database is away."""
    params = {
        "id": run_id,
        "job": job.id,
        "name": file.name,
        "media_type": file.media_type,
        "content": file.content,
    }
    until_back(lambda: conn.execute(SAVE_FILE, params), stop)


def _run_road(
    settings: Any, scenario: Any, tiles: list[str], reporter: Any
) -> tuple[str, dict[str, Any], bytes | None]:
    """Run a road run, or one street peak of a simulation, in a process of its own (``own_process``).

    The memory SUMO and the network took is given back when it ends, so a second street peak starts from the
    worker's own memory, not 2 GB above it.
    """
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (SUMO is only needed for road runs)

    try:
        out: tuple[str, dict[str, Any], bytes | None] = run_apart(
            run_road, (settings, scenario, tiles), reporter
        )
    except StepStopped as e:
        return "stopped", e.result, None
    return out


def _simulation(
    conn: Connection,
    run_id: str,
    job: Job,
    settings: Any,
    network: str,
    lines: str,
    before: Any,
    reporter: RunReporter,
    loader: KernelLoader,
    road: RoadRunner,
    road_matrices: RoadMatrixLoader | None,
    checkpoints: Path | None = None,
) -> tuple[str, dict[str, Any]]:
    """Run a simulation (``jobs/simulation.py``) or go on with a paused one, saving its parts when done.

    The run's ``network`` is ``{"rail": topology or null, "tiles_gz": street tiles, "road_tiles": count,
    "bikes": bike points}`` (the street tiles written back in from the
    run's tile set, ``with_tiles``) and its ``lines`` ``{"rail": lines file or null, "road": scenario or null,
    "demand": demand model bundle or null}``. The street tiles are the street lines' first (``road_tiles`` of
    them, all when it is missing), then those only the demand model's zones need; the road simulator takes the
    first, the demand model all.
    """
    from mobsim_worker.jobs.simulation import RIDERSHIP_PART, run_simulation  # noqa: PLC0415

    stop = reporter.stop
    net = json.loads(network or "{}")
    own = json.loads(lines or "{}")
    rail: str | None = net.get("rail") or None
    rail_lines: str = own.get("rail") or ""
    scenario = own.get("road")
    bundle = own.get("demand")
    road_tiles = net.get("road_tiles")
    tiles: list[str] = []
    if scenario is not None:
        from mobsim_worker.jobs.road import demand_matrix  # noqa: PLC0415

        matrices = road_matrices or demand_matrix.db_loader(conn)
        scenario = demand_matrix.resolve(scenario, lambda i: until_back(lambda: matrices(i), stop))
        tiles = street_tiles(network)
        if isinstance(road_tiles, int):
            tiles = tiles[:road_tiles]

    def save_part(name: str, data: bytes) -> None:
        params = {"id": run_id, "job": job.id, "part": name, "data": data}
        until_back(lambda: conn.execute(PART, params), stop)

    def load_part(name: str) -> bytes | None:
        row = until_back(lambda: conn.execute(LOAD_PART, {"id": run_id, "part": name}).fetchone(), stop)
        return bytes(row[0]) if row is not None else None

    demand = settings.get("demand") or {}
    # The rail lines the kernels are built from: with the stops' dwells from the Ridership step's riders once
    # it has run (``jobs/dwells.py``), in place of those the page worked out before.
    dwell_plan = own.get("dwell_plan")
    lines_now = {"rail": rail_lines}

    def apply_dwells(found: dict[str, Any]) -> None:
        if not isinstance(dwell_plan, dict) or not rail_lines:
            return
        try:
            lines_now["rail"] = with_stop_dwells(rail_lines, plan_dwells(dwell_plan, found))
        except Exception as e:  # noqa: BLE001 - the dwells are extra: the page's stay without them
            log.warning("simulation_ridership_dwells_failed", run_id=run_id, error=str(e))

    done_before = list((before or {}).get("steps_done") or []) if isinstance(before, dict) else []
    if "ridership" in done_before and isinstance(dwell_plan, dict):
        # A run paused after its Ridership step: its riders are in the saved part.
        try:
            saved = load_part(RIDERSHIP_PART)
            if saved:
                apply_dwells(json.loads(gzip.decompress(saved)))
        except Exception as e:  # noqa: BLE001 - the dwells are extra: the page's stay without them
            log.warning("simulation_ridership_dwells_failed", run_id=run_id, error=str(e))
    ridership = None
    if isinstance(bundle, str) and bundle:

        def ridership(rep: Any) -> tuple[str, dict[str, Any], dict[str, Any] | None]:
            """The Ridership step: the demand model, quick in a test of one period (``demand/quick.py``).

            Its car trips (``od.omx``) come back as the road simulator's matrix, for the street peaks.
            """
            values = demand.get("values") or {}
            outcome, found, files = run_demand_job(
                network,
                bundle,
                {
                    "values": values,
                    **({"quick": True} if demand.get("quick") else {}),
                    **({"observed": demand["observed"]} if demand.get("observed") else {}),
                },
                rep,
            )
            if outcome == "done":
                apply_dwells(found)
            od_file = next((f for f in files if f.name == "od.omx"), None)
            od = od_file.content if od_file is not None else None
            if outcome == "done" and od_file is not None and not demand.get("quick"):
                # The full model's trips, for a line design based on this simulation (``line_design.py``).
                try:
                    save_file(conn, run_id, job, stop, od_file)
                except Exception as e:  # noqa: BLE001 - the trips are extra: the simulation stands without them
                    log.warning("simulation_ridership_trips_failed", run_id=run_id, error=str(e))
            cars = None
            if outcome == "done" and od is not None:
                from mobsim_worker.jobs.road import demand_matrix  # noqa: PLC0415

                try:
                    cars = demand_matrix.car_matrix(
                        demand_matrix.DemandRun("done", dict(values), list(found.get("zones") or []), od)
                    )
                except Exception as e:  # noqa: BLE001 - the matrix is extra: the riders stand without it
                    # No zone centres, or an od.omx that cannot be read: the street peaks keep the streets'
                    # peak values.
                    log.warning("simulation_ridership_cars_failed", run_id=run_id, error=str(e))
                    cars = None
            return outcome, found, cars

    sim = dict(settings.get("simulation") or {})
    if settings.get("ridershipNote"):
        sim["ridership_note"] = settings["ridershipNote"]
    return run_simulation(
        (lambda n, own_lines=None: loader(n, own_lines or lines_now["rail"])) if rail else None,
        rail,
        {**sim, "plan": settings.get("plan"), "params": settings.get("params") or {}},
        reporter,
        save_part,
        road if scenario is not None else None,
        scenario,
        tiles,
        before if isinstance(before, dict) else None,
        ridership,
        load_part,
        lambda: lines_now["rail"],
        str(checkpoints) if checkpoints is not None else None,
    )


def process(
    conn: Connection,
    queue: Queue,
    job: Job,
    stop: StopSignal,
    loader: KernelLoader = load_kernel,
    road: RoadRunner = _run_road,
    demand_runs: DemandLoader | None = None,
    road_matrices: RoadMatrixLoader | None = None,
    checkpoints: Path | None = None,
) -> str:
    """Run the job's simulation run and settle the run and the job.

    Args:
        conn: Autocommit connection as the ``mobsimlab_worker`` role.
        queue: The run queue.
        job: The job taken from it.
        stop: Set when the worker is stopping; the run stops between steps.
        loader: Loads the kernel for a network and its lines.
        road: Runs a road simulation.
        demand_runs: Reads the demand run a line design is based on; the database by default.
        road_matrices: Reads the demand run a road run's car matrix comes from; the database by default.
        checkpoints: Where simulations keep their street peaks' checkpoints, a folder per run (removed when
            the run is done, cancelled or failed); None: none are kept.

    Returns:
        How the run ended: ``done``, ``paused``, ``cancelled``, ``failed``, ``stopped`` or ``skipped``.

    Raises:
        ConnectionLost: The database went away and did not come back in time; the run and the job stay open,
            and the API settles them (``RunsQueue.settleStopped``).
    """
    run_id = str(job.data.get("runId", ""))
    taken = {"id": run_id, "job": job.id}
    row = until_back(lambda: conn.execute(TAKE, taken).fetchone(), stop) if run_id else None
    if row is None:
        # Cancelled while queued, or not a run at all: nothing to do.
        until_back(lambda: queue.complete(job, {"skipped": "the run is not queued"}), stop)
        log.info("run skipped", run=run_id, job=job.id)
        return "skipped"
    kind, settings, network, lines, cancel_requested, before, *more = row
    # The street tiles are kept once per distinct set (db/migrations/0061_run_street_tiles.sql).
    network = with_tiles(network, more[0] if more else None)
    bound = log.bind(run=run_id, job=job.id, kind=kind)
    # How long the run waited for a worker: a wait the planner sees before anything happens.
    if job.queued_s >= SLOW_QUEUE_S:
        bound.warning("run waited in the queue", queued_seconds=job.queued_s)
    bound.info("run started", queued_seconds=job.queued_s)
    started = time.monotonic()

    def took() -> float:
        """Seconds since the run started, for its last log line."""
        return round(time.monotonic() - started, 1)

    def end(status: str, result: Any, error: str | None = None) -> bool:
        return settle(conn, run_id, job, stop, status, result, error)

    def complete(output: dict[str, Any]) -> bool:
        return until_back(lambda: queue.complete(job, output), stop)

    def failed(e: Exception) -> str:
        """Settle the run and the job as failed with this error."""
        message = str(e) or type(e).__name__
        # The traceback says where it failed; the run's own error (in the app) keeps only the message.
        bound.warning(
            "run failed",
            error=message,
            error_type=type(e).__name__,
            seconds=took(),
            traceback="".join(traceback.format_exception(e))[-4000:],
        )
        # A simulation keeps the steps it finished before the failed one (``failed_step`` names it), so
        # its results stay readable and Resume runs only what is left; other runs keep nothing.
        end("failed", e.result if isinstance(e, StepFailed) else None, message)
        until_back(lambda: queue.fail(job, message), stop)
        return "failed"

    reporter = RunReporter(conn, queue, job, run_id, stop)
    reporter.start()
    try:
        try:
            if kind not in ("capacity", "sweep", "road", "demand", "calendar", "line_design", "simulation"):
                raise ValueError(f"this worker cannot run {kind!r} runs")
            if cancel_requested:
                end("cancelled", None)
                complete({"status": "cancelled"})
                return "cancelled"
            outcome: str
            files: list[RunFile] = []
            replay: bytes | None = None
            if kind == "demand":
                outcome, result, files = run_demand_job(network, lines, settings, reporter)
            elif kind == "simulation":
                outcome, result = _simulation(
                    conn,
                    run_id,
                    job,
                    settings,
                    network,
                    lines,
                    before,
                    reporter,
                    loader,
                    road,
                    road_matrices,
                    checkpoints / run_id if checkpoints is not None else None,
                )
            elif kind == "line_design":
                # numpy and scipy are in the worker's `demand` extra, like AequilibraE: imported only here.
                from mobsim_worker.jobs.line_design import (  # noqa: PLC0415
                    db_loader,
                    run_line_design_job,
                )

                designs = demand_runs or db_loader(conn)
                outcome, result = run_line_design_job(
                    dict(settings.get("lineDesign") or {}),
                    reporter,
                    lambda i: until_back(lambda: designs(i), stop),
                )
            elif kind == "road":
                from mobsim_worker.jobs.road import demand_matrix  # noqa: PLC0415

                # A car matrix from a demand run is read here, where the database is (#286).
                matrices = road_matrices or demand_matrix.db_loader(conn)
                scenario = demand_matrix.resolve(
                    json.loads(lines), lambda i: until_back(lambda: matrices(i), stop)
                )
                outcome, result, replay = road(settings, scenario, street_tiles(network), reporter)
                if replay is not None and outcome == "done":
                    saved = {"id": run_id, "job": job.id, "data": replay}
                    until_back(lambda: conn.execute(REPLAY, saved), stop)
            elif kind == "calendar":
                # A project without rail service lines has no network: only the expansion runs.
                outcome, result = run_calendar(
                    (lambda net, own=None: loader(net, own or lines)) if network else None,
                    settings,
                    reporter,
                    network or None,
                )
            elif kind == "sweep":
                outcome, result = run_sweep(loader(network, lines), settings, reporter)
            else:
                kernel = loader(network, lines)
                outcome, result = run_capacity(
                    kernel, dict(settings["params"]), bool(settings["sweep"]), reporter
                )
        except Exception as e:  # noqa: BLE001 (any failure of the run is reported on the run)
            return failed(e)
        if outcome == "done":
            try:
                for f in files:
                    save_file(conn, run_id, job, stop, f)
                end("done", result)
            except ConnectionLost:
                raise
            except psycopg.Error as e:  # results the database does not take (too large): the run says so
                return failed(e)
            complete({"status": "done"})
            bound.info(
                "run done",
                seconds=took(),
                queued_seconds=job.queued_s,
                verdict=(
                    result.get("verdict")
                    if kind == "simulation"
                    else (result.get("run") or {}).get("verdict")
                    if kind not in ("road", "demand", "line_design")
                    else None
                ),
                variants=len(result.get("variants", [])),
            )
            return "done"
        if reporter.paused and not reporter.cancelled and not stop.is_set() and not reporter.lost:
            end("paused", result)
            complete({"status": "paused"})
            bound.info("run paused", seconds=took(), steps_done=len(result.get("steps_done") or []))
            return "paused"
        if reporter.cancelled and not stop.is_set() and not reporter.lost:
            end("cancelled", result)
            complete({"status": "cancelled"})
            bound.info("run cancelled", seconds=took())
            return "cancelled"
        # A simulation keeps its finished steps and is paused, with the reason, so Resume goes on from there;
        # one its person stopped stays stopped.
        if kind == "simulation" and reporter.cancelled:
            end("cancelled", result)
        elif kind == "simulation":
            end("paused", result, PAUSED_STOPPED)
        else:
            end("failed", result, STOPPED)
        until_back(lambda: queue.fail(job, STOPPED), stop)
        bound.warning("run stopped", seconds=took(), lost=reporter.lost, worker_stopping=stop.is_set())
        return "stopped"
    finally:
        reporter.close()
        # A paused simulation keeps its street peaks' checkpoints for Resume; a run that is over does not.
        if checkpoints is not None:
            drop_checkpoints(conn, checkpoints, run_id)
