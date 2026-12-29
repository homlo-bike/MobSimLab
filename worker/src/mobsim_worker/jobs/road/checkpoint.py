"""Checkpoints of a road run's SUMO runs: a run paused or stopped part way goes on from the last (RUN-2).

A street peak runs SUMO for up to an hour and a half. Every ``EVERY_S`` simulated seconds (counted from the
reported period's start, so the interval outputs close there too) a run saves, in its own folder:

* SUMO's state (``libsumo.simulation.saveState``, with its random numbers and full precision);
* the output files written so far (stop output, trip info, conflicts, the interval measures);
* what the loop and the step hooks learned so far (``run_sumo``'s own counters, the watches, the trams, the
  depot runs, the crossings, priority, the junction counts), pickled.

On resume the road run builds its network, plans and files again (they come out the same: the road run is
repeatable), checks them against the checkpoint's fingerprint, starts SUMO from the saved state and goes on.
SUMO's output files are joined back together when the run ends: what was written before the checkpoint,
then what the resumed run wrote. SUMO keeps what it writes in memory until it has a few kilobytes, so its
files are flushed before they are copied (``flush_outputs``); a SUMO that cannot flush them keeps no
checkpoints, since its copies would miss what it had not written yet.

What a saved state does not carry, and how it comes back:

* a traffic light's program set by the run (``setRedYellowGreenState``, the ``online`` program): saved and
  set again (``tls``), with the time left of its phase;
* a vehicle's speed set by the run (``vehicle.setSpeed``): set again by the hook that set it;
* the rail kernel of the trams (``mobsim_kernels.StreetCoSim``), which cannot be saved: every call that
  changes it is recorded (``KernelLog``) and played again on a kernel made afresh, which then is where it
  was, as the kernel is deterministic (the trams it handed to SUMO, waiting at their portal included, are
  in SUMO's state);
* encounters SUMO's SSM device was following at the checkpoint: lost (conflicts that ended before it are
  kept).

SUMO does not load its state back exactly with the 1 s action step the runs use at 0.5 s steps: a few
vehicles move by a fraction of a metre, and from there traffic goes its own way. A resumed run is a run
of the same peak, close to the one not stopped but not the same (Homlo's choice, 29 Dec 2026).
"""

from __future__ import annotations

import contextlib
import gzip
import hashlib
import io
import math
import os
import pickle  # noqa: S403 (the worker's own files, written by this module)
import re
import shutil
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

import structlog

log = structlog.get_logger("mobsim_worker")

#: Simulated seconds between two checkpoints (at 4–5 times real time, 6 to 8 minutes of a Damascus peak).
EVERY_S = 1800.0

#: Version of what a checkpoint holds; a checkpoint of another version is not loaded.
VERSION = 1


def flush_outputs(libsumo: Any) -> bool:
    """Make SUMO write out what it keeps for its output files; False when this SUMO cannot.

    libsumo has no call for it, but its library has SUMO's own ``OutputDevice::flushAll``, a static function
    without arguments.
    """
    import ctypes  # noqa: PLC0415

    try:
        lib = ctypes.CDLL(libsumo._libsumo.__file__)
        flush = lib["_ZN12OutputDevice8flushAllEv"]
    except (AttributeError, OSError, KeyError) as e:
        log.warning("road checkpoints off", reason="SUMO's outputs cannot be flushed", error=str(e))
        return False
    flush.restype = None
    flush.argtypes = []
    flush()
    return True


#: SUMO's options for a state that loads back as close as SUMO can.
SAVE_OPTIONS = ("--save-state.rng", "--save-state.precision", "17")


#: The time in the header SUMO's tools write (``<!-- generated on 2026-12-29T10:49:41 by ...``).
_GENERATED = re.compile(rb"generated on \S+")


def fingerprint(paths: Iterable[str], workdir: str, extra: Any = None) -> str:
    """A hash of the files a SUMO run is given (network, routes, additional files) and of ``extra``.

    A checkpoint is loaded only into a run whose files hash the same, so a resumed run never goes on from a
    state of other streets or other vehicles. The run's folder is new each time (a temporary one): where the
    files name it, it is left out of the hash. SUMO's version and the road code are in it too, so a run
    resumed after an update starts its peak over rather than load a state or trackers of other code.
    """
    h = hashlib.sha256()
    h.update(_code_version().encode())
    here = os.path.abspath(workdir).encode()
    for p in sorted(set(paths)):
        h.update(os.path.relpath(p, workdir).encode())
        try:
            with open(p, "rb") as f:
                h.update(_GENERATED.sub(b"", f.read().replace(here, b"<workdir>")))
        except FileNotFoundError:
            h.update(b"-")
    h.update(repr(extra).encode())
    return h.hexdigest()


def _code_version() -> str:
    """SUMO's version and a hash of the road job's code (this folder's modules)."""
    import importlib.metadata  # noqa: PLC0415

    h = hashlib.sha256()
    try:
        h.update(importlib.metadata.version("libsumo").encode())
    except importlib.metadata.PackageNotFoundError:
        h.update(b"no libsumo")
    here = os.path.dirname(os.path.abspath(__file__))
    for name in sorted(os.listdir(here)):
        if name.endswith(".py"):
            with open(os.path.join(here, name), "rb") as f:
                h.update(name.encode() + b"\0" + f.read())
    return h.hexdigest()


class Shared:
    """Objects the run makes again on resume, which a checkpoint names instead of saving.

    The plans' vehicles and lines, the network, and the rail kernel (which cannot be pickled).
    """

    def __init__(self, plans: Sequence[Any] = (), net: Any = None) -> None:
        """Name the run's vehicles, lines and network."""
        self.vehicles: dict[str, Any] = {v.id: v for p in plans for v in p.vehicles}
        self.plans: dict[int, Any] = {p.index: p for p in plans}
        self.net = net

    def name(self, obj: Any) -> tuple[str, ...] | None:
        """The name a checkpoint saves for ``obj``, or None to save it as it is."""
        from mobsim_worker.jobs.road.service import LinePlan, TransitVehicle  # noqa: PLC0415

        if isinstance(obj, TransitVehicle):
            vid = str(getattr(obj, "id", ""))
            if self.vehicles.get(vid) is obj:
                return ("vehicle", vid)
        if isinstance(obj, LinePlan):
            index = int(getattr(obj, "index", -1))
            if self.plans.get(index) is obj:
                return ("plan", str(index))
        if self.net is not None and (obj is self.net or obj is getattr(self.net, "net", None)):
            return ("net",) if obj is self.net else ("sumonet",)
        if type(obj).__module__.startswith("mobsim_kernels"):
            return ("kernel",)
        return None

    def find(self, name: tuple[str, ...]) -> Any:
        """The object of this run a saved name stands for."""
        kind = name[0]
        if kind == "vehicle":
            return self.vehicles[name[1]]
        if kind == "plan":
            return self.plans[int(name[1])]
        if kind == "net":
            return self.net
        if kind == "sumonet":
            return getattr(self.net, "net", None)
        return None  # the kernel: made again by its owner (``KernelLog``)


class _Pickler(pickle.Pickler):
    def __init__(self, f: io.BytesIO, shared: Shared) -> None:
        super().__init__(f, protocol=pickle.HIGHEST_PROTOCOL)
        self.shared = shared

    def persistent_id(self, obj: Any) -> Any:  # noqa: D102
        return self.shared.name(obj)


class _Unpickler(pickle.Unpickler):
    def __init__(self, f: io.BytesIO, shared: Shared) -> None:
        super().__init__(f)
        self.shared = shared

    def persistent_load(self, pid: Any) -> Any:  # noqa: D102
        return self.shared.find(tuple(pid))


def dumps(value: Any, shared: Shared) -> bytes:
    """Pickle ``value``, naming the run's own objects (``Shared``) instead of saving them."""
    f = io.BytesIO()
    _Pickler(f, shared).dump(value)
    return gzip.compress(f.getvalue(), compresslevel=3)


def loads(data: bytes, shared: Shared) -> Any:
    """Unpickle what ``dumps`` saved, with this run's own objects for the names."""
    return _Unpickler(io.BytesIO(gzip.decompress(data)), shared).load()  # noqa: S301 (own files)


def state_of(obj: Any) -> dict[str, Any]:
    """What a checkpoint keeps of a step hook: its attributes, but not the functions it was given."""
    skip = set(getattr(obj, "NOT_SAVED", ()))
    return {k: v for k, v in vars(obj).items() if k not in skip and not callable(v)}


def restore(obj: Any, state: Mapping[str, Any]) -> None:
    """Put a step hook back where it was: its saved attributes over the ones it was made with."""
    for k, v in state.items():
        setattr(obj, k, v)


class KernelLog:
    """Records the calls that change a rail kernel, to play them again on a kernel made afresh.

    The kernel (``mobsim_kernels.StreetCoSim``) is deterministic: the same calls from the same start give the
    same state. Wraps the kernel; every other call goes straight to it. The calls go to a file in chunks
    (a Damascus peak makes a few hundred thousand), not into memory, which a street peak has little of.
    """

    #: The kernel's methods that change it (``&mut self`` in crates/mobsim-py/src/lib.rs).
    CHANGING = frozenset(
        {"run_until", "step", "set_entry_open", "drive_on_street", "street_trains", "street_events"}
    )

    #: Calls kept in memory before they are written.
    CHUNK = 4096

    def __init__(self, kernel: Any, path: str) -> None:
        """Wrap ``kernel``, which is where it should be when recording starts; record to ``path``."""
        self.kernel = kernel
        self.path = path
        self._calls: list[tuple[str, tuple[Any, ...]]] = []

    def __getattr__(self, name: str) -> Any:
        """The kernel's method, recording its calls when it changes the kernel."""
        fn = getattr(self.kernel, name)
        if name not in KernelLog.CHANGING:
            return fn

        def recorded(*args: Any) -> Any:
            self._calls.append((name, args))
            if len(self._calls) >= KernelLog.CHUNK:
                self.sync()
            return fn(*args)

        return recorded

    def sync(self) -> None:
        """Write the calls kept in memory to the file (a whole gzip member, so a copy reads back)."""
        if not self._calls:
            return
        os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
        with gzip.open(self.path, "ab", compresslevel=3) as f:
            pickle.dump(self._calls, f, protocol=pickle.HIGHEST_PROTOCOL)
        self._calls = []

    def replay(self, saved: str) -> int:
        """Play the calls recorded in ``saved`` on this kernel; they become the start of this log's file.

        Returns how many calls were played.
        """
        n = 0
        if os.path.abspath(saved) != os.path.abspath(self.path):
            shutil.copyfile(saved, self.path)
        with gzip.open(self.path, "rb") as f:
            while True:
                try:
                    chunk = pickle.load(f)  # noqa: S301 (own file)
                except EOFError:
                    break
                for name, args in chunk:
                    getattr(self.kernel, name)(*args)
                n += len(chunk)
        return n


@dataclass
class Saved:
    """A loaded checkpoint of one SUMO run (a ``stage``)."""

    t: float
    state_file: str
    #: Output file → its copy as written up to the checkpoint.
    outputs: dict[str, str]
    payload: Any
    #: Programs the run had set on traffic lights: id → (state, seconds left of the phase).
    tls: dict[str, tuple[str, float]] = field(default_factory=dict)


class Store:
    """The checkpoints of one road run (one street peak of a simulation), in a folder of its own.

    Each SUMO run of the peak (the run itself, and the runs without priority and without the corridor plans)
    is a ``stage``; a stage keeps only its latest checkpoint. ``fingerprint`` names the files the run was
    built from: a checkpoint of another fingerprint is dropped.
    """

    def __init__(self, folder: str, every_s: float | None = None) -> None:
        """Keep checkpoints in ``folder`` (made when the first is saved), every ``every_s`` (``EVERY_S``)."""
        self.folder = folder
        self.every_s = EVERY_S if every_s is None else every_s
        #: Whether the run went on from a checkpoint or a finished stage kept here.
        self.resumed = False
        self.fingerprint = ""

    def stage_dir(self, stage: str) -> str:
        """The folder of a stage's checkpoint.

        A stop between the two renames of ``save`` leaves no such folder, but a whole ``.new`` or ``.old``
        one (with its ``done`` file): it is put back first.
        """
        d = os.path.join(self.folder, re.sub(r"[^a-z0-9_]", "_", stage.lower()))
        if not os.path.exists(d):
            for left in (d + ".new", d + ".old"):
                if os.path.exists(os.path.join(left, "done")):
                    with contextlib.suppress(OSError):
                        os.replace(left, d)
                    break
        return d

    def check(self, fp: str) -> bool:
        """Set the run's fingerprint; drop every checkpoint of another one. True when one was kept."""
        self.fingerprint = fp
        mark = os.path.join(self.folder, "fingerprint")
        try:
            with open(mark, encoding="utf-8") as f:
                old = f.read().strip()
        except FileNotFoundError:
            old = None
        if old == f"{VERSION}:{fp}":
            return True
        if old is not None:
            log.warning("road checkpoint dropped", reason="the run's files changed", folder=self.folder)
        self.clear()
        os.makedirs(self.folder, exist_ok=True)
        with open(mark, "w", encoding="utf-8") as f:
            f.write(f"{VERSION}:{fp}")
        return False

    def has(self, stage: str) -> bool:
        """Whether ``stage`` has a checkpoint."""
        return os.path.exists(os.path.join(self.stage_dir(stage), "done"))

    def put(self, stage: str, name: str, value: Any, shared: Shared) -> None:
        """Keep a value of a stage that finished (what a later stage needs), atomically.

        A value that cannot be kept (a full disk) is left out: the stage then runs again on resume.
        """
        d = self.stage_dir(stage)
        tmp = os.path.join(d, f"{name}.tmp")
        try:
            os.makedirs(d, exist_ok=True)
            with open(tmp, "wb") as f:
                f.write(dumps(value, shared))
            os.replace(tmp, os.path.join(d, f"{name}.pkl.gz"))
        except Exception as e:  # noqa: BLE001 (a checkpoint is an aid: the run goes on without it)
            log.warning("road checkpoint not kept", stage=stage, error=str(e) or type(e).__name__)

    def get(self, stage: str, name: str, shared: Shared) -> Any:
        """A value ``put`` kept, or None."""
        try:
            with open(os.path.join(self.stage_dir(stage), f"{name}.pkl.gz"), "rb") as f:
                value = loads(f.read(), shared)
        except FileNotFoundError:
            return None
        except Exception as e:  # noqa: BLE001 (a broken file only costs the stage's time again)
            log.warning("road checkpoint not read", stage=stage, error=str(e) or type(e).__name__)
            return None
        return value

    def save(
        self,
        stage: str,
        t: float,
        libsumo: Any,
        outputs: Sequence[str],
        payload: Any,
        shared: Shared,
        extra: Callable[[str], None] | None = None,
        workdir: str = "",
        before: Mapping[str, str] | None = None,
    ) -> None:
        """Save a checkpoint of ``stage`` at simulated time ``t``; the stage's earlier one is replaced.

        Written to a new folder and swapped in, so a stop while saving leaves the earlier one whole. The
        outputs are named relative to ``workdir`` (the run's folder, a new one on resume); an output with a
        part written before the run was resumed (``before``) is saved joined to it.
        """
        d = self.stage_dir(stage)
        new = d + ".new"
        shutil.rmtree(new, ignore_errors=True)
        os.makedirs(new)
        if not flush_outputs(libsumo):
            raise CheckpointUnusable("SUMO's outputs cannot be flushed")
        libsumo.simulation.saveState(os.path.join(new, "state.xml"))
        copies: dict[str, str] = {}
        for i, p in enumerate(outputs):
            c = os.path.join(new, f"out{i}.xml")
            if before and p in before:
                join_output(before[p], p, c)
                copies[p] = c
            elif os.path.exists(p):
                shutil.copyfile(p, c)
                copies[p] = c
        tls: dict[str, tuple[str, float]] = {}
        for tl in libsumo.trafficlight.getIDList():
            if libsumo.trafficlight.getProgram(tl) == "online":
                left = float(libsumo.trafficlight.getNextSwitch(tl)) - t
                tls[tl] = (str(libsumo.trafficlight.getRedYellowGreenState(tl)), left)
        if extra is not None:
            extra(new)
        # The copies are named by where they are in the stage's folder once it is swapped in.
        copies = {
            os.path.relpath(p, workdir or "/"): os.path.join(d, os.path.basename(c))
            for p, c in copies.items()
        }
        body = {"version": VERSION, "t": t, "outputs": copies, "tls": tls, "payload": payload}
        with open(os.path.join(new, "checkpoint.pkl.gz"), "wb") as f:
            f.write(dumps(body, shared))
        with open(os.path.join(new, "done"), "w", encoding="utf-8") as f:
            f.write(str(t))
        old = d + ".old"
        shutil.rmtree(old, ignore_errors=True)
        if os.path.exists(d):
            # Keep finished values of the stage (``put``) with the new checkpoint.
            for name in os.listdir(d):
                if name.endswith(".pkl.gz") and name != "checkpoint.pkl.gz":
                    shutil.copyfile(os.path.join(d, name), os.path.join(new, name))
            os.replace(d, old)
        os.replace(new, d)
        shutil.rmtree(old, ignore_errors=True)
        log.info("road checkpoint saved", stage=stage, t=t)

    def load(self, stage: str, shared: Shared) -> Saved | None:
        """The stage's checkpoint, or None (none, or one that cannot be read: the stage starts over)."""
        d = self.stage_dir(stage)
        if not self.has(stage):
            return None
        try:
            with open(os.path.join(d, "checkpoint.pkl.gz"), "rb") as f:
                body = loads(f.read(), shared)
        except Exception as e:  # noqa: BLE001 (a broken checkpoint only costs the time since the run started)
            log.warning("road checkpoint not read", stage=stage, error=str(e) or type(e).__name__)
            return None
        if body.get("version") != VERSION:
            return None
        return Saved(
            float(body["t"]),
            os.path.join(d, "state.xml"),
            dict(body["outputs"]),
            body["payload"],
            dict(body.get("tls") or {}),
        )

    def drop(self, stage: str) -> None:
        """Drop a stage's checkpoint (the stage is done, and what it left is saved with ``put``)."""
        d = self.stage_dir(stage)
        for name in ("done", "checkpoint.pkl.gz", "state.xml"):
            with contextlib.suppress(FileNotFoundError):
                os.remove(os.path.join(d, name))
        for name in os.listdir(d) if os.path.isdir(d) else []:
            if name.startswith("out") and name.endswith(".xml"):
                os.remove(os.path.join(d, name))

    def clear(self) -> None:
        """Remove every checkpoint of the run (it finished, or its files changed)."""
        shutil.rmtree(self.folder, ignore_errors=True)


_ROOT_OPEN = re.compile(rb"<([A-Za-z_][\w.-]*)(?:\s[^>]*)?>")


def join_output(before: str, after: str, dest: str | None = None) -> None:
    """Make ``after`` (a SUMO output written from the checkpoint on) hold ``before``'s elements first.

    ``before`` is the same output as written up to the checkpoint: its root element may not be closed yet,
    and its last element may be cut. Its whole elements are kept, then ``after``'s, under one root, in
    ``dest`` (``after`` itself when None).
    """
    with open(before, "rb") as f:
        head = f.read()
    try:
        with open(after, "rb") as f:
            tail = f.read()
    except FileNotFoundError:
        tail = b""
    root = _root_open(head)
    if root is None:
        return
    name, start = root
    end_tag = b"</" + name + b">"
    body_before = _whole_elements(head[start:], end_tag)
    rest = _root_open(tail)
    body_after = b""
    if rest is not None:
        body_after = tail[rest[1] :]
        cut = body_after.rfind(end_tag)
        if cut >= 0:
            body_after = body_after[:cut]
        body_after = _whole_elements(body_after, end_tag)
    target = dest or after
    tmp = target + ".joined"
    with open(tmp, "wb") as f:
        f.write(head[:start])
        f.write(body_before)
        f.write(body_after)
        f.write(end_tag + b"\n")
    os.replace(tmp, target)


def _root_open(data: bytes) -> tuple[bytes, int] | None:
    """The root element's name and where its content starts (after the XML declaration and comments)."""
    i = 0
    while True:
        j = data.find(b"<", i)
        if j < 0:
            return None
        if data.startswith(b"<?", j):
            i = data.find(b"?>", j) + 2
            continue
        if data.startswith(b"<!--", j):
            k = data.find(b"-->", j)
            if k < 0:
                return None
            i = k + 3
            continue
        m = _ROOT_OPEN.match(data, j)
        if m is None:
            return None
        return m.group(1), m.end()


def _whole_elements(body: bytes, end_tag: bytes) -> bytes:
    """``body`` up to the end of its last whole top-level element (a cut one at the end is left out)."""
    import xml.parsers.expat  # noqa: PLC0415

    cut = body.rfind(end_tag)
    if cut >= 0:
        body = body[:cut]
    depth = 0
    last = 0
    p = xml.parsers.expat.ParserCreate()
    # The bytes are parsed under a root of their own, so offsets are shifted by its length.
    prefix = b"<r>"

    def start(_name: str, _attrs: Any) -> None:
        nonlocal depth
        depth += 1

    def end(_name: str) -> None:
        nonlocal depth, last
        depth -= 1
        if depth == 1:
            # The end of a top-level element: after its end tag (or its "/>").
            idx = p.CurrentByteIndex - len(prefix)
            close = body.find(b">", idx)
            last = close + 1 if close >= 0 else len(body)

    p.StartElementHandler = start
    p.EndElementHandler = end
    with contextlib.suppress(xml.parsers.expat.ExpatError):
        p.Parse(prefix + body, False)
    return body[:last] + (b"\n" if last and not body[:last].endswith(b"\n") else b"")


@dataclass
class Stage:
    """One SUMO run of a road run that saves checkpoints and goes on from them (``sim.run_sumo``).

    ``keep`` are the step hooks whose state a checkpoint saves and puts back in place (the hooks the run calls
    keep working on the same objects). A hook can also have ``checkpoint_save(folder)``,
    ``checkpoint_load(folder)`` for files of its own, and ``after_load(libsumo)`` to put back in SUMO what a
    saved state does not carry.
    """

    store: Store
    name: str
    shared: Shared
    keep: dict[str, Any]
    #: SUMO's output files of the run: the files given on its command line and those its measures write.
    outputs: list[str]
    #: Checkpoints are at ``anchor`` plus whole multiples of ``store.every_s`` (the interval measures close
    #: there too).
    anchor: float
    #: The run's folder, where the outputs are.
    workdir: str
    #: Each output's part written before the run was resumed (a copy in ``workdir``), once loaded.
    before: dict[str, str] = field(default_factory=dict)
    #: Set when a checkpoint could not be saved because SUMO cannot flush its outputs: no more are tried.
    off: bool = False

    def next_after(self, t: float) -> float:
        """The first checkpoint time after ``t``."""
        n = math.floor((t - self.anchor) / self.store.every_s + 1e-9) + 1
        return self.anchor + n * self.store.every_s

    def load(self) -> Saved | None:
        """The stage's checkpoint, with the hooks put back where they were; None when it has none."""
        saved = self.store.load(self.name, self.shared)
        if saved is None:
            return None
        folder = self.store.stage_dir(self.name)
        try:
            for k, obj in self.keep.items():
                restore(obj, saved.payload["hooks"][k])
                if hasattr(obj, "checkpoint_load"):
                    obj.checkpoint_load(folder)
        except Exception as e:  # noqa: BLE001 (the hooks are made again; the stage starts over)
            log.warning("road checkpoint not loaded", stage=self.name, error=str(e) or type(e).__name__)
            raise CheckpointUnusable(str(e)) from e
        # The parts written before the checkpoint, copied out of its folder (later checkpoints replace it).
        try:
            for rel, part in saved.outputs.items():
                path = os.path.join(self.workdir, rel)
                self.before[path] = path + ".before"
                shutil.copyfile(part, self.before[path])
        except OSError as e:
            raise CheckpointUnusable(f"the outputs before the checkpoint could not be read: {e}") from e
        self.store.resumed = True
        log.info("road checkpoint loaded", stage=self.name, t=saved.t)
        return saved

    def save(self, libsumo: Any, t: float, loop: Mapping[str, Any]) -> None:
        """Save the stage's checkpoint at ``t``: SUMO, the outputs so far, the loop's state and the hooks'."""
        if self.off:
            return
        payload = {
            "loop": dict(loop),
            "hooks": {k: state_of(obj) for k, obj in self.keep.items()},
        }

        def extra(folder: str) -> None:
            for obj in self.keep.values():
                if hasattr(obj, "checkpoint_save"):
                    obj.checkpoint_save(folder)

        try:
            self.store.save(
                self.name, t, libsumo, self.outputs, payload, self.shared, extra, self.workdir, self.before
            )
        except Exception as e:  # noqa: BLE001 (a checkpoint is an aid: the run goes on without it)
            log.warning("road checkpoint not saved", stage=self.name, t=t, error=str(e) or type(e).__name__)
            if isinstance(e, CheckpointUnusable):
                self.off = True

    def after_load(self, libsumo: Any, saved: Saved) -> None:
        """Put back in SUMO what its saved state does not carry.

        The lights' programs set by the run, and whatever the hooks put back (``after_load``).
        """
        for tl, (state, left) in saved.tls.items():
            libsumo.trafficlight.setRedYellowGreenState(tl, state)
            if left > 0:
                libsumo.trafficlight.setPhaseDuration(tl, left)
        for obj in self.keep.values():
            if hasattr(obj, "after_load"):
                obj.after_load(libsumo)

    def join(self, saved: Saved) -> None:
        """Join each output: what was written before the checkpoint, then what the resumed run wrote."""
        for path, before in self.before.items():
            join_output(before, path)


class CheckpointUnusable(Exception):  # noqa: N818 (it names what happened)
    """A checkpoint that could not be put back: the stage runs again from its start."""
