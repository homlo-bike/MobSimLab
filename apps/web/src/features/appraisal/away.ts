/**
 * The appraisal run away from the page: its Monte Carlo draws take a second or more for a network of many lines,
 * and worked out on the page they froze it on every change of a setting. It runs in the server's engines
 * (its own engine, appraisal.worker.ts), or in a worker of the page in the static viewer; where
 * there are no workers (the tests) it runs on the page as before.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { type AwayCalls, awayCalls, canRunAway } from "../../shell/awayCalls";
import { startEngine } from "../../shell/serverWorker";
import { type Appraisal, type AppraisalInput, appraise } from "./model";
import { fromWire, toWire } from "./wire";

/** What stopped means, for a call that was waiting. */
const STOPPED = "the appraisal on the server stopped";

let calls: AwayCalls | null = null;
/** How long the engine is kept open after an answer, for the next change of a setting, ms. */
export const IDLE_END_MS = 20_000;
let idle: ReturnType<typeof setTimeout> | null = null;
/** Calls under way: the engine is not ended while one is. */
let under = 0;

/**
 * Purpose: one appraisal in its engine, kept open for `IDLE_END_MS` after an answer. When the engine stopped (the
 * connection was lost) or was ended, the next call starts another.
 */
export function appraiseAway(input: AppraisalInput, draws: number | undefined): Promise<Appraisal> {
  if (!calls) {
    const worker = startEngine(
      "appraisal",
      () => new Worker(new URL("./appraisal.worker.ts", import.meta.url), { type: "module" }),
    );
    const c = awayCalls(worker, STOPPED, "appraisal");
    const failed = worker.onerror;
    worker.onerror = (e) => {
      if (calls === c) calls = null;
      failed?.(e);
    };
    calls = c;
  }
  if (idle) clearTimeout(idle);
  idle = null;
  const c = calls;
  under++;
  // Ended once idle: a page may keep only a few engines open on the server, and the others need the places.
  const later = () => {
    if (--under > 0) return;
    idle = setTimeout(() => {
      if (calls !== c) return;
      calls = null;
      c.end();
    }, IDLE_END_MS);
  };
  return c.call<string>("appraise", toWire({ input, draws })).then(
    (text) => {
      later();
      return fromWire<Appraisal>(text);
    },
    (e: unknown) => {
      later();
      throw e;
    },
  );
}

/** An appraisal and the input it was worked out for. */
export interface AppraisalState {
  result: Appraisal | null;
  /** The input `result` was worked out for: what goes with it until the next one comes. */
  input: AppraisalInput | null;
  /** A newer one is under way. */
  busy: boolean;
  /** Why the latest could not be worked out, or null. */
  failed: unknown;
}

/**
 * Purpose: the appraisal of `input`, worked out away from the page. While a new one is under way the last one
 * stays shown with the input it was made for, and `busy` says so; changes made meanwhile are worked out once it
 * is done, the latest only. A call that fails (the engine stopped) is tried once more in a new engine.
 * Inputs: the input (null: nothing to appraise) and the number of draws. Without workers (the tests) it is
 * worked out on the page at once.
 */
export function useAppraisal(input: AppraisalInput | null, draws: number | undefined): AppraisalState {
  const away = canRunAway();
  const here = useMemo(() => (!away && input ? appraise(input, draws) : null), [away, input, draws]);
  const [done, setDone] = useState<{ result: Appraisal; input: AppraisalInput } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  // The latest ask, and whether a call is out: one call at a time, so a run of edits is not queued up.
  const latest = useRef<{ input: AppraisalInput; draws: number | undefined } | null>(null);
  const out = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (!away) return;
    if (!input) {
      latest.current = null;
      setDone(null);
      return;
    }
    latest.current = { input, draws };
    const send = (tries: number) => {
      const ask = latest.current;
      if (!ask || out.current) return;
      out.current = true;
      setBusy(true);
      let retry = false;
      appraiseAway(ask.input, ask.draws)
        .then(
          (result) => {
            if (!live.current || latest.current !== ask) return;
            setDone({ result, input: ask.input });
            setFailed(null);
          },
          (e: unknown) => {
            if (!live.current || latest.current !== ask) return;
            if (tries > 0) retry = true;
            else setFailed(e);
          },
        )
        .finally(() => {
          out.current = false;
          if (!live.current) return;
          // Failed once, or something changed while it worked: work out the latest.
          if (retry) send(tries - 1);
          else if (latest.current && latest.current !== ask) send(1);
          else setBusy(false);
        });
    };
    send(1);
  }, [away, input, draws]);
  return away
    ? { result: done?.result ?? null, input: done?.input ?? null, busy, failed }
    : { result: here, input: here ? input : null, busy: false, failed: null };
}
