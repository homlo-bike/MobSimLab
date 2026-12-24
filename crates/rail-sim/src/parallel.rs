//! Runs of the kernel side by side, on every core of the machine.
//!
//! A capacity check is a clean run and its stability runs, which differ only by
//! their seed; a calendar or a sweep is many such checks. [`map_until`] runs a
//! set of them on several threads and gives the results in their own order, so
//! a result never depends on how many cores ran it (each run keeps its seed).
//!
//! However many sets run at once (the worker may run several checks side by
//! side), at most [`threads`] runs of the kernel go at the same time: each one
//! holds a permit of one process-wide pool while it runs. On WebAssembly, which
//! has no threads, the runs go one after another.

use std::sync::{Condvar, Mutex};

/// Purpose: how many runs of the kernel may go at the same time in this
/// process: every core the process may use (`std::thread::available_parallelism`
/// counts a container's CPU limit), or `MOBSIMLAB_SIM_THREADS` when it is set
/// to a number of at least 1. Output: at least 1.
pub fn threads() -> usize {
    std::env::var("MOBSIMLAB_SIM_THREADS")
        .ok()
        .and_then(|v| v.trim().parse::<usize>().ok())
        .filter(|n| *n >= 1)
        .unwrap_or_else(|| {
            std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(1)
        })
}

/// The process-wide pool of permits, one per run of the kernel going at once.
struct Permits {
    free: Mutex<Option<usize>>,
    freed: Condvar,
}

static PERMITS: Permits = Permits {
    free: Mutex::new(None),
    freed: Condvar::new(),
};

/// A permit to run the kernel; given back when dropped.
struct Permit;

impl Permit {
    /// Purpose: wait for a free permit and take it.
    fn take() -> Permit {
        let mut free = PERMITS.free.lock().unwrap_or_else(|p| p.into_inner());
        loop {
            let n = free.get_or_insert_with(threads);
            if *n > 0 {
                *n -= 1;
                return Permit;
            }
            free = PERMITS.freed.wait(free).unwrap_or_else(|p| p.into_inner());
        }
    }
}

impl Drop for Permit {
    fn drop(&mut self) {
        let mut free = PERMITS.free.lock().unwrap_or_else(|p| p.into_inner());
        *free.get_or_insert(0) += 1;
        PERMITS.freed.notify_one();
    }
}

/// Purpose: `f(0)`, `f(1)` … `f(n - 1)`, side by side on up to `max_threads`
/// threads (0: [`threads`]), in that order.
/// Inputs: how many runs, the thread cap, the stop check and the run.
/// Output: the results in order, or None when `stop` said yes; runs started
/// before that finish, and no new one starts.
/// Side effects: `stop` is asked only on the calling thread: before the first
/// run, and then while the runs go (about every quarter of a second, and as
/// each run ends). With one thread it is asked before each run, as a loop would.
/// `f` must not call `map_until` itself: a run holds its permit while it goes.
pub fn map_until<T: Send>(
    n: usize,
    max_threads: usize,
    stop: &dyn Fn() -> bool,
    f: impl Fn(usize) -> T + Sync,
) -> Option<Vec<T>> {
    let cap = if max_threads == 0 {
        threads()
    } else {
        max_threads
    };
    let workers = if cfg!(target_arch = "wasm32") {
        1
    } else {
        cap.min(n)
    };
    if workers <= 1 {
        let mut out = Vec::with_capacity(n);
        for k in 0..n {
            if stop() {
                return None;
            }
            out.push(f(k));
        }
        return Some(out);
    }
    side_by_side(n, workers, stop, &f)
}

/// Purpose: [`map_until`] on `workers` threads (more than one).
fn side_by_side<T: Send>(
    n: usize,
    workers: usize,
    stop: &dyn Fn() -> bool,
    f: &(impl Fn(usize) -> T + Sync),
) -> Option<Vec<T>> {
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::mpsc;
    use std::time::Duration;

    if stop() {
        return None;
    }
    let next = AtomicUsize::new(0);
    let cancelled = AtomicBool::new(false);
    let results: Mutex<Vec<Option<T>>> = Mutex::new((0..n).map(|_| None).collect());
    let (done, ended) = mpsc::channel::<()>();
    std::thread::scope(|s| {
        for _ in 0..workers {
            let done = done.clone();
            let (next, cancelled, results) = (&next, &cancelled, &results);
            s.spawn(move || loop {
                let k = next.fetch_add(1, Ordering::SeqCst);
                if k >= n || cancelled.load(Ordering::SeqCst) {
                    break;
                }
                let permit = Permit::take();
                if cancelled.load(Ordering::SeqCst) {
                    break;
                }
                let r = f(k);
                drop(permit);
                results.lock().unwrap_or_else(|p| p.into_inner())[k] = Some(r);
                let _ = done.send(());
            });
        }
        drop(done);
        // Ask `stop` while the runs go; the channel closes once every worker has ended.
        loop {
            match ended.recv_timeout(Duration::from_millis(250)) {
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Ok(()) | Err(mpsc::RecvTimeoutError::Timeout) => {
                    if !cancelled.load(Ordering::SeqCst) && stop() {
                        cancelled.store(true, Ordering::SeqCst);
                    }
                }
            }
        }
    });
    if cancelled.into_inner() {
        return None;
    }
    let results = results.into_inner().unwrap_or_else(|p| p.into_inner());
    Some(
        results
            .into_iter()
            .map(|r| r.expect("every run ended"))
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn gives_the_results_in_order_whatever_the_threads() {
        let one = map_until(20, 1, &|| false, |k| k * k).unwrap();
        let four = map_until(20, 4, &|| false, |k| k * k).unwrap();
        assert_eq!(one, (0..20).map(|k| k * k).collect::<Vec<_>>());
        assert_eq!(one, four);
    }

    #[test]
    fn runs_side_by_side() {
        let going = AtomicUsize::new(0);
        let most = AtomicUsize::new(0);
        map_until(8, 4, &|| false, |_| {
            let now = going.fetch_add(1, Ordering::SeqCst) + 1;
            most.fetch_max(now, Ordering::SeqCst);
            std::thread::sleep(std::time::Duration::from_millis(50));
            going.fetch_sub(1, Ordering::SeqCst);
        })
        .unwrap();
        // The process-wide pool may hold fewer permits on a small machine.
        assert!(most.load(Ordering::SeqCst) >= 2.min(threads()));
        assert!(most.load(Ordering::SeqCst) <= 4);
    }

    #[test]
    fn a_stop_ends_it_and_starts_no_new_run() {
        let started = AtomicUsize::new(0);
        let asked = AtomicUsize::new(0);
        let stop = || asked.fetch_add(1, Ordering::SeqCst) >= 1;
        let r = map_until(100, 2, &stop, |_| {
            started.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(std::time::Duration::from_millis(100));
        });
        assert!(r.is_none());
        assert!(started.load(Ordering::SeqCst) < 100);
        // One thread: asked before each run, as a loop would.
        let asked = AtomicUsize::new(0);
        let stop = || asked.fetch_add(1, Ordering::SeqCst) >= 3;
        assert!(map_until(10, 1, &stop, |k| k).is_none());
        assert_eq!(asked.load(Ordering::SeqCst), 4);
    }
}
