import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useId, useMemo, useState } from "react";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { ChevronDownIcon, GripIcon } from "../shell/icons";
import { availableBasemaps, type Basemap, newestDay, type ServiceLayer } from "./basemaps";
import {
  BLEND_MODES,
  type BlendMode,
  blendOf,
  isOn,
  type LayerStack,
  MARKS,
  opacityOf,
  withRow,
} from "./layerStack";

/** One entry of the legend under a helper layer: its colour and what it means. */
export interface LegendEntry {
  color: string;
  label: string;
}

/**
 * Purpose: the layer list and the basemap of the Map layers panel. Every layer the map can show is a row (top of
 * the list drawn on top): a handle to drag it up or down (or move it with the keyboard), a switch, and settings
 * with its opacity and, for imagery, a blend mode. The basemap is picked below the list; styles of one map
 * (OpenFreeMap) are one choice with a dropdown of their styles.
 */
export function LayerList({
  rows,
  marks,
  stack,
  onStack,
  overlays,
  shownOverlays,
  onOverlays,
  legends = {},
}: {
  /** Row ids shown, top first (layerStack.ts). */
  rows: readonly string[];
  /** The error and warning marks on the map now. */
  marks: readonly (typeof MARKS)[number][];
  stack: LayerStack;
  onStack: (next: LayerStack) => void;
  overlays: readonly ServiceLayer[];
  shownOverlays: ReadonlySet<string>;
  onOverlays: (ids: ReadonlySet<string>) => void;
  /** Legends of the helper layers, by row id. */
  legends?: Record<string, readonly LegendEntry[]>;
}) {
  const { t } = useI18n();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const label = (row: string) => rowLabel(row, t, overlays);
  const end = (e: DragEndEvent) => {
    const from = rows.indexOf(String(e.active.id));
    const to = e.over ? rows.indexOf(String(e.over.id)) : -1;
    if (from < 0 || to < 0 || from === to) return;
    onStack({ ...stack, order: arrayMove([...rows], from, to) });
  };
  const at = (id: string | number) => rows.indexOf(String(id)) + 1;
  const announcements = {
    onDragStart: ({ active }: { active: { id: string | number } }) =>
      t("layers.pickedUp", { name: label(String(active.id)) }),
    onDragOver: ({
      active,
      over,
    }: {
      active: { id: string | number };
      over: { id: string | number } | null;
    }) =>
      over
        ? t("layers.movedOver", { name: label(String(active.id)), n: at(over.id), count: rows.length })
        : "",
    onDragEnd: ({
      active,
      over,
    }: {
      active: { id: string | number };
      over: { id: string | number } | null;
    }) =>
      over ? t("layers.dropped", { name: label(String(active.id)), n: at(over.id), count: rows.length }) : "",
    onDragCancel: ({ active }: { active: { id: string | number } }) =>
      t("layers.cancelled", { name: label(String(active.id)) }),
  };

  const toggle = (row: string, on: boolean) => {
    if (row.startsWith("overlay:")) {
      const id = row.slice("overlay:".length);
      const next = new Set(shownOverlays);
      if (on) next.add(id);
      else next.delete(id);
      onOverlays(next);
    } else onStack(withRow(stack, row, { on }));
  };
  const on = (row: string) =>
    row.startsWith("overlay:") ? shownOverlays.has(row.slice("overlay:".length)) : isOn(stack, row);

  return (
    <div className="border-t border-slate-100 px-3 pt-2 pb-2">
      <h3 className="caps m-0 pb-0.5">{t("layers.list")}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">{t("layers.empty")}</p>
      ) : (
        <>
          <p className="m-0 pb-1 text-xs text-slate-500">{t("layers.listHint")}</p>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={end}
            accessibility={{
              announcements,
              screenReaderInstructions: { draggable: t("layers.dragHelp") },
            }}
          >
            <SortableContext items={[...rows]} strategy={verticalListSortingStrategy}>
              <ul className="m-0 flex list-none flex-col p-0" aria-label={t("layers.list")}>
                {rows.map((row) => (
                  <LayerRow
                    key={row}
                    row={row}
                    name={label(row)}
                    tag={rowTag(row, t)}
                    on={on(row)}
                    onToggle={(v) => toggle(row, v)}
                    opacity={opacityOf(stack, row)}
                    onOpacity={(o) => onStack(withRow(stack, row, { opacity: o }))}
                    blend={row.startsWith("overlay:") ? blendOf(stack, row) : null}
                    onBlend={(b) => onStack(withRow(stack, row, { blend: b }))}
                    legend={legends[row]}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
        </>
      )}
      {marks.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-x-4 border-t border-slate-100 pt-1">
          {marks.map((m) => (
            <label key={m} className="flex min-h-10 cursor-pointer items-center gap-2.5">
              <input
                type="checkbox"
                checked={isOn(stack, `mark:${m}`)}
                onChange={(e) => onStack(withRow(stack, `mark:${m}`, { on: e.target.checked }))}
                className="h-4 w-4 accent-blue-700"
              />
              {t(`map.group.${m}`)}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** Purpose: a row's name in the list. */
export function rowLabel(
  row: string,
  t: (k: MessageKey, v?: Record<string, string | number>) => string,
  overlays: readonly ServiceLayer[],
): string {
  const [kind, name] = [row.slice(0, row.indexOf(":")), row.slice(row.indexOf(":") + 1)];
  if (kind === "overlay") return overlays.find((l) => l.id === name)?.label ?? name;
  if (kind === "element") return t(`layers.element.${name}` as MessageKey);
  if (kind === "helper") return t(`layers.helper.${name}` as MessageKey);
  if (kind === "tool") return t(`map.group.${name}` as MessageKey);
  return name;
}

/** Purpose: the small tag after a row's name: what kind of layer it is. */
function rowTag(row: string, t: (k: MessageKey) => string): { text: string; className: string } | null {
  if (row.startsWith("helper:"))
    return { text: t("layers.tag.helper"), className: "bg-violet-100 text-violet-900" };
  if (row.startsWith("tool:"))
    return { text: t("layers.tag.tool"), className: "bg-amber-100 text-amber-900" };
  if (row.startsWith("overlay:"))
    return { text: t("layers.tag.imagery"), className: "bg-sky-100 text-sky-900" };
  return null;
}

/** Purpose: one row of the layer list: handle, switch, name, and its settings when opened. */
function LayerRow({
  row,
  name,
  tag,
  on,
  onToggle,
  opacity,
  onOpacity,
  blend,
  onBlend,
  legend,
}: {
  row: string;
  name: string;
  tag: { text: string; className: string } | null;
  on: boolean;
  onToggle: (on: boolean) => void;
  opacity: number;
  onOpacity: (o: number) => void;
  /** Null when the layer cannot blend (only imagery can). */
  blend: BlendMode | null;
  onBlend: (b: BlendMode) => void;
  legend?: readonly LegendEntry[];
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: row });
  const style = useMemo(
    () => ({ transform: CSS.Transform.toString(transform), transition }),
    [transform, transition],
  );
  return (
    <li
      ref={setNodeRef}
      style={style}
      data-row={row}
      className={`relative rounded-lg ${isDragging ? "z-10 bg-white shadow-lg ring-1 ring-slate-200" : ""}`}
    >
      <div className="flex min-h-10 items-center gap-1">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={t("layers.drag", { name })}
          title={t("layers.drag", { name })}
          className="icon-btn h-9! w-7! cursor-grab touch-none text-slate-400 active:cursor-grabbing"
        >
          <GripIcon size={16} />
        </button>
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
          <input
            type="checkbox"
            checked={on}
            onChange={(e) => onToggle(e.target.checked)}
            className="h-4 w-4 shrink-0 accent-blue-700"
          />
          <span className={`min-w-0 flex-1 ${on ? "" : "text-slate-500"}`}>{name}</span>
        </label>
        {tag && <span className={`tag ${tag.className}`}>{tag.text}</span>}
        <button
          type="button"
          className="icon-btn h-9! w-9!"
          aria-expanded={open}
          aria-controls={id}
          aria-label={t("layers.settings", { name })}
          title={t("layers.settings", { name })}
          onClick={() => setOpen((o) => !o)}
        >
          <span className={`inline-flex ${open ? "rotate-180" : ""}`}>
            <ChevronDownIcon size={16} />
          </span>
        </button>
      </div>
      {open && (
        <div id={id} className="mb-1 ms-8 flex flex-col gap-2 rounded-lg bg-slate-50 px-2.5 py-2">
          <label className="flex items-center gap-2 text-xs">
            <span className="w-16 shrink-0 font-semibold">{t("layers.opacity")}</span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(opacity * 100)}
              onChange={(e) => onOpacity(Number(e.target.value) / 100)}
              className="min-w-0 flex-1 accent-blue-700"
            />
            <output className="w-10 text-end tabular-nums">{Math.round(opacity * 100)} %</output>
          </label>
          {blend && (
            <label className="flex items-center gap-2 text-xs">
              <span className="w-16 shrink-0 font-semibold">{t("layers.blend")}</span>
              <select
                className="input min-h-9! flex-1 py-0 text-sm"
                value={blend}
                onChange={(e) => onBlend(e.target.value as BlendMode)}
              >
                {BLEND_MODES.map((b) => (
                  <option key={b} value={b}>
                    {t(`layers.blend.${b}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {blend && <p className="m-0 text-xs text-slate-500">{t("layers.blendHint")}</p>}
          {legend && legend.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs" aria-label={t("layers.legend")}>
              {legend.map((l) => (
                <li key={l.label} className="flex items-center gap-2">
                  <span
                    className="inline-block h-3 w-5 shrink-0 rounded-sm border border-black/10"
                    style={{ background: l.color }}
                  />
                  {l.label}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/** A choice of basemap: one basemap, or the styles of one map. */
interface BasemapChoice {
  key: string;
  label: string;
  members: Basemap[];
}

/** Purpose: the basemaps as choices: the styles of one map (same `family`) become one choice. */
export function basemapChoices(list: readonly Basemap[]): BasemapChoice[] {
  const out: BasemapChoice[] = [];
  for (const b of list) {
    const fam = b.family?.name;
    const found = fam ? out.find((c) => c.key === `family:${fam}`) : undefined;
    if (found) found.members.push(b);
    else
      out.push(
        fam
          ? { key: `family:${fam}`, label: fam, members: [b] }
          : { key: b.id, label: b.label, members: [b] },
      );
  }
  return out;
}

/** Purpose: the basemap picker under the layer list: one radio per choice, a style dropdown for a map's styles. */
export function BasemapPicker({ basemap, onBasemap }: { basemap: Basemap; onBasemap: (b: Basemap) => void }) {
  const { t } = useI18n();
  const choices = basemapChoices(availableBasemaps());
  return (
    <fieldset className="border-t border-slate-100 px-3 pt-2 pb-3">
      <legend className="caps float-left w-full pb-1">{t("map.basemap")}</legend>
      {choices.map((c) => {
        const first = c.members[0]!;
        const picked = c.members.find((m) => m.id === basemap.id);
        return (
          <div key={c.key} className="clear-both">
            <label className="flex min-h-10 cursor-pointer items-center gap-2.5">
              <input
                type="radio"
                name="basemap"
                checked={Boolean(picked)}
                onChange={() => onBasemap(first)}
                className="h-4 w-4 accent-blue-700"
              />
              <span className="min-w-0 flex-1">{c.label}</span>
              <span
                className={`tag ${first.tag ? "bg-sky-100 text-sky-900" : first.kind === "aerial" ? "bg-emerald-100 text-emerald-900" : "bg-slate-100 text-slate-700"}`}
              >
                {first.tag ?? t(first.kind === "aerial" ? "map.aerial" : "map.streetMap")}
              </span>
            </label>
            {c.members.length > 1 && (
              <label className="mb-1 ms-6.5 flex items-center gap-2 text-sm">
                <span className="text-slate-600">{t("layers.style")}</span>
                <select
                  className="input min-h-9! flex-1 py-0"
                  aria-label={t("layers.styleOf", { name: c.label })}
                  value={(picked ?? first).id}
                  onChange={(e) => {
                    const b = c.members.find((m) => m.id === e.target.value);
                    if (b) onBasemap(b);
                  }}
                >
                  {c.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.family?.style ?? m.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        );
      })}
      {basemap.date && (
        <label className="mt-1 flex min-h-10 items-center gap-2.5 text-sm">
          {t("map.imageryDate")}
          <input
            type="date"
            className="w-auto"
            min={basemap.date.first}
            max={newestDay(basemap) ?? undefined}
            value={basemap.day ?? newestDay(basemap) ?? ""}
            onChange={(e) => {
              const day = e.target.value;
              if (/^\d{4}-\d{2}-\d{2}$/.test(day)) onBasemap({ ...basemap, day });
            }}
          />
        </label>
      )}
      {basemap.kind === "aerial" && basemap.note !== "" && (
        <p className="mt-1 text-xs text-slate-600">{basemap.note ?? t("map.aerialNote")}</p>
      )}
    </fieldset>
  );
}
