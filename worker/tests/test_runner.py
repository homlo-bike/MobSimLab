"""The worker keeps a run's job alive while a step reports no progress (Damascus bug 28)."""

from __future__ import annotations

import gzip
import json
import threading
import time
from pathlib import Path
from typing import Any

import psycopg
import pytest
import structlog
import structlog.testing

from mobsim_worker import runner
from mobsim_worker.db import ConnectionLost
from mobsim_worker.queue import Job


class Rows:
    rowcount = 1

    def __init__(self, row: Any) -> None:
        self.row = row

    def fetchone(self) -> Any:
        return self.row

    def fetchall(self) -> Any:
        return [] if self.row is None else [self.row]


class FakeConn:
    """Hands out one queued road run and accepts every other statement."""

    def execute(self, sql: str, params: Any = None) -> Rows:
        if sql == runner.TAKE:
            return Rows(("road", {"params": {}}, None, "[]", False, None))
        return Rows((False, False, False))


class FakeQueue:
    def __init__(self, alive: bool = True) -> None:
        self.alive = alive
        self.touches = 0
        self.extended: list[int] = []
        self.settled: list[str] = []

    def touch(self, job: Job) -> bool:
        self.touches += 1
        return self.alive

    def extend(self, job: Job, ahead_s: int) -> bool:
        self.extended.append(ahead_s)
        return self.alive

    def complete(self, job: Job, output: Any = None) -> bool:
        self.settled.append("completed")
        return True

    def fail(self, job: Job, message: str) -> bool:
        self.settled.append("failed: " + message)
        return True


def silent_road(seconds: float) -> runner.RoadRunner:
    """A road run whose background-traffic step reports nothing for ``seconds``."""

    def road(settings: Any, scenario: Any, tiles: Any, reporter: Any) -> Any:
        reporter.report({"step": "traffic"}, {})
        time.sleep(seconds)
        return ("stopped" if reporter.should_stop() else "done"), {}, None

    return road


def run(queue: FakeQueue, seconds: float, monkeypatch: Any) -> str:
    monkeypatch.setattr(runner, "HEARTBEAT_EVERY_S", 0.02)
    monkeypatch.setattr(runner, "street_tiles", lambda network: [])
    job = Job(id="00000000-0000-0000-0000-000000000001", data={"runId": "r"}, attempt=0)
    return runner.process(FakeConn(), queue, job, threading.Event(), road=silent_road(seconds))  # type: ignore[arg-type]


def test_heartbeat_beats_while_a_step_reports_nothing(monkeypatch: Any) -> None:
    queue = FakeQueue()
    assert run(queue, 0.3, monkeypatch) == "done"
    assert queue.touches >= 5
    assert queue.settled == ["completed"]


def test_heartbeat_stops_with_the_run(monkeypatch: Any) -> None:
    queue = FakeQueue()
    run(queue, 0.1, monkeypatch)
    after = queue.touches
    time.sleep(0.1)
    assert queue.touches == after


def test_a_lost_job_stops_the_run(monkeypatch: Any) -> None:
    queue = FakeQueue(alive=False)
    assert run(queue, 0.2, monkeypatch) == "stopped"
    assert queue.touches == 1
    assert queue.settled == ["failed: " + runner.STOPPED]


def test_a_failed_run_logs_how_long_it_ran_and_where_it_failed(monkeypatch: Any) -> None:
    def broken(settings: Any, scenario: Any, tiles: Any, reporter: Any) -> Any:
        raise RuntimeError("no streets in the area")

    monkeypatch.setattr(runner, "street_tiles", lambda network: [])
    job = Job(id="00000000-0000-0000-0000-000000000002", data={"runId": "r"}, attempt=0)
    with structlog.testing.capture_logs() as logs:
        outcome = runner.process(FakeConn(), FakeQueue(), job, threading.Event(), road=broken)  # type: ignore[arg-type]
    assert outcome == "failed"
    failed = next(e for e in logs if e["event"] == "run failed")
    assert failed["log_level"] == "warning"
    assert failed["error"] == "no streets in the area"
    assert failed["error_type"] == "RuntimeError"
    assert isinstance(failed["seconds"], float)
    assert "in broken" in failed["traceback"]


def test_a_finished_run_logs_how_long_it_ran(monkeypatch: Any) -> None:
    with structlog.testing.capture_logs() as logs:
        assert run(FakeQueue(), 0.05, monkeypatch) == "done"
    done = next(e for e in logs if e["event"] == "run done")
    assert done["seconds"] >= 0.05


class SimulationConn:
    """Hands out one queued simulation (road only) and asks it to pause once a step is done."""

    def __init__(self, before: Any = None) -> None:
        self.before = before
        self.statements: list[tuple[str, Any]] = []
        self.pause = False

    def execute(self, sql: str, params: Any = None) -> Rows:
        self.statements.append((sql, params))
        if sql == runner.TAKE:
            settings = {
                "plan": None,
                "params": {},
                "simulation": {
                    "scope": {"kind": "full"},
                    "checks": {"street_peaks": True},
                    "street_peaks": [
                        {"id": "am", "from_s": 7 * 3600, "to_s": 9 * 3600},
                        {"id": "pm", "from_s": 16 * 3600, "to_s": 18 * 3600},
                    ],
                },
            }
            lines = '{"rail": null, "road": {"lines": []}}'
            return Rows(("simulation", settings, '{"rail": null}', lines, False, self.before))
        if sql == runner.PROGRESS and (params["progress"].obj or {}).get("done"):
            self.pause = True
        return Rows((False, self.pause, False))


def simulation_road(settings: Any, scenario: Any, tiles: Any, reporter: Any) -> Any:
    return "done", {"peak": settings["params"]["from_s"]}, b"replay"


def test_a_simulation_pauses_after_a_step_and_saves_its_part(monkeypatch: Any) -> None:
    monkeypatch.setattr(runner, "street_tiles", lambda network: ["tile"])
    monkeypatch.setattr(runner, "CANCEL_CHECK_EVERY_S", 0.0)
    conn = SimulationConn()
    queue = FakeQueue()
    job = Job(id="00000000-0000-0000-0000-000000000003", data={"runId": "r"}, attempt=0)
    outcome = runner.process(conn, queue, job, threading.Event(), road=simulation_road)  # type: ignore[arg-type]
    assert outcome == "paused"
    assert queue.settled == ["completed"]
    parts = [p for sql, p in conn.statements if sql == runner.PART]
    assert [p["part"] for p in parts] == ["road-am"]
    settled = next(p for sql, p in conn.statements if sql == runner.SETTLE)
    assert settled["status"] == "paused"
    assert settled["result"].obj["steps_done"] == ["road:am"]


def test_a_resumed_simulation_goes_on_with_the_next_step(monkeypatch: Any) -> None:
    monkeypatch.setattr(runner, "street_tiles", lambda network: ["tile"])
    before = {"steps_done": ["road:am"], "road": {"am": {"peak": 25200.0}}, "parts": ["road-am"]}
    conn = SimulationConn(before)
    conn.pause = False
    queue = FakeQueue()
    job = Job(id="00000000-0000-0000-0000-000000000004", data={"runId": "r"}, attempt=0)

    def never_pause(sql: str, params: Any = None) -> Rows:
        if sql == runner.TAKE:
            return SimulationConn.execute(conn, sql, params)
        conn.statements.append((sql, params))
        return Rows((False, False, False))

    conn.execute = never_pause  # type: ignore[method-assign]
    outcome = runner.process(conn, queue, job, threading.Event(), road=simulation_road)  # type: ignore[arg-type]
    assert outcome == "done"
    assert [p["part"] for sql, p in conn.statements if sql == runner.PART] == ["road-pm"]
    settled = next(p for sql, p in conn.statements if sql == runner.SETTLE)
    assert settled["result"].obj["steps_done"] == ["road:am", "road:pm"]
    assert settled["result"].obj["parts"] == ["road-am", "road-pm"]


def test_a_failed_simulation_keeps_its_finished_steps(monkeypatch: Any) -> None:
    # Damascus run, 24 Dec 2026: a failure in the street peak of the afternoon wiped every earlier result.
    monkeypatch.setattr(runner, "street_tiles", lambda network: ["tile"])
    conn = SimulationConn()

    def never_pause(sql: str, params: Any = None) -> Rows:
        if sql == runner.TAKE:
            return SimulationConn.execute(conn, sql, params)
        conn.statements.append((sql, params))
        return Rows((False, False, False))

    conn.execute = never_pause  # type: ignore[method-assign]

    def pm_fails(settings: Any, scenario: Any, tiles: Any, reporter: Any) -> Any:
        if settings["params"]["from_s"] == 16 * 3600:
            raise AssertionError
        return simulation_road(settings, scenario, tiles, reporter)

    queue = FakeQueue()
    job = Job(id="00000000-0000-0000-0000-000000000005", data={"runId": "r"}, attempt=0)
    assert runner.process(conn, queue, job, threading.Event(), road=pm_fails) == "failed"  # type: ignore[arg-type]
    message = "Street peak pm failed: an internal check failed (AssertionError)"
    assert queue.settled == ["failed: " + message]
    settled = next(p for sql, p in conn.statements if sql == runner.SETTLE)
    assert settled["status"] == "failed" and settled["error"] == message
    kept = settled["result"].obj
    assert kept["steps_done"] == ["road:am"] and kept["failed_step"] == "road:pm"
    assert kept["road"] == {"am": {"peak": 25200.0}}


def test_a_run_that_makes_progress_keeps_its_job_past_the_time_limit(monkeypatch: Any) -> None:
    # Damascus run, 24 Dec 2026: the queue's 6 h limit cut a 10 h simulation that was still making progress.
    monkeypatch.setattr(runner, "EXTEND_EVERY_S", 0.0)
    queue = FakeQueue()
    assert run(queue, 0.01, monkeypatch) == "done"
    assert queue.extended and set(queue.extended) == {runner.NO_PROGRESS_LIMIT_S}


def test_a_simulation_whose_job_is_lost_is_paused_with_the_reason(monkeypatch: Any) -> None:
    monkeypatch.setattr(runner, "street_tiles", lambda network: ["tile"])
    monkeypatch.setattr(runner, "HEARTBEAT_EVERY_S", 0.02)
    conn = SimulationConn()

    def never_pause(sql: str, params: Any = None) -> Rows:
        if sql == runner.TAKE:
            return SimulationConn.execute(conn, sql, params)
        conn.statements.append((sql, params))
        return Rows((False, False, False))

    conn.execute = never_pause  # type: ignore[method-assign]

    def slow(settings: Any, scenario: Any, tiles: Any, reporter: Any) -> Any:
        time.sleep(0.1)
        return ("stopped" if reporter.should_stop() else "done"), {}, None

    queue = FakeQueue(alive=False)
    job = Job(id="00000000-0000-0000-0000-000000000006", data={"runId": "r"}, attempt=0)
    assert runner.process(conn, queue, job, threading.Event(), road=slow) == "stopped"  # type: ignore[arg-type]
    settled = next(p for sql, p in conn.statements if sql == runner.SETTLE)
    assert settled["status"] == "paused" and settled["error"] == runner.PAUSED_STOPPED
    assert settled["result"] is not None


def test_a_stopped_simulation_whose_worker_stops_stays_stopped(monkeypatch: Any) -> None:
    # Review of the run fixes: a person's Stop, seen just before the worker stopped, became a resumable pause.
    monkeypatch.setattr(runner, "street_tiles", lambda network: ["tile"])
    monkeypatch.setattr(runner, "CANCEL_CHECK_EVERY_S", 0.0)
    conn = SimulationConn()
    asked = threading.Event()

    def stop_asked(sql: str, params: Any = None) -> Rows:
        if sql == runner.TAKE:
            return SimulationConn.execute(conn, sql, params)
        conn.statements.append((sql, params))
        return Rows((asked.is_set(), False, False))

    conn.execute = stop_asked  # type: ignore[method-assign]
    stopping = threading.Event()

    def slow(settings: Any, scenario: Any, tiles: Any, reporter: Any) -> Any:
        asked.set()  # the person presses Stop while the street peak runs
        assert reporter.should_stop()
        stopping.set()  # and the worker is stopped before the step ends
        return "stopped", {}, None

    job = Job(id="00000000-0000-0000-0000-000000000007", data={"runId": "r"}, attempt=0)
    assert runner.process(conn, FakeQueue(), job, stopping, road=slow) == "stopped"  # type: ignore[arg-type]
    settled = next(p for sql, p in conn.statements if sql == runner.SETTLE)
    assert settled["status"] == "cancelled" and settled["error"] is None
    assert settled["result"] is not None


def test_a_simulation_with_a_demand_input_runs_the_ridership_step_first(monkeypatch: Any) -> None:
    monkeypatch.setattr(runner, "street_tiles", lambda network: ["road 1", "road 2", "zones only"])
    demand: list[Any] = []

    def demand_job(network: Any, lines: Any, settings: Any, reporter: Any) -> Any:
        demand.append((lines, settings))
        return "done", {"totals": {"trips": 10}}, []

    monkeypatch.setattr(runner, "run_demand_job", demand_job)
    roads: list[Any] = []

    def road(settings: Any, scenario: Any, tiles: Any, reporter: Any) -> Any:
        roads.append(tiles)
        return "done", {}, None

    conn = SimulationConn()
    conn.pause = False
    take = SimulationConn.execute

    def with_demand(sql: str, params: Any = None) -> Rows:
        if sql == runner.TAKE:
            row = take(conn, sql, params).row
            settings = {**row[1], "demand": {"values": {"demand.trip_rate.hbw": 1.5}, "quick": True}}
            lines = '{"rail": null, "road": {"lines": []}, "demand": "{\\"version\\": 1}"}'
            return Rows((row[0], settings, '{"rail": null, "road_tiles": 2}', lines, row[4], row[5]))
        conn.statements.append((sql, params))
        return Rows((False, False, False))

    conn.execute = with_demand  # type: ignore[method-assign]
    job = Job(id="00000000-0000-0000-0000-000000000005", data={"runId": "r"}, attempt=0)
    assert runner.process(conn, FakeQueue(), job, threading.Event(), road=road) == "done"  # type: ignore[arg-type]
    assert demand == [('{"version": 1}', {"values": {"demand.trip_rate.hbw": 1.5}, "quick": True})]
    # The street peaks take only the street lines' tiles.
    assert roads == [["road 1", "road 2"], ["road 1", "road 2"]]
    settled = next(p for sql, p in conn.statements if sql == runner.SETTLE)
    assert settled["result"].obj["steps_done"][0] == "ridership"
    assert settled["result"].obj["ridership"] == {"totals": {"trips": 10}}
    # Without an od.omx there are no car trips: the street peaks keep the streets' peak values.
    assert "ridership-cars" not in settled["result"].obj["parts"]
    # A quick model's trips are between larger zones: nothing is kept for line design.
    assert not any(sql == runner.SAVE_FILE for sql, _ in conn.statements)


def test_the_ridership_steps_car_trips_go_to_the_street_peaks(monkeypatch: Any) -> None:
    from mobsim_worker.jobs.demand import RunFile
    from mobsim_worker.jobs.road import demand_matrix

    monkeypatch.setattr(runner, "street_tiles", lambda network: ["road 1"])
    zones = [{"id": "a", "lonlat": [8.5, 47.3]}, {"id": "b", "lonlat": [8.6, 47.4]}]
    monkeypatch.setattr(
        runner,
        "run_demand_job",
        lambda *a: ("done", {"zones": zones}, [RunFile("od.omx", "application/x-hdf5", b"omx")]),
    )
    read: list[Any] = []

    def car_matrix(run: Any) -> Any:
        read.append(run)
        return {"zones": zones, "periods": [{"from_s": 0, "to_s": 86400, "trips": [[0, 1, 5.0]]}]}

    monkeypatch.setattr(demand_matrix, "car_matrix", car_matrix)
    scenarios: list[Any] = []

    def road(settings: Any, scenario: Any, tiles: Any, reporter: Any) -> Any:
        scenarios.append(scenario)
        return "done", {}, None

    conn = SimulationConn()
    conn.pause = False
    take = SimulationConn.execute

    def with_demand(sql: str, params: Any = None) -> Rows:
        if sql == runner.TAKE:
            row = take(conn, sql, params).row
            settings = {**row[1], "demand": {"values": {"demand.car_occupancy": 1.2}, "quick": False}}
            lines = '{"rail": null, "road": {"lines": []}, "demand": "{\\"version\\": 1}"}'
            return Rows((row[0], settings, '{"rail": null, "road_tiles": 1}', lines, row[4], row[5]))
        conn.statements.append((sql, params))
        return Rows((False, False, False))

    conn.execute = with_demand  # type: ignore[method-assign]
    job = Job(id="00000000-0000-0000-0000-000000000006", data={"runId": "r"}, attempt=0)
    assert runner.process(conn, FakeQueue(), job, threading.Event(), road=road) == "done"  # type: ignore[arg-type]
    assert read[0].od == b"omx" and read[0].values == {"demand.car_occupancy": 1.2} and read[0].zones == zones
    assert all(s["traffic"]["matrix"]["periods"][0]["trips"] == [[0, 1, 5.0]] for s in scenarios)
    # The full model's trips stay with the simulation, for a line design based on it.
    saved = [p for sql, p in conn.statements if sql == runner.SAVE_FILE]
    assert [(p["name"], p["content"]) for p in saved] == [("od.omx", b"omx")]


def test_a_taken_job_says_how_long_it_waited_in_the_queue() -> None:
    from mobsim_worker.queue import Queue

    class Conn:
        def __init__(self, row: Any) -> None:
            self.row = row

        def execute(self, _sql: str, _params: Any = None) -> Any:
            row = self.row

            class Rows:
                def fetchone(self) -> Any:
                    return row

            return Rows()

    job = Queue(Conn(("j1", {"runId": "r"}, 0, 12.345))).fetch()
    assert job is not None and job.queued_s == 12.3
    old = Queue(Conn(("j2", {}, 1))).fetch()
    assert old is not None and old.queued_s == 0.0


def test_the_ridership_steps_riders_set_the_stops_dwells_of_the_rail_lines(monkeypatch: Any) -> None:
    from test_dwells import PLAN

    monkeypatch.setattr(runner, "street_tiles", lambda network: [])
    riders = {"transit": {"stops": {"s1": {"name": "A", "boardings": 90000}}}, "zones": []}
    monkeypatch.setattr(runner, "run_demand_job", lambda *a: ("done", riders, []))
    built: list[Any] = []

    def loader(network: Any, lines: Any) -> Any:
        built.append(json.loads(lines))
        raise RuntimeError("enough")  # the test only looks at the lines the kernel is built from

    conn = SimulationConn()
    take = SimulationConn.execute

    def with_rail(sql: str, params: Any = None) -> Rows:
        if sql == runner.TAKE:
            row = take(conn, sql, params).row
            settings = {
                **row[1],
                "simulation": {
                    "scope": {"kind": "period", "from_s": 7 * 3600, "to_s": 8 * 3600},
                    "checks": {},
                },
                "demand": {"values": {}, "quick": True},
            }
            lines = json.dumps(
                {
                    "rail": json.dumps({"service_lines": [{"id": "M1"}]}),
                    "road": None,
                    "demand": '{"version": 1}',
                    "dwell_plan": PLAN,
                }
            )
            return Rows((row[0], settings, '{"rail": "topology"}', lines, row[4], row[5]))
        conn.statements.append((sql, params))
        return Rows((False, False, False))

    conn.execute = with_rail  # type: ignore[method-assign]
    job = Job(id="00000000-0000-0000-0000-000000000007", data={"runId": "r"}, attempt=0)
    runner.process(conn, FakeQueue(), job, threading.Event(), loader=loader)  # type: ignore[arg-type]
    # 90,000 riders a weekday at A: trains stand there far longer than the usual 20 s.
    dwells = built[0]["service_lines"][0]["stop_dwells_s"]
    assert dwells[0] > 100


def test_a_run_reads_its_street_tiles_from_its_tile_set(monkeypatch: Any) -> None:
    # 0061: TAKE gives the run's tile set next to its network, and the road run gets the same tiles as before.
    tiles = ["<osm>x</osm>"]
    packed = gzip.compress(json.dumps(tiles).encode())
    conn = SimulationConn()
    seen: list[Any] = []

    def take(sql: str, params: Any = None) -> Rows:
        conn.statements.append((sql, params))
        if sql == runner.TAKE:
            return Rows(
                ("road", {"params": {}}, json.dumps({}), json.dumps({"lines": []}), False, None, packed)
            )
        return Rows((False, False, False))

    conn.execute = take  # type: ignore[method-assign]

    def road(settings: Any, scenario: Any, given: Any, reporter: Any) -> Any:
        seen.append(given)
        return "done", {}, None

    job = Job(id="00000000-0000-0000-0000-000000000008", data={"runId": "r"}, attempt=0)
    assert runner.process(conn, FakeQueue(), job, threading.Event(), road=road) == "done"  # type: ignore[arg-type]
    assert seen == [tiles]


class OutageConn(FakeConn):
    """A road run's connection on which chosen statements fail at first, as in a short database outage."""

    def __init__(self, lost: dict[str, int]) -> None:
        self.lost = dict(lost)
        self.statements: list[tuple[str, Any]] = []

    def execute(self, sql: str, params: Any = None) -> Rows:
        if self.lost.get(sql, 0) > 0:
            self.lost[sql] -= 1
            raise ConnectionLost("server closed the connection unexpectedly")
        self.statements.append((sql, params))
        return super().execute(sql, params)

    def settled(self) -> list[str]:
        return [p["status"] for sql, p in self.statements if sql == runner.SETTLE]


class NoWait(threading.Event):
    """A stop signal that is not set and whose waits take no time."""

    def wait(self, timeout: float | None = None) -> bool:
        return self.is_set()


def road_job(run: str = "r") -> Job:
    return Job(id="00000000-0000-0000-0000-000000000009", data={"runId": run}, attempt=0)


def test_a_short_outage_does_not_end_a_run_and_its_results_are_saved(monkeypatch: Any) -> None:
    # Code review 30 Dec 2026: one lost statement ended the run, and a finished run's results were lost.
    monkeypatch.setattr(runner, "street_tiles", lambda network: [])
    conn = OutageConn(
        {runner.TAKE: 1, runner.PROGRESS: 1, runner.CANCELLED: 1, runner.REPLAY: 2, runner.SETTLE: 3}
    )

    def road(settings: Any, scenario: Any, tiles: Any, reporter: Any) -> Any:
        reporter.report({"step": "network"}, {})
        assert not reporter.should_stop()
        return "done", {"lines": []}, b"replay"

    queue = FakeQueue()
    assert runner.process(conn, queue, road_job(), NoWait(), road=road) == "done"  # type: ignore[arg-type]
    assert conn.settled() == ["done"]
    assert [p["data"] for sql, p in conn.statements if sql == runner.REPLAY] == [b"replay"]
    assert queue.settled == ["completed"]


def test_a_database_that_stays_away_leaves_the_run_for_the_api_to_settle(monkeypatch: Any) -> None:
    monkeypatch.setattr(runner, "street_tiles", lambda network: [])
    monkeypatch.setattr("mobsim_worker.db.OUTAGE_LIMIT_S", 0.0)
    queue = FakeQueue()
    with pytest.raises(ConnectionLost):
        runner.process(
            OutageConn({runner.SETTLE: 1000}),  # type: ignore[arg-type]
            queue,  # type: ignore[arg-type]
            road_job(),
            NoWait(),
            road=lambda *a: ("done", {}, None),
        )
    assert queue.settled == []


def test_results_the_database_refuses_fail_the_run_with_the_reason(monkeypatch: Any) -> None:
    monkeypatch.setattr(runner, "street_tiles", lambda network: [])
    conn = OutageConn({})
    execute = conn.execute

    def refuses(sql: str, params: Any = None) -> Rows:
        if sql == runner.SETTLE and params["status"] == "done":
            raise psycopg.errors.CheckViolation("the result is too large")
        return execute(sql, params)

    conn.execute = refuses  # type: ignore[method-assign]
    queue = FakeQueue()
    outcome = runner.process(conn, queue, road_job(), NoWait(), road=lambda *a: ("done", {}, None))  # type: ignore[arg-type]
    assert outcome == "failed"
    assert conn.settled() == ["failed"]
    assert queue.settled == ["failed: the result is too large"]


def test_the_heartbeat_goes_on_after_a_beat_that_failed(monkeypatch: Any) -> None:
    class Flaky(FakeQueue):
        def touch(self, job: Job) -> bool:
            super().touch(job)
            if self.touches <= 2:
                raise ConnectionLost("server closed the connection unexpectedly")
            return True

    queue = Flaky()
    assert run(queue, 0.3, monkeypatch) == "done"
    assert queue.touches >= 5


def test_every_write_to_a_run_names_the_workers_job() -> None:
    for sql in (runner.PROGRESS, runner.SETTLE, runner.PART, runner.SAVE_FILE, runner.REPLAY):
        assert "job_id = %(job)s::uuid" in sql


def test_a_worker_whose_run_goes_on_elsewhere_stops_and_leaves_its_checkpoints(
    monkeypatch: Any, tmp_path: Path
) -> None:
    # Code review 30 Dec 2026: a worker that had lost its job paused the run that another worker had resumed,
    # and removed the checkpoints that one goes on from.
    monkeypatch.setattr(runner, "street_tiles", lambda network: ["tile"])
    monkeypatch.setattr(runner, "CANCEL_CHECK_EVERY_S", 0.0)
    (tmp_path / "r").mkdir()
    conn = SimulationConn()
    elsewhere = threading.Event()

    class None_(Rows):
        rowcount = 0

    def execute(sql: str, params: Any = None) -> Rows:
        if sql == runner.TAKE:
            return SimulationConn.execute(conn, sql, params)
        conn.statements.append((sql, params))
        if sql == runner.KEPT_CHECKPOINTS:
            return Rows(("r",))  # running on the other worker
        return None_((False, False, True)) if elsewhere.is_set() else Rows((False, False, False))

    conn.execute = execute  # type: ignore[method-assign]

    def road(settings: Any, scenario: Any, tiles: Any, reporter: Any) -> Any:
        elsewhere.set()
        assert reporter.should_stop()
        return "stopped", {}, None

    queue = FakeQueue()
    outcome = runner.process(conn, queue, road_job(), NoWait(), road=road, checkpoints=tmp_path)  # type: ignore[arg-type]
    assert outcome == "stopped"
    assert (tmp_path / "r").is_dir()
    assert all(p["job"] == road_job().id for sql, p in conn.statements if sql == runner.SETTLE)


def test_a_run_that_is_over_leaves_no_checkpoints(monkeypatch: Any, tmp_path: Path) -> None:
    monkeypatch.setattr(runner, "street_tiles", lambda network: [])
    (tmp_path / "r").mkdir()
    conn = OutageConn({})
    execute = conn.execute
    conn.execute = lambda sql, params=None: (  # type: ignore[method-assign]
        Rows(None) if sql == runner.KEPT_CHECKPOINTS else execute(sql, params)
    )
    road = lambda *a: ("done", {}, None)  # noqa: E731
    runner.process(conn, FakeQueue(), road_job(), NoWait(), road=road, checkpoints=tmp_path)  # type: ignore[arg-type]
    assert not (tmp_path / "r").exists()


def test_a_step_ended_by_force_counts_as_stopped(monkeypatch: Any) -> None:
    from mobsim_worker.jobs.own_process import StepStopped

    def killed(*_: Any) -> Any:
        raise StepStopped({"lines": [1]})

    monkeypatch.setattr(runner, "run_apart", killed)
    assert runner._run_road({}, {}, [], None) == ("stopped", {"lines": [1]}, None)
