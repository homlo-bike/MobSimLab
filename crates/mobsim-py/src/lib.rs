//! Python bindings for the MobSimLab kernels, used by the sim-worker.
//!
//! Structured values cross the boundary as JSON strings, so the Python side
//! can validate them with the same JSON Schemas as the rest of the platform
//! (contracts/). The per-step calls (`step`, `set_external_speed`, ...) take
//! plain numbers and do not allocate.
#![warn(missing_docs)]

use pyo3::exceptions::{PyRuntimeError, PyValueError};
use pyo3::prelude::*;
use rail_model::Model;
use rail_plan::LineSpec;
use rail_sim::capacity::{
    capacity_run_until, lines_in_period, replay, sweep_headways, sweep_point_until, CapacityParams,
};
use rail_sim::capacity_input::{
    compile_network, example_lines_json, line_summaries, note_texts, parse_lines,
};
use rail_sim::network::cosim::stretches_from_topology;
use rail_sim::network::{NetParams, NetworkSim};
use rail_sim::{RailSim, SimConfig, TdsSpec, TrainSpec};

fn json_err(e: serde_json::Error) -> PyErr {
    PyValueError::new_err(e.to_string())
}

/// Rail operations kernel (see the `rail-sim` crate).
#[pyclass(name = "RailSim", unsendable)]
struct PyRailSim {
    inner: RailSim,
}

#[pymethods]
impl PyRailSim {
    /// Purpose: create a kernel.
    /// Inputs: `sections_json` (list of TdsSpec), optional `config_json` (SimConfig).
    /// Output: the kernel. Raises ValueError on invalid input.
    #[new]
    #[pyo3(signature = (sections_json, config_json=None))]
    fn new(sections_json: &str, config_json: Option<&str>) -> PyResult<Self> {
        let sections: Vec<TdsSpec> = serde_json::from_str(sections_json).map_err(json_err)?;
        let cfg: SimConfig = match config_json {
            Some(s) => serde_json::from_str(s).map_err(json_err)?,
            None => SimConfig::default(),
        };
        Ok(Self {
            inner: RailSim::new(sections, cfg).map_err(PyValueError::new_err)?,
        })
    }

    /// Purpose: place a train (TrainSpec JSON). Output: train ID.
    /// Raises ValueError if the spec is invalid or its sections are taken.
    fn add_train(&mut self, spec_json: &str) -> PyResult<u32> {
        let spec: TrainSpec = serde_json::from_str(spec_json).map_err(json_err)?;
        self.inner.add_train(spec).map_err(PyValueError::new_err)
    }

    /// Purpose: advance by `dt` seconds.
    fn step(&mut self, dt: f64) {
        self.inner.step(dt);
    }

    /// Purpose: current simulation time in seconds.
    fn time(&self) -> f64 {
        self.inner.time()
    }

    /// Purpose: snapshot of one train as JSON (TrainState).
    fn train_state(&self, id: u32) -> PyResult<String> {
        serde_json::to_string(&self.inner.train_state(id)).map_err(json_err)
    }

    /// Purpose: open or close the exit portal of a non-cyclic train path.
    fn set_exit_open(&mut self, id: u32, open: bool) {
        self.inner.set_exit_open(id, open);
    }

    /// Purpose: set the speed of an exiting train from the road engine.
    fn set_external_speed(&mut self, id: u32, v: f64) {
        self.inner.set_external_speed(id, v);
    }

    /// Purpose: block or unblock a section.
    fn set_blocked(&mut self, tds: u32, blocked: bool) {
        self.inner.set_blocked(tds, blocked);
    }

    /// Purpose: train holding a reservation on `tds`, or None.
    fn reserved_by(&self, tds: u32) -> Option<u32> {
        self.inner.reserved_by(tds)
    }

    /// Purpose: verify safety invariants. Raises RuntimeError on violation.
    fn check_invariants(&self) -> PyResult<()> {
        self.inner
            .check_invariants()
            .map_err(PyRuntimeError::new_err)
    }

    /// Purpose: take recorded events as a JSON list.
    fn drain_events(&mut self) -> PyResult<String> {
        serde_json::to_string(&self.inner.drain_events()).map_err(json_err)
    }

    /// Purpose: aggregate counters as JSON (SimStats).
    fn stats(&self) -> PyResult<String> {
        serde_json::to_string(self.inner.stats()).map_err(json_err)
    }
}

/// Purpose: all checks of a road depot (`crates/depot-layout`), for the road simulation: the depot's
/// driving network and a slot for every vehicle of the lines that use it.
/// Inputs: the depot (contracts/depot.schema.json) with its vehicles, fleet and project values, as JSON.
/// Output: the report as JSON. Raises ValueError on invalid input.
#[pyfunction]
fn depot_report(depot_json: &str) -> PyResult<String> {
    let input: depot_layout::DepotInput = serde_json::from_str(depot_json).map_err(json_err)?;
    serde_json::to_string(&depot_layout::analyse(&input)).map_err(json_err)
}

/// Rail capacity run (`rail_sim::capacity`): the same calls as the simulator tab's
/// WebAssembly module, so a run on the server gives the same result as one in the browser.
/// It never changes after it is built, so several threads may run it at once (the worker runs
/// independent checks side by side, `worker/src/mobsim_worker/jobs/parallel.py`).
#[pyclass(name = "CapacityRunner", frozen)]
struct PyCapacityRunner {
    model: Model,
    lines: Vec<LineSpec>,
    notes: Vec<engine_msg::Msg>,
}

/// Purpose: ask a run's `should_stop` (a callable without arguments, or None) from inside the
/// kernel. It takes the GIL again only while it is asked; what it raises is kept in `failed` and
/// stops the run. Output: whether to stop.
fn asked(should_stop: &Option<Py<PyAny>>, failed: &std::sync::Mutex<Option<PyErr>>) -> bool {
    match should_stop {
        None => false,
        Some(f) => Python::attach(|py| match f.call0(py).and_then(|v| v.is_truthy(py)) {
            Ok(b) => b,
            Err(e) => {
                *failed.lock().unwrap_or_else(|p| p.into_inner()) = Some(e);
                true
            }
        }),
    }
}

fn params(params_json: &str) -> PyResult<CapacityParams> {
    serde_json::from_str(params_json).map_err(json_err)
}

#[pymethods]
impl PyCapacityRunner {
    /// Purpose: compile the network (`"example:metro"` or a topology export, JSON text) and read
    /// the lines (JSON text). Raises ValueError naming the problem.
    #[new]
    fn new(py: Python<'_>, network: &str, lines_json: &str) -> PyResult<Self> {
        // Without the GIL, so the worker's heartbeat thread beats while a large network compiles.
        py.detach(|| {
            let (model, notes) =
                compile_network(network).map_err(|e| PyValueError::new_err(e.english()))?;
            let lines =
                parse_lines(lines_json, &model).map_err(|e| PyValueError::new_err(e.english()))?;
            Ok(Self {
                model,
                lines,
                notes,
            })
        })
    }

    /// Purpose: the lines with their service bands, as JSON.
    fn lines(&self) -> PyResult<String> {
        serde_json::to_string(&line_summaries(&self.lines)).map_err(json_err)
    }

    /// Purpose: notes from importing the topology, as JSON (a list of `{text, msg}`).
    fn notes(&self) -> PyResult<String> {
        serde_json::to_string(&note_texts(&self.notes)).map_err(json_err)
    }

    /// Purpose: the capacity run of the period (JSON `CapacityParams`; missing fields take their
    /// defaults). Output: JSON `CapacityRun`, or None when `should_stop` (a callable without
    /// arguments, asked between the runs of the kernel) said yes. Raises ValueError on invalid
    /// settings, and what `should_stop` raises.
    #[pyo3(signature = (params_json, should_stop=None))]
    fn run(
        &self,
        py: Python<'_>,
        params_json: &str,
        should_stop: Option<Py<PyAny>>,
    ) -> PyResult<Option<String>> {
        let failed: std::sync::Mutex<Option<PyErr>> = std::sync::Mutex::new(None);
        let stop = || asked(&should_stop, &failed);
        let p = params(params_json)?;
        // The kernel runs without the GIL, so the worker's heartbeat thread beats however long it takes.
        let r = py
            .detach(|| capacity_run_until(&self.model, &self.lines, &p, &stop))
            .map_err(|e| PyValueError::new_err(e.english()))?;
        if let Some(e) = failed.into_inner().unwrap_or_else(|p| p.into_inner()) {
            return Err(e);
        }
        r.map(|r| serde_json::to_string(&r).map_err(json_err))
            .transpose()
    }

    /// Purpose: the headways the frequency sweep tries for line `line`. Output: JSON list of s.
    fn sweep_headways(&self, params_json: &str, line: usize, works: bool) -> PyResult<String> {
        let l = self
            .lines
            .get(line)
            .ok_or_else(|| PyValueError::new_err("no such line"))?;
        serde_json::to_string(&sweep_headways(l, &params(params_json)?, works)).map_err(json_err)
    }

    /// Purpose: one point of the frequency sweep. Output: JSON `Point`, or None when
    /// `should_stop` (asked between the runs of the kernel, as in `run`) said yes.
    /// Runs without the GIL, so the worker's heartbeat thread beats while it runs.
    #[pyo3(signature = (params_json, line, headway_s, should_stop=None))]
    fn sweep_point(
        &self,
        py: Python<'_>,
        params_json: &str,
        line: usize,
        headway_s: f64,
        should_stop: Option<Py<PyAny>>,
    ) -> PyResult<Option<String>> {
        let failed: std::sync::Mutex<Option<PyErr>> = std::sync::Mutex::new(None);
        let stop = || asked(&should_stop, &failed);
        let p = params(params_json)?;
        let pt = py
            .detach(|| sweep_point_until(&self.model, &self.lines, &p, line, headway_s, &stop))
            .map_err(|e| PyValueError::new_err(e.english()))?;
        if let Some(e) = failed.into_inner().unwrap_or_else(|p| p.into_inner()) {
            return Err(e);
        }
        pt.map(|pt| serde_json::to_string(&pt).map_err(json_err))
            .transpose()
    }

    /// Purpose: where every train is, frame by frame, over the period as planned and run without
    /// random delays (JSON `CapacityParams`; `frame_s` s between frames). Output: JSON `Replay`.
    /// Raises ValueError when the lines cannot be planned or the period is empty.
    fn replay(&self, py: Python<'_>, params_json: &str, frame_s: f64) -> PyResult<String> {
        let p = params(params_json)?;
        let r = py
            .detach(|| replay(&self.model, &self.lines, &p, frame_s))
            .map_err(|e| PyValueError::new_err(e.english()))?;
        serde_json::to_string(&r).map_err(json_err)
    }

    /// Purpose: the lines file of the example metro (line M1), as JSON.
    #[staticmethod]
    fn example_lines() -> String {
        example_lines_json()
    }
}

/// MobSimLab simulation kernels.
/// The network kernel stepped with the road simulation (ADR-0007): trams on street stretches are
/// driven by SUMO, everything else by the kernel (`rail_sim::network::cosim`).
#[pyclass(name = "StreetCoSim", unsendable)]
struct PyStreetCoSim {
    // Declared before `model`, so it is dropped first: it borrows the model.
    sim: NetworkSim<'static>,
    // Boxed, never moved or changed while `sim` lives.
    _model: Box<Model>,
    notes: Vec<engine_msg::Msg>,
    /// The planned lines' names, by line index.
    line_names: Vec<String>,
}

fn kernel_err(e: engine_msg::Msg) -> PyErr {
    PyRuntimeError::new_err(e.english())
}

#[pymethods]
impl PyStreetCoSim {
    /// Purpose: compile the network (a topology export, JSON text, or `"example:metro"`), plan the
    /// day of the lines (JSON text) with the run's settings (JSON `CapacityParams`; missing fields
    /// take their defaults) and set the kernel at the start of the day, with the export's street
    /// stretches. With `period` (`from_s`, `to_s`), only the service of that period and its
    /// warm-up and recovery is planned, as a capacity period is (a street peak's trams started
    /// afresh when the railway locked up earlier in the day). Raises ValueError naming the
    /// problem, also when no line runs in the period.
    #[new]
    #[pyo3(signature = (network, lines_json, params_json, period=None))]
    fn new(
        py: Python<'_>,
        network: &str,
        lines_json: &str,
        params_json: &str,
        period: Option<(f64, f64)>,
    ) -> PyResult<Self> {
        let p = params(params_json)?;
        py.detach(|| {
            let (model, notes) =
                compile_network(network).map_err(|e| PyValueError::new_err(e.english()))?;
            let model = Box::new(model);
            // SAFETY: the model is boxed, so its address does not change when `Self` moves; it is
            // never changed, and `sim`, which borrows it, is dropped before it (field order).
            let m: &'static Model = unsafe { &*(model.as_ref() as *const Model) };
            let mut lines =
                parse_lines(lines_json, m).map_err(|e| PyValueError::new_err(e.english()))?;
            if let Some((from_s, to_s)) = period {
                let pc = CapacityParams {
                    from_s,
                    to_s,
                    ..p.clone()
                };
                lines = lines_in_period(&lines, &pc);
                if lines.is_empty() {
                    return Err(PyValueError::new_err(
                        engine_msg::msg!("rail.sim.no_service").english(),
                    ));
                }
            }
            let pp = p.signalling.plan(rail_plan::PlanParams {
                min_buffer_s: p.min_buffer_s,
                ..rail_plan::PlanParams::default()
            });
            let line_names = lines.iter().map(|l| l.name.clone()).collect();
            let pl =
                rail_plan::plan(m, &lines, &pp).map_err(|e| PyValueError::new_err(e.english()))?;
            let np = p.signalling.net(NetParams {
                check_invariants: true,
                ..NetParams::default()
            });
            let mut sim =
                NetworkSim::new(m, &pl, np).map_err(|e| PyValueError::new_err(e.english()))?;
            if network.trim_start().starts_with('{') {
                let stretches = stretches_from_topology(network, m)
                    .map_err(|e| PyValueError::new_err(e.english()))?;
                sim.set_street(stretches);
            }
            Ok(Self {
                sim,
                _model: model,
                notes,
                line_names,
            })
        })
    }

    /// Purpose: notes from importing the topology, as JSON (a list of `{text, msg}`).
    fn notes(&self) -> PyResult<String> {
        serde_json::to_string(&note_texts(&self.notes)).map_err(json_err)
    }

    /// Purpose: the street stretches, as JSON (index = stretch number in the other calls).
    fn stretches(&self) -> PyResult<String> {
        serde_json::to_string(self.sim.stretches()).map_err(json_err)
    }

    /// Purpose: the ways the planned runs take along the street, as JSON: `[stretch, end]` pairs
    /// (end 0: a run enters the stretch by its start; 1: by its end).
    fn planned_entries(&self) -> PyResult<String> {
        serde_json::to_string(&self.sim.planned_street_entries()).map_err(json_err)
    }

    /// Purpose: current time, s.
    fn time(&self) -> f64 {
        self.sim.time()
    }

    /// Purpose: run the kernel alone until `t` (before the road simulation starts).
    /// Raises RuntimeError on a safety invariant violation or a deadlock.
    fn run_until(&mut self, py: Python<'_>, t: f64) -> PyResult<()> {
        let sim = &mut self.sim;
        py.detach(|| sim.run_until(t)).map_err(kernel_err)
    }

    /// Purpose: advance by one kernel step. Raises RuntimeError as `run_until`.
    fn step(&mut self) -> PyResult<()> {
        self.sim.step().map_err(kernel_err)
    }

    /// Purpose: say whether the street has room for a tram entering a stretch at one end.
    fn set_entry_open(&mut self, stretch: usize, end: u8, open: bool) {
        self.sim.set_entry_open(stretch, end, open);
    }

    /// Purpose: report SUMO's step of a tram it drives. Output: false if the tram is not out.
    fn drive_on_street(&mut self, train: usize, ds: f64, v: f64, at_stop: bool) -> bool {
        self.sim.drive_on_street(train, ds, v, at_stop)
    }

    /// Purpose: the trams on or near a stretch, as JSON (`StreetTrain`).
    fn street_trains(&mut self) -> PyResult<String> {
        serde_json::to_string(&self.sim.street_trains()).map_err(json_err)
    }

    /// Purpose: the trams handed out and taken back since the last call, as JSON (`StreetEvent`).
    fn street_events(&mut self) -> PyResult<String> {
        serde_json::to_string(&self.sim.street_events()).map_err(json_err)
    }

    /// Purpose: the planned lines' names, as JSON (a list; `line` in `street_trains` indexes it).
    fn line_names(&self) -> PyResult<String> {
        serde_json::to_string(&self.line_names).map_err(json_err)
    }

    /// Purpose: each level crossing's state now, as JSON (`CrossingView`: `id`, and `state`
    /// `open`, `closing` or `closed`).
    fn crossing_states(&self) -> PyResult<String> {
        serde_json::to_string(&self.sim.crossing_states()).map_err(json_err)
    }

    /// Purpose: the level crossings on the given street stretches (indices), as JSON (a list of ids).
    fn street_crossings(&self, stretches: Vec<usize>) -> PyResult<String> {
        serde_json::to_string(&self.sim.street_crossings(&stretches)).map_err(json_err)
    }
}

#[pymodule]
fn mobsim_kernels(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_class::<PyRailSim>()?;
    m.add_function(wrap_pyfunction!(depot_report, m)?)?;
    m.add_class::<PyCapacityRunner>()?;
    m.add_class::<PyStreetCoSim>()?;
    Ok(())
}
