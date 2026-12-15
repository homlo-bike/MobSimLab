import { useState } from "react";
import { AcceptFindings } from "./AcceptFindings";
import { useI18n, withNodes } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { update } from "./doc";
import { withTrackCount } from "./trackEnds";
import { TurnoutSwapOffer } from "./TurnoutSwapOffer";
import { YardControl } from "./YardControl";
import { COLORS, fmtM, fmtTime, LEVEL_LABEL, POWER } from "./modes";
import { field, input, levelOpts, ModeRow, Notes, Remove, Row, Section, Segmented } from "./panelControls";
import type { RailPanelProps as Props } from "./railPanelTypes";
import type {
  ExistingTrack,
  Power,
  RailMode,
  StorageRole,
  Structure,
  StructureSpan,
  Track,
  TrackElevation,
  TrackUse,
  TunnelMethod,
} from "./types";

const VERTEX: Record<string, MessageKey> = {
  leadstart: "rail.curve.outOfStart",
  lead_start: "rail.curve.outOfStart",
  leadend: "rail.curve.intoEnd",
  lead_end: "rail.curve.intoEnd",
};

/** Construction methods for a track's underground stretches (cost estimate), as message keys. */
const TUNNEL_OPTS: TunnelMethod[] = ["auto", "cut_and_cover", "tbm"];

/** Structures for a track's elevated stretches (cost estimate). */
const STRUCTURE_OPTS: Structure[] = ["auto", "elevated", "viaduct", "bridge"];

/** How a track is costed: built new, or an existing railway kept, renewed or upgraded. */
const CONSTRUCTION: ("new" | ExistingTrack)[] = ["new", "keep", "renew", "upgrade", "abandoned"];

/** What trains stand on a storage track for. */
const STORAGE_ROLES: StorageRole[] = ["layover", "overnight", "both"];

export function TrackInspector({ t: track, doc, view, sel, actions: a }: Props & { t: Track }) {
  const { t: tr } = useI18n();
  const t = track;
  const tv = view.tracks.find((x) => x.id === t.id);
  const set = (f: (x: Track) => Track) => a.setDoc(update(doc, "tracks", t.id, f));
  const pi = sel?.pi !== undefined ? t.points[sel.pi] : undefined;
  // The railway system the planner just chose for a track, while its turnouts are offered for a swap.
  const [swap, setSwap] = useState<{ track: number; mode: RailMode } | null>(null);
  return (
    <Section title={t.name || tr("rail.trackN", { id: t.id })}>
      <input
        aria-label={tr("rail.trackName")}
        placeholder={tr("rail.name")}
        value={t.name}
        onChange={(e) => set((x) => ({ ...x, name: e.target.value }))}
        className={field}
      />
      <ModeRow
        value={tv?.mode ?? t.mode ?? doc.mode}
        onChange={(m) => {
          set((x) => ({ ...x, mode: m }));
          setSwap({ track: t.id, mode: m });
        }}
      />
      {swap?.track === t.id && (
        <TurnoutSwapOffer
          track={t.id}
          mode={swap.mode}
          doc={doc}
          view={view}
          setDoc={a.setDoc}
          onDone={() => setSwap(null)}
        />
      )}
      {tv && (
        <p className="text-xs text-slate-600">
          {fmtM(tv.length_m)} · {tv.tracks === 2 ? tr("rail.doubleTrack") : tr("rail.singleTrack")}
          {tv.speed &&
            ` · ${tr("rail.trackSpeed", { speed: Math.round(tv.speed.max_kmh), time: fmtTime(tv.speed.time_s) })}`}
        </p>
      )}
      <Segmented<1 | 2>
        label={tr("rail.tracks")}
        value={t.tracks}
        options={[
          { id: 1, label: tr("rail.single") },
          { id: 2, label: tr("rail.double") },
        ]}
        onChange={(tracks) => set((x) => withTrackCount(x, tracks, view.connections))}
      />
      {t.tracks === 2 && t.use === "running" && tv && (
        <SingleStretches t={t} length={tv.length_m} set={set} />
      )}
      {tv && <StructureSpans t={t} length={tv.length_m} set={set} />}
      {t.tracks === 2 && tv && (
        <button
          type="button"
          className="self-start rounded border border-slate-300 px-2 py-1 hover:bg-slate-50"
          title={tr("rail.edit.makeSinglesHelp")}
          onClick={() => a.doubleToSingles(t.id)}
        >
          {tr("rail.edit.makeSingles")}
        </button>
      )}
      <Segmented
        label={tr("rail.level")}
        value={t.level}
        options={levelOpts(tr)}
        onChange={(level) => set((x) => ({ ...x, level }))}
      />
      {(["start", "end"] as const).map((which) => {
        // Which station tracks an end joins: chosen here, so a track that joins the wrong ones need not be
        // drawn again (Syria test, Hama).
        const at = which === "start" ? t.start : t.end;
        if (at?.type !== "station") return null;
        const mine = [...at.tracks].sort((p, q) => p - q).join();
        // An end that joins fewer or more station tracks than the track has is joined to none of them (B073):
        // offered the right ones even when only one fits.
        const wrong = at.tracks.length !== t.tracks;
        const opts = view.connections.filter(
          (c) =>
            c.anchor.type === "station" &&
            c.anchor.station === at.station &&
            c.anchor.end === at.end &&
            c.anchor.tracks.length === t.tracks &&
            (!c.used ||
              [...c.anchor.tracks].sort((p, q) => p - q).join() === mine ||
              (wrong && c.anchor.tracks.some((k) => at.tracks.includes(k)))),
        );
        if (opts.length < (wrong ? 1 : 2)) return null;
        const name = doc.stations.find((x) => x.id === at.station)?.name || tr("rail.under.station");
        const label = (ks: number[]) => {
          const n = [...ks].sort((p, q) => p - q).map((k) => k + 1);
          return tr(n.length > 1 ? "rail.under.tracks" : "rail.under.track", {
            station: name,
            a: n[0]!,
            b: n[n.length - 1]!,
          });
        };
        return (
          <Row key={which} label={tr(which === "start" ? "rail.startJoins" : "rail.endJoins")}>
            <select
              value={mine}
              onChange={(e) => {
                const c = opts.find(
                  (o) =>
                    o.anchor.type === "station" &&
                    [...o.anchor.tracks].sort((p, q) => p - q).join() === e.target.value,
                );
                if (c) set((x) => (which === "start" ? { ...x, start: c.anchor } : { ...x, end: c.anchor }));
              }}
              className={input}
            >
              {wrong && (
                <option value={mine} disabled>
                  {label(at.tracks)}
                </option>
              )}
              {opts.map((o) =>
                o.anchor.type === "station" ? (
                  <option key={o.index} value={[...o.anchor.tracks].sort((p, q) => p - q).join()}>
                    {label(o.anchor.tracks)}
                  </option>
                ) : null,
              )}
            </select>
          </Row>
        );
      })}
      <Row label={tr("rail.electrification")}>
        <select
          value={t.power}
          onChange={(e) => set((x) => ({ ...x, power: e.target.value as Power }))}
          className={input}
        >
          {POWER.map((o) => (
            <option key={o.id} value={o.id}>
              {tr(o.label)}
            </option>
          ))}
        </select>
      </Row>
      <Row label={tr("rail.bed")}>
        <select
          value={t.bed}
          onChange={(e) => set((x) => ({ ...x, bed: e.target.value as Track["bed"] }))}
          className={input}
        >
          <option value="auto">{tr("rail.power.auto")}</option>
          <option value="ballast">{tr("rail.bed.ballast")}</option>
          <option value="embedded">{tr("rail.bed.embedded")}</option>
        </select>
      </Row>
      {tv?.levels.some((z) => z.level === "underground" || z.level === "underground2") && (
        <Row label={tr("rail.tunnel")}>
          <select
            aria-label={tr("rail.tunnel")}
            value={t.tunnel ?? "auto"}
            onChange={(e) => set((x) => ({ ...x, tunnel: e.target.value as TunnelMethod }))}
            className={input}
          >
            {TUNNEL_OPTS.map((o) => (
              <option key={o} value={o}>
                {tr(`rail.tunnel.${o}`)}
              </option>
            ))}
          </select>
        </Row>
      )}
      {tv?.levels.some((z) => z.level === "elevated" || z.level === "elevated2") && (
        <Row label={tr("rail.structure")}>
          <select
            aria-label={tr("rail.structure")}
            value={t.structure ?? "auto"}
            onChange={(e) => set((x) => ({ ...x, structure: e.target.value as Structure }))}
            className={input}
          >
            {STRUCTURE_OPTS.map((o) => (
              <option key={o} value={o}>
                {tr(`rail.structure.${o}`)}
              </option>
            ))}
          </select>
        </Row>
      )}
      <Construction t={t} set={set} />
      {!t.existing_track && tv?.levels.some((z) => z.level !== "street") && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={!!t.existing}
            onChange={(e) => set((x) => ({ ...x, existing: e.target.checked || undefined }))}
          />
          <span>
            {tr("rail.existingStructure")}
            <span className="block text-xs text-slate-600">{tr("rail.existingStructureHint")}</span>
          </span>
        </label>
      )}
      {!t.existing_track && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={!!t.renews_existing}
            onChange={(e) => set((x) => ({ ...x, renews_existing: e.target.checked || undefined }))}
          />
          <span>
            {tr("rail.renewsExisting")}
            <span className="block text-xs text-slate-600">{tr("rail.renewsExistingHint")}</span>
          </span>
        </label>
      )}
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1"
          checked={!!t.land}
          onChange={(e) => set((x) => ({ ...x, land: e.target.checked || undefined }))}
        />
        <span>
          {tr("rail.landToBuy")}
          <span className="block text-xs text-slate-600">{tr("rail.landToBuyHint")}</span>
        </span>
      </label>
      <Segmented<TrackUse>
        label={tr("rail.use")}
        value={t.use}
        options={[
          { id: "running", label: tr("rail.running") },
          { id: "storage", label: tr("rail.storage") },
        ]}
        onChange={(use) => set((x) => ({ ...x, use }))}
      />
      {t.use === "storage" && (
        <Row label={tr("rail.storageRole")}>
          <select
            aria-label={tr("rail.storageRole")}
            value={t.storage_role ?? ""}
            onChange={(e) =>
              set((x) => ({ ...x, storage_role: (e.target.value || null) as StorageRole | null }))
            }
            className={input}
          >
            <option value="">{tr("rail.storageRole.auto")}</option>
            {STORAGE_ROLES.map((o) => (
              <option key={o} value={o}>
                {tr(`rail.storageRole.${o}`)}
              </option>
            ))}
          </select>
        </Row>
      )}
      {t.use === "storage" && <YardControl track={t} doc={doc} view={view} setDoc={a.setDoc} />}
      {pi && sel?.pi !== undefined && (
        <div className="flex flex-col gap-2 rounded border border-amber-300 bg-amber-50 p-2">
          <b>{tr("rail.pointN", { n: sel.pi + 1 })}</b>
          <Segmented
            label={tr("rail.pointLevel")}
            value={pi.level ?? t.level}
            options={levelOpts(tr)}
            onChange={(level) =>
              set((x) => ({ ...x, points: x.points.map((q, i) => (i === sel.pi ? { ...q, level } : q)) }))
            }
          />
          <Row label={tr("rail.radiusEmpty")}>
            <input
              type="number"
              aria-label={tr("rail.curveRadius")}
              value={pi.radius_m ?? ""}
              min={0}
              onChange={(e) => {
                const v = e.target.value === "" ? null : Math.max(1, Number(e.target.value));
                set((x) => ({
                  ...x,
                  points: x.points.map((q, i) => (i === sel.pi ? { ...q, radius_m: v } : q)),
                }));
              }}
              className="w-20 rounded border border-slate-300 px-1 py-0.5 text-end"
            />
          </Row>
          <Row label={tr("rail.transitionEmpty")}>
            <input
              type="number"
              aria-label={tr("rail.transition")}
              value={pi.transition_m ?? ""}
              min={0}
              onChange={(e) => {
                const v = e.target.value === "" ? null : Math.max(0, Number(e.target.value));
                set((x) => ({
                  ...x,
                  points: x.points.map((q, i) => (i === sel.pi ? { ...q, transition_m: v } : q)),
                }));
              }}
              className="w-20 rounded border border-slate-300 px-1 py-0.5 text-end"
            />
          </Row>
          <button
            type="button"
            className="rounded border border-red-300 px-2 py-1 text-red-700"
            onClick={() => {
              set((x) => ({ ...x, points: x.points.filter((_, i) => i !== sel.pi) }));
              a.select({ id: t.id });
            }}
          >
            {tr("rail.removePoint")}
          </button>
        </div>
      )}
      {tv && tv.curves.length > 0 && (
        <table className="w-full text-xs">
          <thead className="text-slate-500">
            <tr>
              <th className="text-start">{tr("rail.curve")}</th>
              <th className="text-end">R</th>
              <th className="text-end">{tr("rail.transition")}</th>
              <th className="text-end">{tr("rail.cant")}</th>
              <th className="text-end">{tr("rail.speed")}</th>
            </tr>
          </thead>
          <tbody>
            {tv.curves.map((c, i) => (
              <tr
                key={i}
                className={c.pi !== null ? "cursor-pointer hover:bg-slate-100" : ""}
                onClick={() => c.pi !== null && a.select({ id: t.id, pi: c.pi })}
                style={{ color: c.radius_m < view.params.min_radius_m ? COLORS.error : undefined }}
              >
                <td>
                  {c.pi !== null
                    ? tr("rail.pointN", { n: c.pi + 1 })
                    : VERTEX[c.kind]
                      ? tr(VERTEX[c.kind]!)
                      : c.kind}
                </td>
                <td className="text-end font-mono">{Math.round(c.radius_m)} m</td>
                <td className="text-end font-mono">{Math.round(c.transition_m)} m</td>
                <td className="text-end font-mono">{Math.round(c.cant_mm)} mm</td>
                <td className="text-end font-mono">{Math.round(c.speed_kmh)} km/h</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {tv?.elevation ? (
        <ElevationProfile e={tv.elevation} />
      ) : (
        tv?.level_profile && tv.ramps.length > 0 && <LevelProfile pts={tv.level_profile} />
      )}
      {tv && tv.ramps.length > 0 && (
        <ul className="text-xs text-slate-600">
          {tv.ramps.map((r, i) => (
            <li key={i}>
              {tr("rail.ramp", {
                from: tr(LEVEL_LABEL[r.from]),
                to: tr(LEVEL_LABEL[r.to]),
                dh: r.dh_m.toFixed(1),
                length: fmtM(r.length_m),
              })}
              {r.gradient_permille !== undefined && ` · ${r.gradient_permille.toFixed(1)} ‰`}
            </li>
          ))}
        </ul>
      )}
      <AcceptFindings
        key={`accept-${t.id}`}
        doc={doc}
        issues={view.issues.filter((i) => i.ref_id === t.id)}
        setDoc={a.setDoc}
      />
      <button
        type="button"
        className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
        onClick={() => a.selectConnected(t.id)}
      >
        {tr("rail.selectConnected")}
      </button>
      <button
        type="button"
        className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
        onClick={() => a.joinEnds(t.id)}
      >
        {tr("rail.joinEnds")}
      </button>
      <p className="text-xs text-slate-500">{tr("rail.trackHint")}</p>
      <Notes key={t.id} value={t.note} onChange={(note) => set((x) => ({ ...x, note }))} />
      <Remove what={tr("rail.deleteTrack")} onClick={() => a.remove(t.id)} />
    </Section>
  );
}

/**
 * Purpose: a track's vertical profile from its levels and ramps, relative to street level, while there are
 * no terrain heights: where the ramps are and how they climb.
 */
function LevelProfile({ pts }: { pts: [number, number][] }) {
  const { t } = useI18n();
  if (pts.length < 2) return null;
  const len = pts[pts.length - 1]![0] || 1;
  const hs = pts.map((p) => p[1]);
  const lo = Math.min(0, ...hs);
  const hi = Math.max(0, ...hs, lo + 1);
  const W = 260;
  const H = 70;
  const y = (h: number) => (H - 4 - ((h - lo) / (hi - lo)) * (H - 8)).toFixed(1);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${((p[0] / len) * W).toFixed(1)},${y(p[1])}`).join(" ");
  return (
    <div className="space-y-1">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-[70px] w-full rounded bg-slate-50"
        role="img"
        aria-label={t("rail.levelProfileAria")}
      >
        <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="#a16207" strokeWidth={1} strokeDasharray="3 2" />
        <path d={d} fill="none" stroke="var(--diagram-ink, #1e293b)" strokeWidth={1.5} />
      </svg>
      <p className="text-[11px] text-slate-500">{t("rail.levelProfileNote")}</p>
    </div>
  );
}

/**
 * Purpose: a track's vertical profile from the terrain: the ground and the rail top along the track,
 * with its height range and steepest gradient.
 */
function ElevationProfile({ e }: { e: TrackElevation }) {
  const { t } = useI18n();
  const pts = e.profile;
  if (pts.length < 2) return null;
  const len = pts[pts.length - 1]![0] || 1;
  const zs = pts.flatMap((p) => [p[1], p[2]]);
  const lo = Math.min(...zs);
  const hi = Math.max(...zs, lo + 1);
  const W = 260;
  const H = 70;
  const line = (k: 1 | 2) =>
    pts
      .map(
        (p, i) =>
          `${i ? "L" : "M"}${((p[0] / len) * W).toFixed(1)},${(H - ((p[k] - lo) / (hi - lo)) * H).toFixed(1)}`,
      )
      .join(" ");
  const steep = Math.abs(e.steepest_permille);
  return (
    <div className="space-y-1">
      <p className="text-xs text-slate-600">
        {withNodes(
          t("rail.profileRange", {
            min: e.rail_min_m.toFixed(1),
            max: e.rail_max_m.toFixed(1),
            limit: e.max_permille,
          }),
          {
            steep: (
              <span className={steep > e.max_permille + 0.5 ? "font-semibold text-red-700" : undefined}>
                {steep.toFixed(1)} ‰
              </span>
            ),
          },
        )}
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-[70px] w-full rounded bg-slate-50"
        role="img"
        aria-label={t("rail.profileAria")}
      >
        <path d={line(1)} fill="none" stroke="#a16207" strokeWidth={1} strokeDasharray="3 2" />
        <path d={line(2)} fill="none" stroke="var(--diagram-ink, #1e293b)" strokeWidth={1.5} />
      </svg>
      <p className="text-[11px] text-slate-500">{t("rail.profileLegend")}</p>
    </div>
  );
}

/**
 * Purpose: the single-track stretches of a double track (a single-track bridge; B091): each with where it starts
 * and ends along the track, and a button to add one in the middle third.
 * Inputs: the track, its length (m) and the way to change it.
 */
function SingleStretches({
  t,
  length,
  set,
}: {
  t: Track;
  length: number;
  set: (f: (x: Track) => Track) => void;
}) {
  const { t: tr } = useI18n();
  const spans = t.single ?? [];
  const put = (k: number, v: [number, number] | null) =>
    set((x) => {
      const next = (x.single ?? []).flatMap((s, i) => (i !== k ? [s] : v ? [v] : []));
      const out: Track = { ...x, single: next };
      if (!next.length) delete out.single;
      return out;
    });
  const metres = (v: string) => Math.max(0, Math.min(length, Number(v) || 0));
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-slate-600">{tr("rail.single.title")}</span>
      {spans.map(([a, b], k) => (
        <div key={k} className="flex items-center gap-2">
          <label className="flex items-center gap-1">
            <span className="text-xs text-slate-600">{tr("rail.single.from")}</span>
            <input
              type="number"
              min={0}
              max={length}
              step={10}
              value={Math.round(a)}
              onChange={(e) => put(k, [metres(e.target.value), b])}
              className={`${input} w-24`}
            />
          </label>
          <label className="flex items-center gap-1">
            <span className="text-xs text-slate-600">{tr("rail.single.to")}</span>
            <input
              type="number"
              min={0}
              max={length}
              step={10}
              value={Math.round(b)}
              onChange={(e) => put(k, [a, metres(e.target.value)])}
              className={`${input} w-24`}
            />
          </label>
          <button
            type="button"
            className="rounded px-2 py-1 text-red-700 hover:bg-red-50"
            aria-label={tr("rail.single.remove")}
            title={tr("rail.single.remove")}
            onClick={() => put(k, null)}
          >
            ×
          </button>
        </div>
      ))}
      <button
        type="button"
        className="self-start rounded border border-slate-300 px-2 py-1 hover:bg-slate-50"
        onClick={() =>
          set((x) => ({
            ...x,
            single: [...(x.single ?? []), [Math.round(length / 3), Math.round((2 * length) / 3)]],
          }))
        }
      >
        {tr("rail.single.add")}
      </button>
      <span className="text-xs text-slate-600">{tr("rail.single.hint")}</span>
    </div>
  );
}

const SPAN_KINDS: { id: StructureSpan["kind"]; label: MessageKey }[] = [
  { id: "bridge", label: "rail.structure.bridge" },
  { id: "viaduct", label: "rail.structure.viaduct" },
  { id: "tunnel", label: "rail.structures.tunnel" },
];

/**
 * Purpose: the bridges, viaducts and tunnels on stretches of a track (B101): each with its type, where it starts
 * and ends along the track, and its rail top (empty: a straight grade between its ends), and a button to add a
 * bridge in the middle third.
 * Inputs: the track, its length (m) and the way to change it.
 */
function StructureSpans({
  t,
  length,
  set,
}: {
  t: Track;
  length: number;
  set: (f: (x: Track) => Track) => void;
}) {
  const { t: tr } = useI18n();
  const spans = t.structures ?? [];
  const put = (k: number, v: StructureSpan | null) =>
    set((x) => {
      const next = (x.structures ?? []).flatMap((s, i) => (i !== k ? [s] : v ? [v] : []));
      const out: Track = { ...x, structures: next };
      if (!next.length) delete out.structures;
      return out;
    });
  const metres = (v: string) => Math.max(0, Math.min(length, Number(v) || 0));
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-slate-600">{tr("rail.structures.title")}</span>
      {spans.map((x, k) => (
        <div key={k} className="flex flex-wrap items-center gap-2">
          <select
            aria-label={tr("rail.structures.kind")}
            value={x.kind}
            onChange={(e) => put(k, { ...x, kind: e.target.value as StructureSpan["kind"] })}
            className={input}
          >
            {SPAN_KINDS.map((o) => (
              <option key={o.id} value={o.id}>
                {tr(o.label)}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1">
            <span className="text-xs text-slate-600">{tr("rail.single.from")}</span>
            <input
              type="number"
              min={0}
              max={length}
              step={10}
              value={Math.round(x.from_m)}
              onChange={(e) => put(k, { ...x, from_m: metres(e.target.value) })}
              className={`${input} w-24`}
            />
          </label>
          <label className="flex items-center gap-1">
            <span className="text-xs text-slate-600">{tr("rail.single.to")}</span>
            <input
              type="number"
              min={0}
              max={length}
              step={10}
              value={Math.round(x.to_m)}
              onChange={(e) => put(k, { ...x, to_m: metres(e.target.value) })}
              className={`${input} w-24`}
            />
          </label>
          <label className="flex items-center gap-1">
            <span className="text-xs text-slate-600">{tr("rail.structures.railTop")}</span>
            <input
              type="number"
              step={0.1}
              placeholder={tr("rail.structures.straight")}
              value={x.rail_m ?? ""}
              onChange={(e) => {
                const v = e.target.value.trim();
                const rest: StructureSpan = { from_m: x.from_m, to_m: x.to_m, kind: x.kind };
                put(k, v === "" || !Number.isFinite(Number(v)) ? rest : { ...rest, rail_m: Number(v) });
              }}
              className={`${input} w-28`}
            />
          </label>
          <button
            type="button"
            className="rounded px-2 py-1 text-red-700 hover:bg-red-50"
            aria-label={tr("rail.structures.remove")}
            title={tr("rail.structures.remove")}
            onClick={() => put(k, null)}
          >
            ×
          </button>
        </div>
      ))}
      <button
        type="button"
        className="self-start rounded border border-slate-300 px-2 py-1 hover:bg-slate-50"
        onClick={() =>
          set((x) => ({
            ...x,
            structures: [
              ...(x.structures ?? []),
              { from_m: Math.round(length / 3), to_m: Math.round((2 * length) / 3), kind: "bridge" },
            ],
          }))
        }
      >
        {tr("rail.structures.add")}
      </button>
      <span className="text-xs text-slate-600">{tr("rail.structures.hint")}</span>
    </div>
  );
}

/**
 * Purpose: whether a track is built new or is an existing railway, and then whether the project keeps it (no
 * construction cost), renews it or upgrades it. An existing track lies on the existing line on purpose and its
 * tunnels, bridges and viaducts exist, so the checkboxes for those are not offered with it.
 */
function Construction({ t, set }: { t: Track; set: (f: (x: Track) => Track) => void }) {
  const { t: tr } = useI18n();
  const value = t.existing_track ?? "new";
  return (
    <div className="space-y-1">
      <span className="text-slate-700">{tr("rail.construction")}</span>
      <Segmented
        label={tr("rail.construction")}
        value={value}
        options={CONSTRUCTION.map((id) => ({ id, label: tr(`rail.construction.${id}`) }))}
        onChange={(v) => set((x) => ({ ...x, existing_track: v === "new" ? undefined : v }))}
      />
      <p className="text-xs text-slate-600">{tr(`rail.construction.${value}Hint`)}</p>
    </div>
  );
}
