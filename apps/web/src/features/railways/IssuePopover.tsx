import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEngineText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import { HIT_LAYERS, ISSUE_LAYERS } from "./mapLayers";
import { COLORS } from "./modes";
import type { IssueView } from "./types";
import { MAP_CURSOR, setMapCursor, useCursorOwner } from "../../map/mapCursor";

/**
 * Purpose: what the error and warning markers under a click on the map are about, in a small window next to
 * the click (the same text as the Checks list). Any click or tap outside it, Escape or × closes it.
 * Inputs: the findings, the point in map pixels, and what closes it.
 */
export function IssuePopover({
  issues,
  at,
  onClose,
}: {
  issues: IssueView[];
  at: { x: number; y: number };
  onClose: () => void;
}) {
  const { t } = useI18n();
  const issueText = useEngineText();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Next to the click, kept inside the map.
  useLayoutEffect(() => {
    const el = box.current;
    const parent = el?.offsetParent as HTMLElement | null;
    if (!el) return;
    const w = parent?.clientWidth ?? window.innerWidth;
    const h = parent?.clientHeight ?? window.innerHeight;
    const r = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(at.x + 12, w - r.width - 8));
    const below = at.y + 12;
    const top = below + r.height > h - 8 ? Math.max(8, at.y - r.height - 12) : below;
    setPos({ left, top });
  }, [at.x, at.y, issues]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    // Capture: the map stops some pointer events from bubbling, and any click elsewhere dismisses it.
    // A click on another marker closes this one and the map then opens that marker's.
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close.current();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, []);

  return (
    <div
      ref={box}
      role="dialog"
      aria-label={t("rail.checks")}
      className="absolute z-20 w-72 max-w-[calc(100%-1rem)] rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-xl"
      style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }}
    >
      <div className="flex items-start gap-2">
        <ul className="flex min-w-0 flex-1 flex-col gap-2">
          {issues.map((i, n) => (
            <li key={n} className="flex items-start gap-2">
              <span
                className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: i.severity === "error" ? COLORS.error : COLORS.warn }}
                role="img"
                aria-label={t(`severity.${i.severity}`)}
              />
              <span>{issueText(i)}</span>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="-mt-1 -me-1 h-8 w-8 shrink-0 rounded-lg text-slate-600 hover:bg-slate-100"
          aria-label={t("common.close")}
          title={t("common.close")}
          onClick={onClose}
        >
          ×
        </button>
      </div>
    </div>
  );
}

/**
 * Purpose: in Select and move, a pointing hand over what a click picks (tracks, stations, switches, signals,
 * platforms, and error and warning markers); the map's own grab hand over empty map and while it pans.
 * Inputs: the map, and whether Select and move is the tool.
 */
export function useSelectCursor(map: MapLibreMap | null, on: boolean) {
  const owner = useCursorOwner();
  useEffect(() => {
    if (!map || !on) return;
    const show = (c: string | null) => setMapCursor(map, owner, "hover", c);
    let frame = 0;
    let last: { x: number; y: number } | null = null;
    const look = () => {
      frame = 0;
      if (!last) return;
      if (map.isMoving()) {
        show(null);
        return;
      }
      const layers = [...ISSUE_LAYERS, ...HIT_LAYERS].filter((l) => map.getLayer(l));
      const hit =
        layers.length > 0 &&
        map.queryRenderedFeatures(
          [
            [last.x - 5, last.y - 5],
            [last.x + 5, last.y + 5],
          ],
          { layers },
        ).length > 0;
      show(hit ? MAP_CURSOR.pointer : null);
    };
    const onMove = (ev: { point: { x: number; y: number } }) => {
      last = ev.point;
      if (!frame) frame = requestAnimationFrame(look);
    };
    const onOut = () => {
      last = null;
      show(null);
    };
    map.on("mousemove", onMove);
    map.on("mouseout", onOut);
    map.on("dragstart", onOut);
    return () => {
      map.off("mousemove", onMove);
      map.off("mouseout", onOut);
      map.off("dragstart", onOut);
      cancelAnimationFrame(frame);
      show(null);
    };
  }, [map, on, owner]);
}
