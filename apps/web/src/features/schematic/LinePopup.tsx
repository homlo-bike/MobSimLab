/**
 * The pop-up of a line on the network map, opened by clicking one of its sections: the line's stroke,
 * outline and second colour, the corners of the section clicked (45° steps or a right angle), and a button to its strip map. It
 * closes with Esc, a click outside or ×.
 */
import { type CSSProperties, useEffect, useRef } from "react";
import { useI18n } from "../../i18n/i18n";
import { LINE_STROKES, type LineStyle, OUTLINES, type SchematicDoc, sectionKey, textOn } from "./common";
import type { SchematicLine } from "./lines";

export function LinePopup({
  line,
  section,
  doc,
  onDoc,
  onClose,
  onLine,
  style,
}: {
  line: SchematicLine;
  /** The section clicked: its two stations' keys and names. */
  section: { a: string; b: string; names: [string, string] };
  doc: SchematicDoc;
  /** Absent: view only. */
  onDoc?: (patch: Partial<SchematicDoc>) => void;
  onClose: () => void;
  /** Opens the line's strip map. */
  onLine: (id: string) => void;
  style: CSSProperties;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const ls: LineStyle = doc.lineStyles?.[line.id] ?? {};
  const key = sectionKey(section.a, section.b);
  const squares = doc.squareSections ?? [];
  const square = squares.includes(key);

  useEffect(() => {
    const keyDown = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const down = (e: PointerEvent) => {
      const el = e.target as Element | null;
      // A click on another section opens that one instead; the map handles it.
      if (ref.current?.contains(el) || el?.closest?.("[data-section]")) return;
      onClose();
    };
    document.addEventListener("keydown", keyDown);
    document.addEventListener("pointerdown", down);
    return () => {
      document.removeEventListener("keydown", keyDown);
      document.removeEventListener("pointerdown", down);
    };
  }, [onClose]);

  const setStyle = (patch: LineStyle) => {
    const next: LineStyle = { ...ls, ...patch };
    if (!next.stroke) delete next.stroke;
    if (!next.outline) delete next.outline;
    if (!next.color2) delete next.color2;
    const all = { ...doc.lineStyles };
    if (Object.keys(next).length) all[line.id] = next;
    else delete all[line.id];
    onDoc?.({ lineStyles: all });
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={line.name}
      className="absolute z-20 flex w-72 max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 text-sm shadow-lg"
      style={style}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="caps">{t("schematic.lineCaption")}</p>
          <h2 className="flex items-center gap-2 text-lg leading-tight font-semibold">
            <span
              className="rounded-full px-2 py-0.5 text-xs font-bold"
              style={{ background: line.color, color: textOn(line.color) }}
            >
              {line.name}
            </span>
          </h2>
        </div>
        <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={onClose}>
          ×
        </button>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-slate-500">{t("schematic.stroke")}</span>
        <span className="field">
          <select
            value={ls.stroke ?? ""}
            disabled={!onDoc}
            onChange={(e) => setStyle({ stroke: (e.target.value || undefined) as LineStyle["stroke"] })}
          >
            <option value="">{t("schematic.stroke.solid")}</option>
            {LINE_STROKES.map((k) => (
              <option key={k} value={k}>
                {t(`schematic.stroke.${k}`)}
              </option>
            ))}
          </select>
        </span>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-slate-500">{t("schematic.outline")}</span>
        <span className="field">
          <select
            value={ls.outline ?? 0}
            disabled={!onDoc}
            onChange={(e) => setStyle({ outline: Number(e.target.value) })}
          >
            {OUTLINES.map((n) => (
              <option key={n} value={n}>
                {n ? t("schematic.outline.px", { n }) : t("schematic.outline.none")}
              </option>
            ))}
          </select>
        </span>
      </label>
      <div className="flex items-center gap-2.5">
        <input
          id={`color2-${line.id}`}
          type="checkbox"
          className="h-4 w-4"
          checked={!!ls.color2}
          disabled={!onDoc}
          onChange={(e) => setStyle({ color2: e.target.checked ? "#ffffff" : undefined })}
        />
        <label htmlFor={`color2-${line.id}`} className="flex-1">
          {t("schematic.color2")}
        </label>
        {ls.color2 && (
          <input
            type="color"
            className="h-8 w-12"
            aria-label={t("schematic.color2")}
            value={ls.color2}
            disabled={!onDoc}
            onChange={(e) => setStyle({ color2: e.target.value })}
          />
        )}
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-slate-500">
          {t("schematic.corners")} · {section.names[0]} – {section.names[1]}
        </span>
        <span className="field">
          <select
            value={square ? "square" : "octi"}
            disabled={!onDoc}
            onChange={(e) =>
              onDoc?.({
                squareSections:
                  e.target.value === "square" ? [...squares, key] : squares.filter((k) => k !== key),
              })
            }
          >
            <option value="octi">{t("schematic.corners.octi")}</option>
            <option value="square">{t("schematic.corners.square")}</option>
          </select>
        </span>
      </label>
      <button type="button" className="btn" onClick={() => onLine(line.id)}>
        {t("schematic.openStrip", { line: line.name })}
      </button>
    </div>
  );
}
