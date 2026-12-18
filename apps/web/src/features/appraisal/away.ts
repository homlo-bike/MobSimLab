/**
 * The appraisal run away from the page: its Monte Carlo draws take a second or more for a network of many lines,
 * and worked out on the page they froze it on every change of a setting. It runs in the server's engines
 * (server/engines.worker.ts, call `appraisal.appraise`), or in a worker of the page in the static viewer; where
 * there are no workers (the tests) it runs on the page as before.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { canRunAway } from "../../shell/awayCalls";
import { serverCall } from "../../shell/serverEngines";
import { type Appraisal, type AppraisalInput, appraise } from "./model";
import { fromWire, toWire } from "./wire";

/**
 * Purpose: the appraisal of `input`, worked out away from the page. While a new one is under way the last one
 * stays shown, and `busy` says so; changes made meanwhile are worked out once it is done, the latest only.
 * Inputs: the input (null: nothing to appraise) and the number of draws. Output: the appraisal (null before the
 * first) and whether one is under way. Without workers (the tests) it is worked out on the page at once.
 */
export function useAppraisal(
  input: AppraisalInput | null,
  draws: number | undefined,
): { result: Appraisal | null; busy: boolean; failed: string | null } {
  const away = canRunAway();
  const here = useMemo(() => (!away && input ? appraise(input, draws) : null), [away, input, draws]);
  const [result, setResult] = useState<Appraisal | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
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
      setResult(null);
      return;
    }
    latest.current = { input, draws };
    const send = () => {
      const ask = latest.current;
      if (!ask || out.current) return;
      out.current = true;
      setBusy(true);
      serverCall("appraisal.appraise", toWire(ask))
        .then(
          (text) => {
            if (!live.current || latest.current !== ask) return;
            setResult(fromWire<Appraisal>(text));
            setFailed(null);
          },
          (e: unknown) => {
            if (live.current && latest.current === ask) setFailed(e instanceof Error ? e.message : String(e));
          },
        )
        .finally(() => {
          out.current = false;
          if (!live.current) return;
          // Something changed while it worked: work out the latest.
          if (latest.current && latest.current !== ask) send();
          else setBusy(false);
        });
    };
    send();
  }, [away, input, draws]);
  return away ? { result, busy, failed } : { result: here, busy: false, failed: null };
}
