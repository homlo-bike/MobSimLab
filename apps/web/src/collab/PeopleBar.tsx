import { useState } from "react";
import { useI18n } from "../i18n/i18n";
import { anchorOf, Popover } from "../shell/Popover";
import { Avatar } from "../shell/UserMenu";
import { type AgentLabel, type Peer, peerColor } from "./live";

/** Pictures shown in the top bar before the rest are counted in "+N" (as Figma and FigJam do). */
export const SHOWN = 3;

/** One person in the project, however many windows they have it open in, or an agent working for a person. */
export interface Person {
  /** The person's user id, or the agent's peer id (`agent:…`). */
  key: string;
  userId: string;
  name: string | null;
  picture: string | null;
  /** Their windows, the one they used last first. */
  windows: Peer[];
  /** Set for an agent: its client's name and the tool it called last. */
  agent?: AgentLabel;
}

/**
 * Purpose: the people in a project, one entry per person: the newest arrival first, each with their windows (the
 * last one that moved first). The caller's own windows are left out; an agent, the caller's own too, is an entry
 * of its own.
 */
export function peopleOf(peers: readonly Peer[], me: string | null): Person[] {
  const people = new Map<string, Person>();
  // `peers` is in the order they joined or last moved, oldest first.
  for (const p of [...peers].reverse()) {
    if (p.userId === me && !p.agent) continue;
    const key = p.agent ? p.id : p.userId;
    const person = people.get(key);
    if (person) person.windows.push(p);
    else
      people.set(key, {
        key,
        userId: p.userId,
        name: p.name,
        picture: p.picture,
        windows: [p],
        ...(p.agent ? { agent: p.agent } : {}),
      });
  }
  return [...people.values()];
}

/**
 * The others who have the project open, in the top bar: up to three overlapping pictures (initials without one),
 * each ringed in the colour of the person's outline on the map, then "+N" for the rest. Any of them opens the list
 * of everyone with where they are (tab, tool, the object they have selected). Nothing shows while nobody else is
 * there.
 * A person or agent in the list takes the page to where they work (their tab and tool, and the map to their
 * selection or the place the agent's tool works on).
 * Inputs: the people, the project (for their pictures), `place`, which says where a window is in words, and
 * `onGo`, which takes the page to a window's place.
 */
export function PeopleBar({
  people,
  projectId,
  place,
  onGo,
}: {
  people: readonly Person[];
  projectId: string;
  place: (p: Peer) => { where: string; selected: string | null };
  onGo?: (p: Peer) => void;
}) {
  const { t } = useI18n();
  const [at, setAt] = useState<ReturnType<typeof anchorOf> | null>(null);
  if (people.length === 0) return null;
  const pictureOf = (userId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/people/${encodeURIComponent(userId)}/picture`;
  const nameOf = (p: Person) =>
    p.agent
      ? t("live.agentFor", { client: p.agent.client, name: p.name || t("save.someone") })
      : p.name || t("save.someone");
  const shown = people.slice(0, SHOWN);
  const more = people.length - shown.length;
  const label = t("live.people", { count: people.length });
  return (
    <>
      <button
        type="button"
        className="flex h-10 items-center rounded-full px-1 hover:bg-slate-100"
        aria-label={`${label}: ${people.map(nameOf).join(", ")}`}
        title={people.map(nameOf).join(", ")}
        aria-haspopup="dialog"
        aria-expanded={Boolean(at)}
        data-testid="people-bar"
        onClick={(e) => setAt(at ? null : anchorOf(e.currentTarget))}
      >
        {shown.map((p, i) => (
          <span
            key={p.key}
            className={`rounded-full ring-2 ring-white ${i > 0 ? "-ms-2" : ""}`}
            style={{ zIndex: SHOWN - i }}
          >
            <span className="block rounded-full p-[2px]" style={{ backgroundColor: peerColor(p.key) }}>
              <Avatar
                name={nameOf(p)}
                picture={p.picture}
                src={pictureOf(p.userId)}
                className="h-7 w-7 text-[11px]"
              />
            </span>
          </span>
        ))}
        {more > 0 && (
          <span
            className="-ms-2 flex h-8 min-w-8 items-center justify-center rounded-full bg-slate-200 px-1.5 text-xs font-semibold text-slate-800 ring-2 ring-white"
            aria-hidden="true"
          >
            +{more}
          </span>
        )}
      </button>
      {at && (
        <Popover at={at} align="right" label={t("live.title")} onClose={() => setAt(null)}>
          <div className="max-h-[70vh] w-[min(22rem,calc(100vw-2rem))] overflow-auto overscroll-contain">
            <div className="px-3 pt-2 pb-1 font-semibold">
              {t("live.title")} · {people.length}
            </div>
            <ul className="m-0 flex list-none flex-col p-0 pb-1" data-testid="people-list">
              {people.map((p) => (
                <li key={p.key}>
                  {(() => {
                    const go = onGo ? p.windows.find((w) => w.where) : undefined;
                    const body = (
                      <>
                        <span
                          className="mt-0.5 rounded-full p-[2px]"
                          style={{ backgroundColor: peerColor(p.key) }}
                        >
                          <Avatar
                            name={nameOf(p)}
                            picture={p.picture}
                            src={pictureOf(p.userId)}
                            className="h-8 w-8 text-xs"
                          />
                        </span>
                        <span className="min-w-0 flex-1 text-sm break-words">
                          <span className="block font-medium">{nameOf(p)}</span>
                          {p.agent && (
                            <span className="block text-xs text-slate-500">
                              {t("live.agentTool", { tool: p.agent.tool })}
                            </span>
                          )}
                          {p.windows.map((w) => {
                            const { where, selected } = place(w);
                            return (
                              <span key={w.id} className="block text-xs text-slate-600">
                                {where}
                                {selected && (
                                  <span className="block text-slate-500">
                                    {t("live.selected", { object: selected })}
                                  </span>
                                )}
                              </span>
                            );
                          })}
                        </span>
                      </>
                    );
                    return go ? (
                      <button
                        type="button"
                        className="flex w-full items-start gap-2.5 px-3 py-1.5 text-start hover:bg-slate-100"
                        title={t("live.goTo", { name: nameOf(p) })}
                        data-testid="people-go"
                        onClick={() => {
                          setAt(null);
                          onGo?.(go);
                        }}
                      >
                        {body}
                      </button>
                    ) : (
                      <div className="flex items-start gap-2.5 px-3 py-1.5">{body}</div>
                    );
                  })()}
                </li>
              ))}
            </ul>
          </div>
        </Popover>
      )}
    </>
  );
}
