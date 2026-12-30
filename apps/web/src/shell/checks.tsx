import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { focusCommentObject } from "../features/comments/focus";
import { type CheckSetting, ruledSeverity } from "../workspace/checkRules";

/** How serious a check is. */
export type CheckSeverity = "error" | "warning" | "info" | "ok";

/** A change that mends a check, as a button under it in the Checks list, such as "Set radius 300 m". */
export interface CheckFix {
  label: string;
  run: () => void;
}

/** One live check of a drawing tool, such as "the platform is shorter than the train". */
export interface CheckItem {
  severity: CheckSeverity;
  text: string;
  /** A second line, such as the design value it comes from. */
  detail?: string;
  /** Shows the place or element the check is about (only while its tool is open). */
  onShow?: () => void;
  /**
   * The design rule the finding comes from (checkRules.ts), so the project can turn it off or choose how it shows,
   * and the list names the guideline. Absent: not a design rule (the drawing cannot be built or run like this).
   */
  rule?: string;
  /** The planner accepted the finding with a reason: it stays information whatever the rule's setting. */
  accepted?: boolean;
  /** Counted in a grouped finding (many tight curves of one track are one error): information whatever the rule's setting. */
  grouped?: boolean;
  /** What to do about it, when the finding itself does not say (one or two sentences). */
  advice?: string;
  /** Changes that mend it (only while its tool is open). */
  fixes?: CheckFix[];
  /**
   * Accept every finding of its rule with one reason, in the whole drawing or in the map's view (only while its
   * tool is open): how many there are now, and the change, which says how many it accepted.
   */
  acceptAll?: { count: number; run: (reason: string, inView: boolean) => number };
  /**
   * A finding of building the drawing itself (the railway's design checks), which a run that builds the drawing
   * finds again: its errors are what `useReportChecks` replaces.
   */
  drawing?: boolean;
  /**
   * Id of the railway service line the check is about (its trips could not all run): choosing the check opens the
   * line in the railway tool, also when that tool is closed or the check comes from another tool (the system test).
   */
  serviceLine?: string;
  /** Planned trips that could not run because of it: the Checks list shows the costliest first, under "Fix next". */
  tripsLost?: number;
}

/** The checks of one tool (street lines, railway, depots, a plugin tool), as the notifications list shows them. */
export interface CheckGroup {
  source: string;
  label: string;
  items: CheckItem[];
  /** The tool is open now: its checks are current and can show their place. */
  live: boolean;
  /** Which of the tool's drawings the checks are about (a street line's id), to open it again. */
  context?: string;
}

interface Store {
  publish: (source: string, label: string, items: CheckItem[], context?: string) => void;
  /**
   * The errors of a closed tool's drawing, found by something else that built it (a run): they replace the errors
   * the tool had when it closed (none: the drawing has none now), until the tool reports its own.
   */
  report: (source: string, label: string, errors: CheckItem[]) => void;
  retire: (source: string) => void;
  groups: CheckGroup[];
  /** Opens a closed tool again and shows the check once its tool reports it; null when tools cannot be opened. */
  reopen: ((group: CheckGroup, item: CheckItem) => void) | null;
}

const ChecksContext = createContext<Store | null>(null);

/**
 * Purpose: collect the drawing tools' checks for the project's notifications button, so every mode's checks are in
 * one place. A tool that closes keeps its last checks (they cannot change while it is closed), without the links to
 * the map.
 */
export function ChecksProvider({
  children,
  onReopen,
  settings,
}: {
  children: ReactNode;
  /** The project's check settings by rule id (Project preferences → Design rules → Checks). */
  settings?: Readonly<Record<string, CheckSetting>>;
  /** Opens a tool (by its checks' source, and which of its drawings) so a check of it can be shown. */
  onReopen?: (source: string, context: string | undefined) => void;
}) {
  const [groups, setGroups] = useState<CheckGroup[]>([]);
  // A check chosen while its tool was closed: shown once the tool, opened again, reports it.
  const pending = useRef<{ source: string; context?: string; text: string; until: number } | null>(null);
  const publish = useCallback((source: string, label: string, items: CheckItem[], context?: string) => {
    setGroups((gs) => {
      const next = { source, label, items, live: true, ...(context !== undefined ? { context } : {}) };
      const i = gs.findIndex((g) => g.source === source);
      return i < 0 ? [...gs, next] : gs.map((g, k) => (k === i ? next : g));
    });
    const want = pending.current;
    if (want && Date.now() > want.until) pending.current = null;
    else if (want && want.source === source && want.context === context) {
      // The tool may report its checks in steps (an engine still loading): wait for this one.
      const item = items.find((x) => x.text === want.text);
      if (item) {
        pending.current = null;
        // After the tool has drawn itself, so the element it selects is there.
        if (item.onShow) setTimeout(() => item.onShow?.(), 0);
      }
    }
  }, []);
  const report = useCallback((source: string, label: string, errors: CheckItem[]) => {
    setGroups((gs) => {
      const i = gs.findIndex((g) => g.source === source);
      // The open tool's own checks are current.
      if (i >= 0 && gs[i]!.live) return gs;
      // The build's errors take the place of the errors the tool had when it closed; its warnings, information
      // and accepted findings stay as they were.
      // Other findings of the tool (its network check, an engine message) are not the build's: they stay.
      const items = [
        ...errors.map((x) => ({ ...x, onShow: undefined, fixes: undefined, drawing: true })),
        ...(i >= 0 ? gs[i]!.items.filter((x) => !(x.drawing && x.severity === "error")) : []),
      ];
      if (!items.length) return i < 0 ? gs : gs.filter((_, k) => k !== i);
      const next = { ...(i >= 0 ? gs[i]! : {}), source, label, items, live: false };
      return i < 0 ? [...gs, next] : gs.map((g, k) => (k === i ? next : g));
    });
  }, []);
  const retire = useCallback((source: string) => {
    setGroups((gs) =>
      gs.map((g) =>
        g.source === source
          ? { ...g, live: false, items: g.items.map((i) => ({ ...i, onShow: undefined, fixes: undefined })) }
          : g,
      ),
    );
  }, []);
  const opener = useRef(onReopen);
  opener.current = onReopen;
  const reopen = useCallback((g: CheckGroup, item: CheckItem) => {
    // A check about a service line opens the line in the railway tool, whichever tool reported it: the request
    // waits until the railway tool is open and has the line, as for a comment on the line.
    if (item.serviceLine !== undefined) {
      pending.current = null;
      focusCommentObject("service-line", item.serviceLine);
      opener.current?.("rail", undefined);
      return;
    }
    pending.current = {
      until: Date.now() + 30_000,
      source: g.source,
      ...(g.context !== undefined ? { context: g.context } : {}),
      text: item.text,
    };
    opener.current?.(g.source, g.context);
  }, []);
  // The project's settings: a rule turned off is left out, and its errors and warnings show as the project chose.
  const shown = useMemo(() => applyCheckSettings(groups, settings), [groups, settings]);
  const store = useMemo(
    () => ({ publish, report, retire, groups: shown, reopen: onReopen ? reopen : null }),
    [publish, report, retire, shown, reopen, onReopen],
  );
  return <ChecksContext.Provider value={store}>{children}</ChecksContext.Provider>;
}

/**
 * Purpose: the tools' checks as the project wants them shown: the findings of a rule turned off are left out, and the
 * findings of a rule with its own severity show with it. Groups and items without a setting are unchanged.
 */
export function applyCheckSettings(
  groups: CheckGroup[],
  settings: Readonly<Record<string, CheckSetting>> | undefined,
): CheckGroup[] {
  if (!settings || Object.keys(settings).length === 0) return groups;
  return groups.map((g) => {
    if (!g.items.some((i) => i.rule && settings[i.rule])) return g;
    const items: CheckItem[] = [];
    for (const i of g.items) {
      const severity = ruledSeverity(i.rule, i.severity, settings, i.accepted || i.grouped);
      if (severity === null) continue;
      items.push(severity === i.severity ? i : { ...i, severity: severity as CheckSeverity });
    }
    return { ...g, items };
  });
}

/** Purpose: the checks of every tool, for the notifications button; empty outside a project. */
export function useCheckGroups(): CheckGroup[] {
  return useContext(ChecksContext)?.groups ?? [];
}

/**
 * Purpose: put the errors of a closed tool's drawing, found by something else that built it, in the Checks list (so
 * it does not say "0 errors" while a run refuses the drawing for its errors, SIM-1), in place of the errors the tool
 * had when it closed; an empty list says the drawing has none now. The tool's own checks replace them once it is
 * open. A no-op outside a project.
 */
export function useReportChecks(): (source: string, label: string, errors: CheckItem[]) => void {
  return useContext(ChecksContext)?.report ?? noReport;
}

const noReport = () => {};

/** Purpose: open a check's tool again and show the check; null when the project cannot (outside a project). */
export function useReopenCheck(): ((group: CheckGroup, item: CheckItem) => void) | null {
  return useContext(ChecksContext)?.reopen ?? null;
}

/**
 * Purpose: send a tool's live checks to the project's notifications button.
 * Output: true when they went there; false when the tool is shown on its own (no project around it), so it lists
 * its checks itself.
 */
export function usePublishChecks(
  source: string,
  label: string,
  items: CheckItem[],
  /** Which of the tool's drawings they are about (a street line's id), to open it again from the list. */
  context?: string,
): boolean {
  const store = useContext(ChecksContext);
  const publish = store?.publish;
  const retire = store?.retire;
  // The links change on every render; the latest are used when a check is clicked.
  const latest = useRef(items);
  latest.current = items;
  const key = JSON.stringify(
    items.map((i) => [
      i.severity,
      i.text,
      i.detail ?? "",
      Boolean(i.onShow),
      i.rule ?? "",
      i.advice ?? "",
      (i.fixes ?? []).map((f) => f.label),
      i.serviceLine ?? "",
      i.tripsLost ?? 0,
    ]),
  );
  useEffect(() => {
    if (!publish) return;
    publish(
      source,
      label,
      latest.current.map((item, k) => ({
        ...item,
        onShow: item.onShow ? () => latest.current[k]?.onShow?.() : undefined,
        fixes: item.fixes?.map((f, j) => ({
          label: f.label,
          run: () => latest.current[k]?.fixes?.[j]?.run(),
        })),
      })),
      context,
    );
  }, [publish, source, label, key, context]);
  useEffect(() => {
    if (!retire) return;
    return () => retire(source);
  }, [retire, source]);
  return Boolean(store);
}
