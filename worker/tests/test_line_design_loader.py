"""Which runs a line design reads its trips from (``jobs/line_design.db_loader``)."""

from __future__ import annotations

import json
from typing import Any

from mobsim_worker.jobs import line_design


class Conn:
    """Answers the loader's two reads: the run, then its ``od.omx``."""

    def __init__(self, run: tuple[Any, ...] | None, od: bytes | None) -> None:
        self.run = run
        self.od = od

    def execute(self, sql: str, params: Any = None) -> Any:
        row = self.run if sql == line_design.LOAD_RUN else ((self.od,) if self.od is not None else None)

        class Rows:
            def fetchone(self) -> Any:
                return row

        return Rows()


SIM_LINES = json.dumps({"rail": None, "road": None, "demand": '{"version": 1}'})
SIM_NETWORK = '{"rail": null, "tiles_gz": []}'


def test_reads_a_demand_run_with_its_trips() -> None:
    run = ("demand", "done", {"values": {"a": 1}}, '{"zones": []}', "")
    got = line_design.db_loader(Conn(run, b"omx"))("r")
    assert got is not None
    assert (got.status, got.network, got.lines, got.values, got.od) == (
        "done",
        '{"zones": []}',
        "",
        {"a": 1},
        b"omx",
    )


def test_reads_a_full_simulations_ridership_step() -> None:
    run = ("simulation", "done", {"demand": {"values": {"a": 2}, "quick": False}}, SIM_NETWORK, SIM_LINES)
    got = line_design.db_loader(Conn(run, b"omx"))("s")
    assert got is not None
    assert (got.network, got.lines, got.values, got.od) == (SIM_NETWORK, '{"version": 1}', {"a": 2}, b"omx")


def test_takes_no_quick_simulation_no_simulation_without_the_model_and_no_other_run() -> None:
    quick = ("simulation", "done", {"demand": {"values": {}, "quick": True}}, SIM_NETWORK, SIM_LINES)
    assert line_design.db_loader(Conn(quick, b"omx"))("s") is None
    without = ("simulation", "done", {}, SIM_NETWORK, json.dumps({"rail": None}))
    assert line_design.db_loader(Conn(without, None))("s") is None
    assert line_design.db_loader(Conn(("road", "done", {}, "", ""), None))("x") is None
    assert line_design.db_loader(Conn(None, None))("x") is None


def test_a_simulation_that_kept_no_trips_reads_as_unfinished() -> None:
    run = ("simulation", "done", {"demand": {"values": {}}}, SIM_NETWORK, SIM_LINES)
    got = line_design.db_loader(Conn(run, None))("s")
    assert got is not None and got.od is None


def test_reads_a_simulations_tiles_from_its_tile_set() -> None:
    # 0061: the loader joins the run's tile set and gives the same streets as a network carrying them.
    import base64
    import gzip

    packed = gzip.compress(json.dumps(["<osm/>"]).encode())
    given = {"demand": {"quick": False, "values": {}}}
    run = ("simulation", "done", given, '{"rail": null}', SIM_LINES, packed)
    got = line_design.db_loader(Conn(run, b"omx"))("r")
    assert got is not None
    assert json.loads(got.network)["tiles_gz"] == base64.b64encode(packed).decode()
