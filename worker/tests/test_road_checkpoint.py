"""Street peak checkpoints (``jobs/road/checkpoint.py``): a peak cut short goes on from its last checkpoint.

The unit tests need nothing; the whole runs need SUMO (the ``sim`` extra) and are skipped without it.
"""

from __future__ import annotations

import gzip
import os
import sys
import types
from pathlib import Path
from typing import Any

import pytest
from road_fixture import tiles
from test_road import H
from test_road_snapshot import RUNS, _Reports, _StopAtTime, _street_trams

from mobsim_worker.jobs.road import checkpoint
from mobsim_worker.runner import sweep_checkpoints


def test_join_output_keeps_whole_elements_of_both_parts(tmp_path: Path) -> None:
    before = tmp_path / "before.xml"
    after = tmp_path / "after.xml"
    # Up to the checkpoint: the root is not closed, and the last element was cut while it was written.
    before.write_bytes(
        b'<?xml version="1.0"?>\n<!-- c -->\n<out a="1">\n  <x i="1"/>\n  <y i="2"><z/></y>\n  <x i='
    )
    after.write_bytes(b'<?xml version="1.0"?>\n<out a="1">\n  <x i="3"/>\n</out>\n')
    checkpoint.join_output(str(before), str(after))
    text = after.read_bytes()
    assert text.count(b"<out ") == 1
    assert text.rstrip().endswith(b"</out>")
    assert [b'i="1"' in text, b'i="2"' in text, b'i="3"' in text] == [True, True, True]
    assert text.index(b'i="2"') < text.index(b'i="3"')
    assert b"<x i=\n" not in text and not text.rstrip().endswith(b"i=</out>")


def test_join_output_with_nothing_written_after(tmp_path: Path) -> None:
    before = tmp_path / "b.xml"
    before.write_bytes(b"<out>\n  <x/>\n")
    after = tmp_path / "a.xml"
    checkpoint.join_output(str(before), str(after))
    assert after.read_bytes().replace(b" ", b"").replace(b"\n", b"") == b"<out><x/></out>"


def test_store_drops_checkpoints_of_other_files(tmp_path: Path) -> None:
    store = checkpoint.Store(str(tmp_path / "cp"))
    assert store.check("one") is False
    store.put("run", "finished", {"n": 1}, checkpoint.Shared())
    assert store.check("one") is True
    assert store.get("run", "finished", checkpoint.Shared()) == {"n": 1}
    # Another network or other settings: what was kept is dropped.
    again = checkpoint.Store(str(tmp_path / "cp"))
    assert again.check("two") is False
    assert again.get("run", "finished", checkpoint.Shared()) is None


def test_a_stop_between_the_two_renames_keeps_the_checkpoint(tmp_path: Path) -> None:
    store = checkpoint.Store(str(tmp_path / "cp"))
    d = store.stage_dir("run")
    os.makedirs(d + ".new")
    Path(d + ".new", "done").write_text("25200.0")
    assert store.has("run")
    assert os.path.exists(os.path.join(d, "done"))


def test_exhaust_intervals_close_at_the_checkpoints_of_a_peak_off_the_half_hour(tmp_path: Path) -> None:
    from mobsim_worker.jobs.road import sim  # noqa: PLC0415

    path = tmp_path / "m.add.xml"
    sim.write_measures(str(path), "e.xml", every_s=1800.0, anchor=7.25 * H)
    text = path.read_text()
    # SUMO refuses a negative begin; 900 + n × 1800 s closes at 7:15, 7:45 and so on.
    assert 'begin="900"' in text and 'period="1800"' in text


def test_store_skips_a_broken_file(tmp_path: Path) -> None:
    store = checkpoint.Store(str(tmp_path / "cp"))
    store.check("fp")
    os.makedirs(store.stage_dir("run"))
    Path(store.stage_dir("run"), "finished.pkl.gz").write_bytes(b"not gzip")
    assert store.get("run", "finished", checkpoint.Shared()) is None


def test_fingerprint_ignores_the_folder_and_when_files_were_made(tmp_path: Path) -> None:
    def made(folder: Path, when: str) -> list[str]:
        folder.mkdir()
        f = folder / "net.xml"
        f.write_text(f"<!-- generated on {when} --><net file='{folder}/x.xml'/>")
        return [str(f)]

    a = checkpoint.fingerprint(made(tmp_path / "a", "2026-12-29T10:00:00"), str(tmp_path / "a"), (1,))
    b = checkpoint.fingerprint(made(tmp_path / "b", "2026-12-29T11:00:00"), str(tmp_path / "b"), (1,))
    assert a == b
    assert checkpoint.fingerprint([], str(tmp_path / "a"), (2,)) != checkpoint.fingerprint(
        [], str(tmp_path / "a"), (1,)
    )


class _Counter:
    """A kernel whose state is the calls it was given."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[Any, ...]]] = []

    def run_until(self, t: float) -> None:
        self.calls.append(("run_until", (t,)))

    def set_entry_open(self, entry: str, is_open: bool) -> None:
        self.calls.append(("set_entry_open", (entry, is_open)))

    def now(self) -> int:
        return len(self.calls)


def test_kernel_log_plays_the_calls_again_on_a_fresh_kernel(tmp_path: Path, monkeypatch: Any) -> None:
    monkeypatch.setattr(checkpoint.KernelLog, "CHUNK", 3)
    log = checkpoint.KernelLog(_Counter(), str(tmp_path / "run.log.gz"))
    for i in range(7):
        log.run_until(float(i))
    log.set_entry_open("e1", False)
    assert log.now() == 8  # a call that changes nothing goes straight through, unrecorded
    log.sync()
    saved = tmp_path / "saved.log.gz"
    saved.write_bytes((tmp_path / "run.log.gz").read_bytes())
    fresh = checkpoint.KernelLog(_Counter(), str(tmp_path / "again.log.gz"))
    assert fresh.replay(str(saved)) == 8
    assert fresh.kernel.calls == log.kernel.calls
    # Recording goes on after the played calls.
    fresh.run_until(9.0)
    fresh.sync()
    with gzip.open(tmp_path / "again.log.gz", "rb") as f:
        assert f.read()


def test_state_of_leaves_out_what_is_not_saved() -> None:
    class Hook:
        NOT_SAVED = ("kernel",)

        def __init__(self) -> None:
            self.kernel = object()
            self.n = 1
            self.fn = lambda: 1

    h = Hook()
    state = checkpoint.state_of(h)
    assert "kernel" not in state and "fn" not in state and state["n"] == 1
    h.n = 5
    checkpoint.restore(h, state)
    assert h.n == 1


class _Rows:
    def __init__(self, rows: list[tuple[str]]) -> None:
        self.rows = rows

    def fetchall(self) -> list[tuple[str]]:
        return self.rows


class _Conn:
    def __init__(self, kept: list[str]) -> None:
        self.kept = kept
        self.asked: list[Any] = []

    def execute(self, _sql: str, params: Any) -> _Rows:
        self.asked.append(params)
        return _Rows([(k,) for k in self.kept if k in params["ids"]])


def test_worker_removes_checkpoints_of_runs_that_will_not_go_on(tmp_path: Path) -> None:
    for name in ("paused-run", "done-run"):
        (tmp_path / name / "road-am").mkdir(parents=True)
    conn = _Conn(["paused-run"])
    assert sweep_checkpoints(conn, tmp_path) == 1  # type: ignore[arg-type]
    assert sorted(os.listdir(tmp_path)) == ["paused-run"]
    assert sweep_checkpoints(_Conn([]), tmp_path / "none") == 0  # type: ignore[arg-type]


# Whole runs (SUMO) ------------------------------------------------------------------------------------------


@pytest.fixture
def every_5_min(monkeypatch: Any) -> None:
    """Checkpoints every 5 simulated minutes, so a 30 min peak has a few."""
    pytest.importorskip("libsumo")
    from mobsim_worker.jobs.road import sim  # noqa: PLC0415

    monkeypatch.setattr(sim, "PROGRESS_MIN_WALL_S", 0.0)
    monkeypatch.setattr(checkpoint, "EVERY_S", 300.0)


class _StopInStage(_Reports):
    """Stops the run in a run without priority (``without_priority``) at or after ``t``."""

    def __init__(self, t: float) -> None:
        super().__init__()
        self.t = t

    def should_stop(self) -> bool:
        return any(r.get("without_priority") and float(r.get("t", 0.0)) >= self.t for r in self.reports)


def _run(
    case: str, folder: Path, reporter: _Reports, workdir: Path, **params: Any
) -> tuple[str, dict[str, Any]]:
    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    scenario, settings, _ = RUNS[case]
    s = {"params": {**settings["params"], "checkpoints": str(folder), **params}}
    workdir.mkdir()
    outcome, result, _replay = run_road(s, scenario(), tiles(), reporter, str(workdir))
    return outcome, result


def _resumed(result: dict[str, Any]) -> bool:
    return any(n["msg"]["key"] == "road.note.resumed" for n in result["notes"])


def _emitted(result: dict[str, Any]) -> float:
    return sum(float(s["car_km"]) for s in result["emissions"]["streets"])


@pytest.mark.usefixtures("every_5_min")
def test_a_peak_cut_short_goes_on_from_its_last_checkpoint(tmp_path: Path) -> None:
    folder = tmp_path / "cp"
    outcome, whole = _run("conflicts", tmp_path / "cp-whole", _Reports(), tmp_path / "whole")
    assert outcome == "done" and not _resumed(whole)
    assert not (tmp_path / "cp-whole").exists()  # a finished peak keeps none

    outcome, _ = _run("conflicts", folder, _StopAtTime(7.2 * H), tmp_path / "cut")
    assert outcome == "stopped"
    assert (folder / "period1" / "run" / "done").exists()

    rec = _Reports()
    outcome, again = _run("conflicts", folder, rec, tmp_path / "again")
    assert outcome == "done" and _resumed(again)
    assert not folder.exists()
    # It went on from the checkpoint, not from the start of the warm-up.
    first = next(float(r["t"]) for r in rec.reports if r.get("step") == "simulating" and "t" in r)
    assert first >= 7.1 * H
    # Close to the run that was not cut (SUMO's vehicles act on a 1 s step from the saved point).
    assert _emitted(again) == pytest.approx(_emitted(whole), rel=0.05)
    assert [ln["name"] for ln in again["lines"]] == [ln["name"] for ln in whole["lines"]]
    assert again["lines"][0]["trips_run"] == whole["lines"][0]["trips_run"]


@pytest.mark.usefixtures("every_5_min")
def test_a_stop_in_a_run_without_priority_keeps_the_finished_run(tmp_path: Path) -> None:
    folder = tmp_path / "cp"
    outcome, _ = _run("priority", folder, _StopInStage(7.2 * H), tmp_path / "cut")
    assert outcome == "stopped"
    assert (folder / "period1" / "run" / "finished.pkl.gz").exists()
    rec = _Reports()
    outcome, again = _run("priority", folder, rec, tmp_path / "again")
    assert outcome == "done" and _resumed(again)
    # The run with priority was not run again: only the runs without it report SUMO's progress.
    assert all(r.get("without_priority") for r in rec.reports if r.get("step") == "simulating" and "t" in r)


@pytest.mark.usefixtures("every_5_min")
def test_trams_go_on_from_the_checkpoint(tmp_path: Path, monkeypatch: Any) -> None:
    from test_trams import FakeKernel  # noqa: PLC0415

    from mobsim_worker.jobs.road.job import run_road  # noqa: PLC0415 (needs SUMO)

    monkeypatch.setitem(sys.modules, "mobsim_kernels", types.SimpleNamespace(StreetCoSim=FakeKernel))
    folder = tmp_path / "cp"
    s = {"params": {"from_s": 7 * H, "to_s": 7.25 * H, "warmup_s": 0, "seed": 1, "checkpoints": str(folder)}}

    def run(reporter: _Reports, name: str) -> tuple[str, dict[str, Any]]:
        (tmp_path / name).mkdir()
        outcome, result, _ = run_road(s, _street_trams(), tiles(), reporter, str(tmp_path / name))
        return outcome, result

    outcome, whole = run(_Reports(), "whole")
    assert outcome == "done"
    outcome, _ = run(_StopAtTime(7.12 * H), "cut")
    assert outcome == "stopped"
    assert (folder / "period1" / "run" / "kernel.log.gz").exists()
    outcome, again = run(_Reports(), "again")
    assert outcome == "done" and _resumed(again)
    # The trams handed to the streets before the cut are counted once, as in the run that was not cut.
    assert [t["trams"] for t in again["trams"]] == [t["trams"] for t in whole["trams"]]
    assert [t["departures"] for t in again["tram_lines"]] == [t["departures"] for t in whole["tram_lines"]]


@pytest.mark.usefixtures("every_5_min")
def test_counted_streets_of_a_car_matrix_add_up_across_the_cut(tmp_path: Path) -> None:
    pytest.importorskip("numpy")  # SUMO's routeSampler
    outcome, whole = _run("matrix", tmp_path / "cp-whole", _Reports(), tmp_path / "whole")
    assert outcome == "done"
    folder = tmp_path / "cp"
    assert _run("matrix", folder, _StopAtTime(7.2 * H), tmp_path / "cut")[0] == "stopped"
    outcome, again = _run("matrix", folder, _Reports(), tmp_path / "again")
    assert outcome == "done" and _resumed(again)
    # Each count's window is measured whole: what was counted before the cut is added to what came after.
    got = {c["id"]: c["modelled_h"] for c in again["counts"]["counts"]}
    want = {c["id"]: c["modelled_h"] for c in whole["counts"]["counts"]}
    assert want["s"] and got["s"] == pytest.approx(want["s"], rel=0.15)
    assert got["far"] is None


@pytest.mark.usefixtures("every_5_min")
def test_a_peak_off_the_half_hour_goes_on_too(tmp_path: Path) -> None:
    folder = tmp_path / "cp"
    peak = {"from_s": 7.25 * H, "to_s": 7.75 * H}
    assert _run("depot_line", folder, _StopAtTime(7.45 * H), tmp_path / "cut", **peak)[0] == "stopped"
    assert (folder / "period1" / "run" / "done").exists()
    outcome, again = _run("depot_line", folder, _Reports(), tmp_path / "again", **peak)
    assert outcome == "done" and _resumed(again)
    assert _emitted(again) > 0


@pytest.mark.usefixtures("every_5_min")
def test_a_checkpoint_sumo_cannot_load_starts_the_peak_over(tmp_path: Path) -> None:
    folder = tmp_path / "cp"
    assert _run("depot_line", folder, _StopAtTime(7.2 * H), tmp_path / "cut")[0] == "stopped"
    (folder / "period1" / "run" / "state.xml").write_text("<snapshot broken")
    rec = _Reports()
    outcome, again = _run("depot_line", folder, rec, tmp_path / "again")
    assert outcome == "done" and not _resumed(again)
    assert not folder.exists()
