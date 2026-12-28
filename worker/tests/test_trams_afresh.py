"""A street peak's trams start afresh when the day's railway locks up before the peak (``trams.Trams.start``),
as a capacity period plans its own service (Homlo, 28 Dec 2026: on the Damascus rerun the railway locked up at
11:51, so the evening peak had no trams although its capacity period had)."""

from __future__ import annotations

import json

from mobsim_worker.jobs.road import trams

H = 3600.0


class Kernel:
    def __init__(self, names: list[str], locks_up_at: float | None = None) -> None:
        self.names = names
        self.locks_up_at = locks_up_at
        self.t = 0.0

    def line_names(self) -> str:
        return json.dumps(self.names)

    def run_until(self, t: float) -> None:
        if self.locks_up_at is not None and t > self.locks_up_at:
            self.t = self.locks_up_at
            raise RuntimeError(f"deadlock at {self.locks_up_at:.0f} s: trains 2 wait for routes")
        self.t = t

    def time(self) -> float:
        return self.t


def test_trams_locked_up_before_the_peak_start_afresh_with_the_peaks_own_service() -> None:
    day = Kernel(["T1", "T2"], locks_up_at=11.85 * H)
    peak = Kernel(["T1"])
    t = trams.Trams(kernel=day, streets=[], begin=15 * H, afresh=lambda: peak)
    t.start()
    assert t.error is None
    assert t.restarted == "deadlock at 42660 s: trains 2 wait for routes"
    assert t.kernel is peak and peak.time() == 15 * H
    assert t.names == ["T1"]


def test_trams_that_reach_the_peak_keep_the_days_railway() -> None:
    day = Kernel(["T1"])
    t = trams.Trams(kernel=day, streets=[], begin=7 * H, afresh=lambda: Kernel(["X"]))
    t.start()
    assert (t.error, t.restarted) == (None, None)
    assert t.kernel is day and t.names == ["T1"]


def test_when_the_peak_alone_cannot_run_either_the_run_goes_on_without_trams() -> None:
    day = Kernel(["T1"], locks_up_at=10 * H)
    t = trams.Trams(kernel=day, streets=[], begin=15 * H, afresh=lambda: Kernel(["T1"], locks_up_at=14.5 * H))
    t.start()
    assert t.restarted is None
    assert t.error is not None
    assert t.error.startswith("deadlock at 36000 s")
    assert "could not go on either (deadlock at 52200 s" in t.error


def test_a_peak_with_no_service_of_its_own_goes_on_without_trams() -> None:
    def none() -> Kernel:
        raise ValueError("no line has service in this period")

    t = trams.Trams(kernel=Kernel(["T1"], locks_up_at=10 * H), streets=[], begin=15 * H, afresh=none)
    t.start()
    assert t.error is not None and "no line has service in this period" in t.error


def test_without_a_second_try_the_trams_stop_as_before() -> None:
    t = trams.Trams(kernel=Kernel(["T1"], locks_up_at=10 * H), streets=[], begin=15 * H)
    t.start()
    assert t.error == "deadlock at 36000 s: trains 2 wait for routes"
    assert t.restarted is None


class Kernels:
    """``mobsim_kernels`` with a ``StreetCoSim`` whose day locks up at 11:51 and whose periods run."""

    def __init__(self) -> None:
        self.periods: list[tuple[float, float] | None] = []

    def StreetCoSim(  # noqa: N802 (the kernel's class name)
        self, topology: str, lines: str, params: str, period: tuple[float, float] | None = None
    ) -> Kernel:
        self.periods.append(period)
        if period is None:
            return Kernel(["T1", "T2"], locks_up_at=42703.0)
        # A period's kernel locks up once it runs past its own recovery, like the day's would.
        return Kernel([f"T1 {period[0] / H:.0f}h"], locks_up_at=period[1] + 1800.0)


def test_each_peak_starts_afresh_with_its_own_service() -> None:
    from mobsim_worker.jobs.road.job import tram_maker  # noqa: PLC0415

    kernels = Kernels()
    make = tram_maker(kernels, "{}", "[]", "{}", [], kernels.StreetCoSim("{}", "[]", "{}"))
    morning = make(6 * H, (7 * H, 9 * H))
    assert (morning.error, morning.restarted) == (None, None)  # the day's railway reaches the morning
    evening = make(15 * H, (16 * H, 19 * H))
    assert evening.error is None
    assert evening.restarted is not None and evening.restarted.startswith("deadlock at 42703 s")
    # The evening's trams run the evening's service, not the morning's.
    assert kernels.periods[-1] == (16 * H, 19 * H)
    assert evening.names == ["T1 16h"]
