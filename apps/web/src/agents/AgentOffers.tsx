import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../i18n/i18n";
import { get, send } from "../session/api";
import { type SessionChoice, SessionProject, sessionProjectIds, sessionUnchosen } from "./SessionProject";

/** A row of `GET /api/agents/offers`. */
interface Offer {
  id: string;
  name: string;
  scopes: string[];
  expiresInDays: number;
  group: string | null;
  createdBy: { email: string | null; displayName: string | null };
}

/**
 * The agents an Admin set up for this person (ADR-0035, migration 0037), in Connected agents. Nothing acts until the
 * person accepts one: they choose the projects its session works in (their own projects only) or an account session,
 * and get its token once, here. Declining removes the offer.
 * Inputs: what to do with a new token (shown by the page as a new personal access token is) and after any answer.
 */
export function AgentOffers({
  csrfToken,
  run,
  onToken,
}: {
  csrfToken: string;
  run: (f: () => Promise<unknown>) => Promise<void>;
  onToken: (token: string) => Promise<void> | void;
}) {
  const { t } = useI18n();
  const [offers, setOffers] = useState<Offer[]>([]);
  // The offer being accepted, whose projects are being chosen.
  const [open, setOpen] = useState<string | null>(null);
  const [choice, setChoice] = useState<SessionChoice>([]);
  const load = useCallback(
    () => run(async () => setOffers((await get<{ offers?: Offer[] }>("/api/agents/offers")).offers ?? [])),
    [run],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (offers.length === 0) return null;

  return (
    <section aria-label={t("agentOffer.title")}>
      <h3 className="caps mb-2">{t("agentOffer.title")}</h3>
      <ul className="overflow-hidden rounded-xl border border-amber-300">
        {offers.map((o) => {
          const by = o.createdBy.displayName ?? o.createdBy.email ?? "?";
          return (
            <li
              key={o.id}
              className="space-y-2 border-b border-amber-200 bg-amber-50 px-4 py-3 last:border-b-0"
              data-testid="agent-offer"
            >
              <div className="flex flex-wrap items-center gap-2">
                <strong className="font-semibold">{o.name}</strong>
                <span className="text-slate-600">
                  {o.group
                    ? t("agentOffer.fromGroup", { who: by, group: o.group })
                    : t("agentOffer.from", { who: by })}
                </span>
                <button
                  type="button"
                  className="btn ms-auto"
                  aria-expanded={open === o.id}
                  onClick={() => {
                    setOpen(open === o.id ? null : o.id);
                    setChoice([]);
                  }}
                >
                  {t("agentOffer.accept")}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    void run(async () => {
                      await send("POST", `/api/agents/offers/${o.id}/decline`, csrfToken, {});
                      await load();
                    })
                  }
                >
                  {t("agentOffer.decline")}
                </button>
              </div>
              <div className="text-slate-600">
                {t("agentOffer.details", { scopes: o.scopes.join(", "), days: o.expiresInDays })}
              </div>
              {open === o.id && (
                <div className="space-y-2">
                  <SessionProject value={choice} onChange={setChoice} />
                  <button
                    type="button"
                    className="btn btn-pri"
                    disabled={sessionUnchosen(choice)}
                    onClick={() =>
                      void run(async () => {
                        const r = await send<{ token: string }>(
                          "POST",
                          `/api/agents/offers/${o.id}/accept`,
                          csrfToken,
                          { projectIds: sessionProjectIds(choice) },
                        );
                        setOpen(null);
                        await load();
                        await onToken(r.token);
                      })
                    }
                  >
                    {t("agentOffer.confirm")}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
