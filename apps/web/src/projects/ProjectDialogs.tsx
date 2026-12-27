import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { type AreaEstimate, type AreaPolygon, areaEstimator, megabytes } from "../features/area/api";
import { AreaOutline } from "../features/area/AreaOutline";
import { ChoiceCard, PolygonList } from "../features/area/AreaSection";
import { formatInt, useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { Dialog } from "../shell/Dialog";
import { lazyNamed, LoadingScreen } from "../shell/lazy";
import { LinkIcon } from "../shell/icons";
import { initials } from "../shell/UserMenu";
import { download } from "../features/schematic/export";
import {
  type Member,
  type MemberSuggestion,
  type Mode,
  type Project,
  type ProjectRole,
  type ProjectsApi,
  RAIL_MODES,
  STREET_MODES,
} from "./api";
import { engineErrorText } from "../i18n/engine";
import type { PreferencesDoc } from "../workspace/preferences";
import {
  FETCHED_IDS,
  type FetchedId,
  type SavedDataId,
  saveOptions,
  type UpdateTarget,
  updateTarget,
} from "../workspace/savedFiles";

/** An error line under a form. */
function ErrorLine({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
    >
      {error}
    </p>
  );
}

/** The area map window loads with MapLibre only when it is opened, so the home page does not download the map. */
const AreaWindow = lazyNamed(() => import("../features/area/AreaWindow"), "AreaWindow");

const message = (e: unknown) => engineErrorText(e);
const label = "mt-4 mb-1.5 block font-semibold";

/** Purpose: toggle chips for the modes a project plans to use, street and rail grouped. */
export function ModePicker({ value, onChange }: { value: string[]; onChange: (m: string[]) => void }) {
  const { t } = useI18n();
  const flip = (m: Mode) => onChange(value.includes(m) ? value.filter((x) => x !== m) : [...value, m]);
  const group = (title: MessageKey, modes: readonly Mode[]) => (
    <div className="mt-2">
      <div className="mb-1 text-xs text-slate-500">{t(title)}</div>
      <div className="flex flex-wrap gap-2">
        {modes.map((m) => (
          <button
            key={m}
            type="button"
            className="chip min-h-11"
            aria-pressed={value.includes(m)}
            onClick={() => flip(m)}
          >
            {t(`mode.${m}` as MessageKey)}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <div>
      {group("mode.street", STREET_MODES)}
      {group("mode.rail", RAIL_MODES)}
    </div>
  );
}

/**
 * New project dialog: name, start empty or from a copy, the modes to plan for, and the area: one that follows what
 * is drawn (the default for an empty project), the copied project's own (the default for a copy), or one drawn now.
 */
export function NewProjectDialog({
  api,
  projects,
  onCreated,
  onClose,
}: {
  api: ProjectsApi;
  projects: Project[];
  onCreated: (p: Project) => void;
  onClose: () => void;
}) {
  const { t, tn } = useI18n();
  const [name, setName] = useState("");
  const [from, setFrom] = useState<"empty" | "copy">("empty");
  const [source, setSource] = useState(projects[0]?.id ?? "");
  const [modes, setModes] = useState<string[]>(["bus", "tram"]);
  const [polygons, setPolygons] = useState<AreaPolygon[]>([]);
  // Where the area comes from: worked out from what is drawn, the copied project's, or drawn now (Homlo, 24 Dec 2026).
  const [areaFrom, setAreaFrom] = useState<"auto" | "keep" | "draw">("auto");
  const pickFrom = (f: "empty" | "copy") => {
    setFrom(f);
    // Each start has its own first choice; a drawn area stays chosen.
    setAreaFrom((a) => (a === "draw" ? a : f === "copy" ? "keep" : "auto"));
  };
  // Whether to download the area's map data (else the tools read OpenStreetMap live), as chosen in the area window.
  // Off unless the planner ticks it: a new project reads map data live (Homlo, 24 Dec 2026).
  const [download, setDownload] = useState(false);
  // A project created whose area could not be saved: pressing Create again saves the area only.
  const [created, setCreated] = useState<Project | null>(null);
  const [areaOpen, setAreaOpen] = useState(false);
  const [areaEst, setAreaEst] = useState<AreaEstimate | null>(null);
  const estimate = useMemo(() => api.estimateArea ?? areaEstimator(""), [api]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // An area drawn now needs its polygons; the others need nothing here.
    if (areaFrom === "draw" && !polygons.length) return;
    setBusy(true);
    setError(null);
    // The polygons name the area.
    const areaName = polygons
      .map((r) => r.name)
      .join(", ")
      .slice(0, 200);
    let p = created;
    try {
      if (!p) {
        if (from === "copy" && source) {
          p = await api.duplicate(source, name.trim());
          if (areaFrom === "draw" && areaName) p = await api.update(p.id, { areaName });
        } else {
          p = await api.create({ name: name.trim(), areaName: areaName || null, modes });
        }
      }
    } catch (err) {
      setError(message(err));
      setBusy(false);
      return;
    }
    // The polygons become the project area and its map data is downloaded in the background (unless the planner
    // chose to read it live); or the area follows the drawing from now on; a copy keeps its own. The project exists
    // already, so a refused area is said here and Create tries again.
    try {
      const area = api.area(p.id);
      if (areaFrom === "draw") await area.set(polygons, download);
      else if (areaFrom === "auto") await area.setMode?.("auto");
      onCreated(p);
    } catch (err) {
      setCreated(p);
      setError(t("new.areaFailed", { reason: message(err) }));
      setBusy(false);
    }
  };
  // Closed after the project was made but its area was refused: it is opened anyway, as it exists.
  const close = () => (created ? onCreated(created) : onClose());
  const opt = (on: boolean) =>
    `flex min-h-11 w-full items-start gap-3 rounded-xl border-[1.5px] px-3.5 py-3 text-start ${on ? "border-blue-700 bg-blue-50" : "border-slate-200 bg-white hover:bg-slate-50"}`;
  const dot = (on: boolean) =>
    `mt-0.5 h-5 w-5 shrink-0 rounded-full ${on ? "border-[6px] border-blue-700" : "border-2 border-slate-400"}`;
  return (
    <Dialog
      title={t("new.title")}
      onClose={close}
      footer={
        <>
          <button type="button" className="btn" onClick={close}>
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            form="new-project"
            className="btn btn-pri"
            disabled={busy || !name.trim() || (areaFrom === "draw" && !polygons.length)}
            aria-describedby={areaFrom === "draw" && !polygons.length ? "np-area-needed" : undefined}
          >
            {t("new.create")}
          </button>
        </>
      }
    >
      <form id="new-project" onSubmit={(e) => void submit(e)}>
        <label className={label} htmlFor="np-name">
          {t("new.name")}
        </label>
        <div className="field">
          <input
            id="np-name"
            data-autofocus
            required
            maxLength={200}
            value={name}
            disabled={!!created}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className={label} id="np-from">
          {t("new.startFrom")}
        </div>
        <div role="radiogroup" aria-labelledby="np-from" className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            role="radio"
            aria-checked={from === "empty"}
            className={opt(from === "empty")}
            onClick={() => pickFrom("empty")}
          >
            <span className={dot(from === "empty")} />
            <span>
              <b className="block">{t("new.empty")}</b>
              <span className="text-[13px] text-slate-500">{t("new.emptyHint")}</span>
            </span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={from === "copy"}
            disabled={projects.length === 0}
            className={`${opt(from === "copy")} disabled:opacity-50`}
            onClick={() => pickFrom("copy")}
          >
            <span className={dot(from === "copy")} />
            <span>
              <b className="block">{t("new.copy")}</b>
              <span className="text-[13px] text-slate-500">{t("new.copyHint")}</span>
            </span>
          </button>
        </div>
        {from === "copy" ? (
          <>
            <label className={label} htmlFor="np-source">
              {t("new.copyWhich")}
            </label>
            <div className="field">
              <select id="np-source" value={source} onChange={(e) => setSource(e.target.value)}>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </>
        ) : (
          <>
            <div className={label}>{t("new.modes")}</div>
            <ModePicker value={modes} onChange={setModes} />
            <p className="mt-1.5 text-xs text-slate-500">{t("new.modesNote")}</p>
          </>
        )}
        <div className={label} id="np-area">
          {t("area.title")}
        </div>
        <div role="radiogroup" aria-labelledby="np-area" className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {from === "copy" ? (
            <ChoiceCard
              on={areaFrom === "keep"}
              title={t("aw.mode.keep")}
              help={t("aw.mode.keepHelp")}
              disabled={busy || !!created}
              onPick={() => setAreaFrom("keep")}
            />
          ) : (
            <ChoiceCard
              on={areaFrom === "auto"}
              title={t("aw.mode.auto")}
              help={t("aw.mode.autoHelp")}
              disabled={busy || !!created}
              onPick={() => setAreaFrom("auto")}
            />
          )}
          <ChoiceCard
            on={areaFrom === "draw"}
            title={t("aw.mode.drawNow")}
            help={t("aw.mode.drawNowHelp")}
            disabled={busy || !!created}
            onPick={() => setAreaFrom("draw")}
          />
        </div>
        {areaFrom === "draw" && (
          <div className="mt-2.5">
            {polygons.length === 0 ? (
              <>
                <button
                  type="button"
                  className="btn min-h-11 w-full justify-center"
                  disabled={busy}
                  onClick={() => setAreaOpen(true)}
                >
                  <span aria-hidden="true">▱ </span>
                  {t("aw.select")}
                </button>
                <p id="np-area-needed" className="mt-1.5 text-xs text-slate-500">
                  {t("aw.selectHint")} {t("new.areaNeeded")}
                </p>
              </>
            ) : (
              <div className="flex gap-3 rounded-xl border border-slate-200 p-3">
                <AreaOutline polygons={polygons} label={t("aw.outline")} />
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-sm">
                    <b>{tn("aw.count", polygons.length)}</b>
                    {areaEst && (
                      <>
                        {" "}
                        · {formatInt(areaEst.areaKm2)} km² ·{" "}
                        {download
                          ? t("aw.download", { mb: formatInt(megabytes(areaEst.bytes)) })
                          : t("aw.liveOnly")}
                      </>
                    )}
                  </p>
                  <div className="mt-1 max-h-28 overflow-y-auto">
                    <PolygonList polygons={polygons} />
                  </div>
                  <button
                    type="button"
                    className="btn mt-2 min-h-10"
                    disabled={busy}
                    onClick={() => setAreaOpen(true)}
                  >
                    {t("aw.change")}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        <ErrorLine error={error} />
      </form>
      {areaOpen && (
        <LoadingScreen>
          <AreaWindow
            initial={polygons}
            initialDownload={download}
            estimate={estimate}
            onSave={async (next, dl) => {
              setPolygons(next);
              setDownload(dl);
              setAreaOpen(false);
              setAreaEst(await estimate(next).catch(() => null));
            }}
            onClose={() => setAreaOpen(false)}
          />
        </LoadingScreen>
      )}
    </Dialog>
  );
}

/** Rename dialog. */
export function RenameDialog({
  api,
  project,
  onDone,
  onClose,
}: {
  api: ProjectsApi;
  project: Project;
  onDone: (p: Project) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(project.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      onDone(await api.update(project.id, { name: name.trim() }));
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={t("rename.title")}
      onClose={onClose}
      width="max-w-md"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            form="rename"
            className="btn btn-pri"
            disabled={busy || !name.trim() || name.trim() === project.name}
          >
            {t("rename.save")}
          </button>
        </>
      }
    >
      <form id="rename" onSubmit={(e) => void submit(e)}>
        <label className={label} htmlFor="rn-name">
          {t("new.name")}
        </label>
        <div className="field">
          <input
            id="rn-name"
            data-autofocus
            required
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <ErrorLine error={error} />
      </form>
    </Dialog>
  );
}

type GrantRole = Exclude<ProjectRole, "owner">;
const GRANTS: GrantRole[] = ["editor", "commenter", "viewer"];

/**
 * Share and manage access (mockup "Share and manage access"): invite by e-mail with a role, change or remove
 * people's access, and who can open the project: only the people with access, or anyone signed in (public,
 * read-only). Making it public first shows the OpenStreetMap licence notice. Non-owners see who has access,
 * read-only, and can leave.
 */
export function ShareDialog({
  api,
  project,
  meId,
  focus,
  onChanged,
  onLeft,
  onClose,
}: {
  api: ProjectsApi;
  project: Project;
  meId: string;
  focus: "invite" | "access";
  onChanged: (p: Project) => void;
  onLeft: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const owner = project.myRole === "owner";
  const [members, setMembers] = useState<Member[] | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<GrantRole>("editor");
  // People to suggest while the Owner types a name or e-mail, and the one highlighted with the arrow keys.
  const [suggested, setSuggested] = useState<MemberSuggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    const q = email.trim();
    if (!owner || q.length < 2 || q === picked) {
      setSuggested([]);
      return;
    }
    let live = true;
    const timer = window.setTimeout(() => {
      api.memberSuggestions(project.id, q).then(
        (people) => {
          if (!live) return;
          setSuggested(people);
          setActive(-1);
        },
        () => live && setSuggested([]),
      );
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [api, project.id, email, owner, picked]);
  const pick = (p: MemberSuggestion) => {
    setEmail(p.email);
    setPicked(p.email);
    setSuggested([]);
  };
  const [error, setError] = useState<string | null>(null);
  const [visibility, setVisibility] = useState(project.visibility);
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api.members(project.id).then(setMembers, (e: unknown) => setError(message(e)));
  }, [api, project.id]);
  const act = async (f: () => Promise<void>) => {
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(message(e));
    }
  };
  const invite = (e: FormEvent) => {
    e.preventDefault();
    void act(async () => {
      setMembers(await api.addMember(project.id, email.trim(), role));
      setEmail("");
      setPicked(null);
    });
  };
  const url = `${window.location.origin}/projects/${project.id}/simulator`;
  const roleSelect = (value: GrantRole, onChange: (r: GrantRole) => void, labelText: string) => (
    <select
      aria-label={labelText}
      className="min-h-11 rounded-[10px] border border-slate-300 bg-white px-3 font-medium"
      value={value}
      onChange={(e) => onChange(e.target.value as GrantRole)}
    >
      {GRANTS.map((r) => (
        <option key={r} value={r}>
          {t(`prole.${r}` as MessageKey)}
        </option>
      ))}
    </select>
  );
  return (
    <Dialog
      title={t("share.title", { name: project.name })}
      subtitle={t("share.rolesNote")}
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-pri" onClick={onClose}>
          {t("common.done")}
        </button>
      }
    >
      {owner && (
        <form className="mt-1 flex flex-wrap gap-2" onSubmit={invite}>
          <div className="field relative min-w-48 flex-1">
            <input
              type="email"
              required
              role="combobox"
              autoComplete="off"
              aria-autocomplete="list"
              aria-expanded={suggested.length > 0}
              aria-controls="share-suggestions"
              aria-activedescendant={active >= 0 ? `share-suggestion-${active}` : undefined}
              data-autofocus={focus === "invite" ? true : undefined}
              aria-label={t("share.invite")}
              placeholder={t("share.emailPlaceholder")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => {
                if (!suggested.length) return;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const n = suggested.length;
                  setActive((a) => (e.key === "ArrowDown" ? (a + 1) % n : (a - 1 + n) % n));
                } else if (e.key === "Enter" && active >= 0) {
                  e.preventDefault();
                  pick(suggested[active]!);
                } else if (e.key === "Escape") {
                  // Closes the list, not the dialog.
                  e.stopPropagation();
                  setSuggested([]);
                }
              }}
              onBlur={() => window.setTimeout(() => setSuggested([]), 150)}
            />
            {suggested.length > 0 && (
              <ul
                id="share-suggestions"
                role="listbox"
                aria-label={t("share.invite")}
                className="menu absolute start-0 top-full z-50 mt-1 w-full list-none"
              >
                {suggested.map((p, i) => (
                  <li
                    key={p.userId}
                    id={`share-suggestion-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className={`menu-item min-h-0 cursor-pointer py-1.5 ${i === active ? "bg-slate-100" : ""}`}
                    // Before the input loses focus, so the click lands.
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(p);
                    }}
                  >
                    <span className="avatar h-7 w-7 text-[11px]" aria-hidden="true">
                      {initials(p.displayName ?? p.email)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="bidi-name block truncate">{p.displayName ?? p.email}</span>
                      {p.displayName && (
                        <span className="block truncate text-xs font-normal text-slate-500">{p.email}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {roleSelect(role, setRole, t("share.inviteRole"))}
          <button type="submit" className="btn btn-pri" disabled={!email.trim()}>
            {t("share.inviteButton")}
          </button>
        </form>
      )}
      {owner && project.agentChatShared && (
        <p className="mt-2 text-sm text-slate-600" data-testid="share-chat-history">
          {t("agentChat.newMemberNote")}
        </p>
      )}
      <ErrorLine error={error} />
      <div className="caps mt-5 mb-1">{t("share.people")}</div>
      {!members && !error && <p className="py-3 text-sm text-slate-500">{t("common.loading")}</p>}
      <ul aria-label={t("share.people")} className="m-0 list-none p-0">
        {members?.map((m) => {
          const name = m.displayName ?? m.email ?? "?";
          const self = m.userId === meId;
          return (
            <li
              key={m.userId}
              className="flex min-h-15 items-center gap-3 border-b border-slate-200 py-2 last:border-b-0"
            >
              <span className="avatar">{initials(name)}</span>
              <div className="min-w-0 flex-1">
                <b className="block truncate font-semibold">
                  {name}
                  {self && ` (${t("share.you")})`}
                </b>
                {m.email && m.email !== name && (
                  <span className="block truncate text-[13px] text-slate-500">{m.email}</span>
                )}
              </div>
              {m.role === "owner" || !owner ? (
                <span className="text-sm font-semibold">{t(`prole.${m.role}` as MessageKey)}</span>
              ) : (
                <>
                  {roleSelect(
                    m.role,
                    (r) => void act(async () => setMembers(await api.setRole(project.id, m.userId, r))),
                    t("share.roleOf", { name }),
                  )}
                  <button
                    type="button"
                    className="icon-btn text-red-700"
                    aria-label={t("share.remove", { name })}
                    onClick={() =>
                      void act(async () => {
                        await api.removeMember(project.id, m.userId);
                        setMembers((ms) => ms?.filter((x) => x.userId !== m.userId) ?? null);
                      })
                    }
                  >
                    ×
                  </button>
                </>
              )}
              {self && !owner && (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    void act(async () => {
                      await api.removeMember(project.id, m.userId);
                      onLeft();
                    })
                  }
                >
                  {t("share.leave")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-3 rounded-xl border border-slate-200 px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <LinkIcon />
          <div className="min-w-40 flex-1">
            <b className="block">{t("share.visibility")}</b>
            <span className="text-xs text-slate-500">
              {visibility === "public" ? t("share.public") : t("share.private")}
            </span>
          </div>
          {owner && visibility === "private" && !confirming && (
            <button type="button" className="btn" onClick={() => setConfirming(true)}>
              {t("share.makePublic")}
            </button>
          )}
          {owner && visibility === "public" && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                void act(async () => {
                  const p = await api.setVisibility(project.id, "private");
                  setVisibility(p.visibility);
                  onChanged(p);
                })
              }
            >
              {t("share.makePrivate")}
            </button>
          )}
          {visibility === "public" && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                void navigator.clipboard?.writeText(url).then(
                  () => setCopied(true),
                  () => setCopied(false),
                )
              }
            >
              {copied ? t("share.copied") : t("share.copyLink")}
            </button>
          )}
        </div>
        {confirming && visibility === "private" && (
          <div
            role="group"
            aria-label={t("share.licenceTitle")}
            className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-950"
          >
            <b className="block">{t("share.licenceTitle")}</b>
            <p className="mt-1 mb-2.5">{t("share.licenceNote")}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-pri"
                onClick={() =>
                  void act(async () => {
                    const p = await api.setVisibility(project.id, "public");
                    setVisibility(p.visibility);
                    setConfirming(false);
                    onChanged(p);
                  })
                }
              >
                {t("share.confirmPublic")}
              </button>
              <button type="button" className="btn" onClick={() => setConfirming(false)}>
                {t("common.cancel")}
              </button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Delete confirmation (mockup "Delete confirmation"): offers archive instead, and needs the name typed. */
/**
 * Save a project as a `.mslab` file (ADR-0021): with or without its saved simulation runs, and with or without
 * the map data of its area for the static viewer.
 */
export function SaveMslabDialog({
  api,
  project,
  onClose,
}: {
  api: ProjectsApi;
  project: Project;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [runs, setRuns] = useState(false);
  const [map, setMap] = useState(false);
  const [results, setResults] = useState(true);
  const [vehicles, setVehicles] = useState(true);
  const [comments, setComments] = useState(true);
  const [history, setHistory] = useState(true);
  // The downloaded data: in or out as a whole here, kind by kind in Project preferences.
  const [fetched, setFetched] = useState(true);
  const [kinds, setKinds] = useState<Partial<Record<FetchedId, boolean>>>({});
  // The choices start from Project preferences → Saved project files.
  useEffect(() => {
    if (typeof api.drawings !== "function") return;
    let live = true;
    api.drawings(project.id).then(
      (d) => {
        if (!live) return;
        const o = saveOptions((d.preferences?.doc ?? null) as PreferencesDoc | null);
        setRuns(o.runs);
        setMap(o.map);
        setResults(o.results);
        setVehicles(o.vehicles);
        setComments(o.comments);
        setHistory(o.history);
        setKinds(o.fetched);
        setFetched(FETCHED_IDS.some((id) => o.fetched[id]));
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [api, project.id]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The save under way: the app stops waiting for it when the dialog closes (Cancel); a new save replaces it.
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  // The server makes the file first and the app waits for it, so a failure (OpenStreetMap unavailable while the
  // map data is made) keeps the dialog open with the reason instead of ending in a cancelled download. The
  // finished file is then downloaded by the browser itself.
  const save = async () => {
    setError(null);
    setSaving(true);
    const abort = new AbortController();
    pending.current = abort;
    try {
      const url = api.mslabUrl(project.id, runs, map, {
        results,
        vehicles,
        comments,
        history,
        // Ticked here while every kind is off in the preferences: all of it.
        fetched: !fetched
          ? Object.fromEntries(FETCHED_IDS.map((id) => [id, false]))
          : FETCHED_IDS.some((id) => kinds[id])
            ? kinds
            : {},
      });
      const ready = await api.prepareMslab(url, abort.signal);
      if ("blob" in ready) download(ready.blob, ready.name);
      else {
        const a = document.createElement("a");
        a.href = ready.url;
        a.download = "";
        document.body.append(a);
        a.click();
        a.remove();
      }
      onClose();
    } catch (e) {
      if (abort.signal.aborted) return;
      setError(t("mslab.saveFailed", { reason: message(e) }));
    } finally {
      if (pending.current === abort) pending.current = null;
      if (!abort.signal.aborted) setSaving(false);
    }
  };
  const box = (checked: boolean, set: (v: boolean) => void, label: MessageKey, first = false) => (
    <label className={`${first ? "mt-4" : "mt-3"} flex items-start gap-2 text-sm`}>
      <input
        type="checkbox"
        className="mt-0.5"
        data-autofocus={first || undefined}
        checked={checked}
        onChange={(e) => set(e.target.checked)}
      />
      <span>{t(label)}</span>
    </label>
  );
  return (
    <Dialog
      title={t("menu.saveMslab")}
      // While the file is made, only Cancel stops it: a stray click beside the dialog or Escape does not throw
      // away a save that can take minutes.
      onClose={saving ? () => {} : onClose}
      width="max-w-md"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn btn-pri" disabled={saving} onClick={() => void save()}>
            {saving ? t("mslab.saving") : t("mslab.save")}
          </button>
        </>
      }
    >
      <p className="m-0 text-sm text-slate-600">{t("mslab.body")}</p>
      {box(runs, setRuns, "mslab.runs", true)}
      {box(results, setResults, "mslab.results")}
      {box(vehicles, setVehicles, "mslab.vehicles")}
      {box(comments, setComments, "mslab.comments")}
      {box(history, setHistory, "mslab.history")}
      {box(fetched, setFetched, "mslab.fetched")}
      {box(map, setMap, "mslab.map")}
      <p className="mt-4 mb-0 text-xs text-slate-500">{t("mslab.fromPrefs")}</p>
      {saving && (
        <p role="status" className="mt-3 mb-0 text-sm text-slate-600">
          {t("mslab.saving")}
        </p>
      )}
      <ErrorLine error={error} />
    </Dialog>
  );
}

/**
 * After a `.mslab` file is opened: the downloadable data the file did not bring. Nothing is downloaded here; each
 * Download button opens the new project where that download is started.
 */
export function MissingDataDialog({
  project,
  missing,
  onDownload,
  onClose,
}: {
  project: Project;
  missing: readonly SavedDataId[];
  onDownload: (target: UpdateTarget) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog
      title={t("missingData.title")}
      onClose={onClose}
      width="max-w-md"
      footer={
        <button type="button" className="btn" onClick={onClose}>
          {t("missingData.later")}
        </button>
      }
    >
      <p className="m-0 text-sm text-slate-600">{t("missingData.body", { name: project.name })}</p>
      <ul className="mt-3 mb-0 list-none space-y-2 p-0">
        {missing.map((id) => {
          const target = updateTarget(id);
          const name = t(`savedFiles.${id}` as MessageKey);
          return (
            <li key={id} className="flex items-center gap-3 text-sm">
              <span className="flex-1">{name}</span>
              {target && (
                <button
                  type="button"
                  className="btn min-h-8"
                  aria-label={t("missingData.downloadOf", { name })}
                  onClick={() => onDownload(target)}
                >
                  {t("missingData.download")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

export function DeleteDialog({
  api,
  project,
  onDeleted,
  onArchived,
  onClose,
}: {
  api: ProjectsApi;
  project: Project;
  onDeleted: () => void;
  onArchived: (p: Project) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim() === project.name.trim();
  const others = project.memberCount - 1;
  const run = async (f: () => Promise<void>) => {
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <Dialog
      title={t("delete.title", { name: project.name })}
      subtitle={others > 0 ? t("delete.sharedNote", { count: others }) : t("delete.note")}
      onClose={onClose}
      width="max-w-lg"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={!matches}
            onClick={() =>
              void run(async () => {
                await api.remove(project.id, typed);
                onDeleted();
              })
            }
          >
            {t("delete.confirm")}
          </button>
        </>
      }
    >
      <p className="text-sm text-slate-700">{t("delete.bin")}</p>
      {!project.archivedAt && (
        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
          <b>{t("delete.archiveInstead")}</b>
          <p className="mt-0.5 mb-2.5 text-xs text-slate-600">{t("delete.archiveNote")}</p>
          <button
            type="button"
            className="btn w-full"
            onClick={() => void run(async () => onArchived(await api.archive(project.id, true)))}
          >
            {t("delete.archiveButton")}
          </button>
        </div>
      )}
      <label htmlFor="dl-name" className={label}>
        {t("delete.typeName")}
      </label>
      <div className="field">
        <input
          id="dl-name"
          data-autofocus
          autoCapitalize="off"
          autoComplete="off"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      </div>
      <ErrorLine error={error} />
    </Dialog>
  );
}
