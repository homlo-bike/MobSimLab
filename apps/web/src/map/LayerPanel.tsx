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
import { type ReactNode, useId, useMemo, useState } from "react";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { ChevronDownIcon, GripIcon } from "../shell/icons";
import { type Basemap, newestDay, type ServiceLayer, streetBasemaps } from "./basemaps";
import {
  BASE_LABELS,
  BASE_MAP,
  BLEND_MODES,
  type BlendMode,
  blendOf,
  isOn,
  type LayerStack,
  MARKS,
  opacityOf,
  withRow,
} from "./layerStack";
import type { ProjectLayerRows } from "./layerStackContext";

/** One entry of the legend under a helper layer: its colour and what it means. */
export interface LegendEntry {
  color: string;
  label: string;
}

/** What one row shows and changes. */
interface RowView {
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
  /** More settings of the row (a map's style, the day of daily imagery). */
  extra?: ReactNode;
}

/**
 * Purpose: one group of the Map layers panel as a sortable list: a heading, a hint, and its rows (top drawn on
 * top), each with a handle to drag it up or down (or move it with the keyboard).
 * Inputs: the rows, top first; the stack and the rows of the other group, so a move keeps their order too.
 */
function SortableRows({
  title,
  hint,
  empty,
  rows,
  others,
  stack,
  onStack,
  view,
}: {
  title: string;
  hint: string;
  empty?: string;
  rows: readonly string[];
  others: readonly string[];
  stack: LayerStack;
  onStack: (next: LayerStack) => void;
  view: (row: string) => RowView;
}) {
  const { t } = useI18n();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const label = (row: string) => view(row).name;
  const end = (e: DragEndEvent) => {
    const from = rows.indexOf(String(e.active.id));
    const to = e.over ? rows.indexOf(String(e.over.id)) : -1;
    if (from < 0 || to < 0 || from === to) return;
    const moved = arrayMove([...rows], from, to);
    // The other group's rows, and rows not on the map now (a tool closed), keep their places.
    const kept = [...others, ...(stack.order ?? [])].filter(
      (r, i, a) => !moved.includes(r) && a.indexOf(r) === i,
    );
    onStack({ ...stack, order: [...moved, ...kept] });
  };
  const at = (id: string | number) => rows.indexOf(String(id)) + 1;
  type Id = { id: string | number };
  const announcements = {
    onDragStart: ({ active }: { active: Id }) => t("layers.pickedUp", { name: label(String(active.id)) }),
    onDragOver: ({ active, over }: { active: Id; over: Id | null }) =>
      over
        ? t("layers.movedOver", { name: label(String(active.id)), n: at(over.id), count: rows.length })
        : "",
    onDragEnd: ({ active, over }: { active: Id; over: Id | null }) =>
      over ? t("layers.dropped", { name: label(String(active.id)), n: at(over.id), count: rows.length }) : "",
    onDragCancel: ({ active }: { active: Id }) => t("layers.cancelled", { name: label(String(active.id)) }),
  };
  return (
    <>
      <h3 className="caps m-0 pb-0.5">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">{empty}</p>
      ) : (
        <>
          <p className="m-0 pb-1 text-xs text-slate-500">{hint}</p>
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
              <ul className="m-0 flex list-none flex-col p-0" aria-label={title}>
                {rows.map((row) => (
                  <LayerRow key={row} row={row} {...view(row)} />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
        </>
      )}
    </>
  );
}

/**
 * Purpose: the layer group of the Map layers panel. Every layer the map can show over the basemap is a row (top
 * of the list drawn on top), with a switch, and settings with its opacity and, for imagery, a blend mode; the
 * tools' error and warning marks are switches under it.
 */
export function LayerList({
  rows,
  others = [],
  marks,
  stack,
  onStack,
  overlays,
  shownOverlays,
  onOverlays,
  legends = {},
  projects,
}: {
  /** Row ids shown, top first (layerStack.ts). */
  rows: readonly string[];
  /** The basemap group's rows, kept in their order when a row here moves. */
  others?: readonly string[];
  /** The error and warning marks on the map now. */
  marks: readonly (typeof MARKS)[number][];
  stack: LayerStack;
  onStack: (next: LayerStack) => void;
  overlays: readonly ServiceLayer[];
  shownOverlays: ReadonlySet<string>;
  onOverlays: (ids: ReadonlySet<string>) => void;
  /** Legends of the helper layers, by row id. */
  legends?: Record<string, readonly LegendEntry[]>;
  /** Other projects shown as read-only layers (in a project): their rows' names and settings, and adding one. */
  projects?: ProjectLayerRows;
}) {
  const { t } = useI18n();
  const projectNames = new Map((projects?.rows ?? []).map((r) => [r.id, r.name]));
  const toggle = (row: string, on: boolean) => {
    if (row.startsWith("overlay:")) {
      const id = row.slice("overlay:".length);
      const next = new Set(shownOverlays);
      if (on) next.add(id);
      else next.delete(id);
      onOverlays(next);
    } else onStack(withRow(stack, row, { on }));
  };
  const view = (row: string): RowView => ({
    name: rowLabel(row, t, overlays, projectNames),
    tag: rowTag(row, t),
    on: row.startsWith("overlay:") ? shownOverlays.has(row.slice("overlay:".length)) : isOn(stack, row),
    onToggle: (v) => toggle(row, v),
    opacity: opacityOf(stack, row),
    onOpacity: (o) => onStack(withRow(stack, row, { opacity: o })),
    blend: row.startsWith("overlay:") ? blendOf(stack, row) : null,
    onBlend: (b) => onStack(withRow(stack, row, { blend: b })),
    legend: legends[row],
    extra: row.startsWith("project:") ? projects?.settings(row.slice("project:".length)) : undefined,
  });

  return (
    <div className="border-t border-slate-100 px-3 pt-2 pb-2">
      <SortableRows
        title={t("layers.list")}
        hint={t("layers.listHint")}
        empty={t("layers.empty")}
        rows={rows}
        others={others}
        stack={stack}
        onStack={onStack}
        view={view}
      />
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
      {projects?.footer}
    </div>
  );
}

/**
 * Purpose: the basemap group of the Map layers panel, always drawn under the layer group. Its rows are the
 * OpenFreeMap map (its style picked in the row's settings), its place and street names, and each imagery
 * basemap offered (aerial and satellite imagery, an Admin's WMS or WMTS); any number can be on, sorted like the
 * layers, each with an opacity and, for imagery, a blend mode and the day of daily imagery.
 */
export function BaseList({
  rows,
  others = [],
  imagery,
  stack,
  onStack,
  basemap,
  onBasemap,
}: {
  /** The group's rows, top first (layerStack.ts). */
  rows: readonly string[];
  /** The layer group's rows, kept in their order when a row here moves. */
  others?: readonly string[];
  /** The imagery basemaps offered. */
  imagery: readonly Basemap[];
  stack: LayerStack;
  onStack: (next: LayerStack) => void;
  /** The map style drawn by the map row. */
  basemap: Basemap;
  onBasemap: (b: Basemap) => void;
}) {
  const { t } = useI18n();
  const styles = streetBasemaps();
  const imageryOf = (row: string) => imagery.find((b) => `base:${b.id}` === row);
  const view = (row: string): RowView => {
    const img = imageryOf(row);
    const common = {
      on: isOn(stack, row),
      onToggle: (v: boolean) => onStack(withRow(stack, row, { on: v })),
      opacity: opacityOf(stack, row),
      onOpacity: (o: number) => onStack(withRow(stack, row, { opacity: o })),
      onBlend: (b: BlendMode) => onStack(withRow(stack, row, { blend: b })),
    };
    if (row === BASE_MAP) {
      const name = basemap.family?.name ?? basemap.label;
      return {
        ...common,
        name: basemap.family ? `${name} · ${basemap.family.style}` : name,
        tag: { text: t("map.streetMap"), className: "bg-slate-100 text-slate-700" },
        blend: null,
        extra: styles.length > 1 && (
          <label className="flex items-center gap-2 text-xs">
            <span className="w-16 shrink-0 font-semibold">{t("layers.style")}</span>
            <select
              className="input min-h-9! flex-1 py-0 text-sm"
              aria-label={t("layers.styleOf", { name })}
              value={basemap.id}
              onChange={(e) => {
                const b = styles.find((m) => m.id === e.target.value);
                if (b) onBasemap(b);
              }}
            >
              {styles.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.family?.style ?? m.label}
                </option>
              ))}
            </select>
          </label>
        ),
      };
    }
    if (row === BASE_LABELS || !img)
      return { ...common, name: t("layers.base.labels"), tag: null, blend: null };
    const newest = newestDay(img);
    const day = stack.day?.[row] ?? newest ?? "";
    return {
      ...common,
      name: img.label,
      tag: img.tag
        ? { text: img.tag, className: "bg-sky-100 text-sky-900" }
        : { text: t("map.aerial"), className: "bg-emerald-100 text-emerald-900" },
      blend: blendOf(stack, row),
      extra: (
        <>
          {img.date && (
            <label className="flex items-center gap-2 text-xs">
              <span className="w-16 shrink-0 font-semibold">{t("map.imageryDate")}</span>
              <input
                type="date"
                className="input min-h-9! flex-1 py-0 text-sm"
                min={img.date.first}
                max={newest ?? undefined}
                value={day}
                onChange={(e) => {
                  const d = e.target.value;
                  if (/^\d{4}-\d{2}-\d{2}$/.test(d))
                    onStack(withRow(stack, row, { day: d === newest ? null : d }));
                }}
              />
            </label>
          )}
          {img.note !== "" && <p className="m-0 text-xs text-slate-500">{img.note ?? t("map.aerialNote")}</p>}
        </>
      ),
    };
  };
  return (
    <div className="border-t border-slate-100 px-3 pt-2 pb-3">
      <SortableRows
        title={t("map.basemap")}
        hint={t("layers.baseHint")}
        rows={rows}
        others={others}
        stack={stack}
        onStack={onStack}
        view={view}
      />
    </div>
  );
}

/** Purpose: a row's name in the list. */
export function rowLabel(
  row: string,
  t: (k: MessageKey, v?: Record<string, string | number>) => string,
  overlays: readonly ServiceLayer[],
  projectNames: ReadonlyMap<string, string> = new Map(),
): string {
  const [kind, name] = [row.slice(0, row.indexOf(":")), row.slice(row.indexOf(":") + 1)];
  if (kind === "overlay") return overlays.find((l) => l.id === name)?.label ?? name;
  if (kind === "project") return projectNames.get(name) ?? t("otherProjects.unnamed");
  if (kind === "element") return t(`layers.element.${name}` as MessageKey);
  if (kind === "helper") return t(`layers.helper.${name}` as MessageKey);
  if (kind === "street") return t(`layers.street.${name}` as MessageKey);
  if (kind === "tool") return t(`map.group.${name}` as MessageKey);
  return name;
}

/** Purpose: the small tag after a row's name: what kind of layer it is. */
function rowTag(row: string, t: (k: MessageKey) => string): { text: string; className: string } | null {
  if (row.startsWith("helper:"))
    return { text: t("layers.tag.helper"), className: "bg-violet-100 text-violet-900" };
  if (row.startsWith("tool:"))
    return { text: t("layers.tag.tool"), className: "bg-amber-100 text-amber-900" };
  if (row.startsWith("street:"))
    return { text: t("layers.tag.street"), className: "bg-slate-200 text-slate-800" };
  if (row.startsWith("overlay:"))
    return { text: t("layers.tag.imagery"), className: "bg-sky-100 text-sky-900" };
  if (row.startsWith("project:"))
    return { text: t("otherProjects.tag"), className: "bg-teal-100 text-teal-900" };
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
  extra,
}: RowView & { row: string }) {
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
          {extra}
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
