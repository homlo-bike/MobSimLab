import { useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { Section } from "./panelControls";
import type { Network, OsmChange } from "./types";

/** Purpose: one line per kind of change OSM made under a track, as message keys and their counts. */
function changeLines(c: OsmChange): { key: MessageKey; count: number }[] {
  return (
    [
      ["rail.osmChanges.deleted", c.deleted.length],
      ["rail.osmChanges.geometry", c.geometry.length],
      ["rail.osmChanges.tags", c.tags.length],
      ["rail.osmChanges.split", c.split.length],
      ["rail.osmChanges.neighbours", c.neighbours.length],
    ] as [MessageKey, number][]
  )
    .filter(([, n]) => n > 0)
    .map(([key, count]) => ({ key, count }));
}

/**
 * Purpose: the railway panel's list of taken-over tracks under which the refreshed OpenStreetMap import changed:
 * ways deleted, reshaped or retagged, split, or new ways joining, and the status, speed and gauge OSM gives now.
 * Nothing is changed: a click on a track selects it, and "Checked" compares it with the import as it is now from
 * then on (its shape and settings stay as they are).
 * Inputs: the drawing, the changes, `onSelect` with a track's id, and `onChecked` with the changes checked and
 * whether every taken-over track counts as checked.
 */
export function OsmChangesSection({
  doc,
  changes,
  onSelect,
  onChecked,
}: {
  doc: Network;
  changes: readonly OsmChange[];
  onSelect: (track: number) => void;
  onChecked: (changes: readonly OsmChange[], every: boolean) => void;
}) {
  const { t } = useI18n();
  if (!changes.length) return null;
  const name = (id: number) =>
    doc.tracks.find((x) => x.id === id)?.name || t("rail.osmChanges.track", { id });
  const speed = (v: number | null | undefined) =>
    v == null ? t("rail.osmChanges.notTagged") : `${Math.round(v)} km/h`;
  const gauge = (v: number | null | undefined) =>
    v == null ? t("rail.osmChanges.notTagged") : `${Math.round(v)} mm`;
  return (
    <Section title={t("rail.osmChanges.title", { count: changes.length })}>
      <p className="text-xs text-slate-600">{t("rail.osmChanges.intro")}</p>
      <ul className="flex max-h-64 flex-col gap-1.5 overflow-y-auto text-xs" data-testid="osm-changes">
        {changes.map((c) => (
          <li key={c.track} className="rounded border border-amber-300 bg-amber-50 p-1.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                className="truncate text-left font-medium text-slate-800 underline"
                onClick={() => onSelect(c.track)}
              >
                {name(c.track)}
              </button>
              <button
                type="button"
                className="shrink-0 rounded border border-slate-300 bg-white px-1.5 py-0.5 hover:bg-slate-100"
                onClick={() => onChecked([c], false)}
              >
                {t("rail.osmChanges.checked")}
              </button>
            </div>
            <ul className="mt-0.5 list-disc pl-4 text-slate-700">
              {changeLines(c).map((l) => (
                <li key={l.key}>{t(l.key, { count: l.count })}</li>
              ))}
              {c.now.status !== undefined && (
                <li>
                  {t("rail.osmChanges.status", {
                    status: t(`rail.takeover.status.${c.now.status}` as MessageKey),
                  })}
                </li>
              )}
              {c.now.maxspeed_kmh !== undefined && (
                <li>{t("rail.osmChanges.speed", { speed: speed(c.now.maxspeed_kmh) })}</li>
              )}
              {c.now.gauge_mm !== undefined && (
                <li>{t("rail.osmChanges.gauge", { gauge: gauge(c.now.gauge_mm) })}</li>
              )}
            </ul>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="self-start rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
        onClick={() => onChecked(changes, true)}
      >
        {t("rail.osmChanges.allChecked")}
      </button>
    </Section>
  );
}
