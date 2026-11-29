import { Inject, Injectable, Logger } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import { CredentialVault } from "../config/credential-vault";
import { IOM_DTM_KEY_PLACE } from "../config/credentials-at-rest";
import { DATABASE, type Database } from "../db/database";
import { IOM_DTM_PLUGIN, pluginsOff } from "../plugins/instance-off";
import type { ProjectActor } from "../projects/projects.service";
import {
  type DtmCountry,
  DtmError,
  type DtmFigure,
  type DtmOperation,
  type DtmQuery,
  figures,
  IomDtmClient,
} from "./iom-dtm.client";

/** IOM's terms for DTM data, shown to Admins and with the figures. */
export const IOM_DTM_TERMS_URL = "https://dtm.iom.int/terms-and-conditions";

/** What the Admin screen shows about the DTM key. The key itself is never sent back. */
export interface IomDtmStatus {
  configured: boolean;
  /** Last four characters of the key, so an Admin can tell which key is saved. */
  keyEnd: string | null;
  savedAt: string | null;
  savedBy: string | null;
  termsUrl: string;
}

/** What a fetch returns: IOM's rows summed per area and date, and when they were fetched. */
export interface IomDtmFigures {
  query: DtmQuery;
  fetchedAt: string;
  figures: DtmFigure[];
}

/** How long the API keeps the key in memory between calls; saving or removing it clears this at once. */
const KEY_CACHE_MS = 30_000;
/** How long the country and operation lists are reused; IOM changes them rarely. */
const LIST_CACHE_MS = 6 * 3600_000;
/** How long a fetched set of figures is reused, so a planner paging through a country does not ask IOM again. */
const FIGURES_CACHE_MS = 15 * 60_000;
const FIGURES_CACHE_SIZE = 20;

/**
 * IOM DTM displacement figures (bundled plugin `org.mobsimlab.iom-dtm`): an Admin saves the DTM API subscription
 * key, stored encrypted (config/credential-vault.ts); members fetch figures through the API, which keeps the key on
 * the server. Figures are kept in memory for a short while and not stored.
 */
@Injectable()
export class IomDtmService {
  private readonly log = new Logger("IomDtm");
  private cachedKey: { key: string | null; at: number } | null = null;
  private lists: { countries?: { at: number; v: DtmCountry[] }; operations?: { at: number; v: DtmOperation[] } } =
    {};
  private readonly recent = new Map<string, { at: number; v: IomDtmFigures }>();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly client: IomDtmClient,
    private readonly vault: CredentialVault,
  ) {}

  /** Purpose: the key's status for the Admin screen. */
  async status(): Promise<IomDtmStatus> {
    const r = await this.db
      .selectFrom("iam.instance as i")
      .leftJoin("iam.user as u", "u.id", "i.iom_dtm_key_saved_by")
      .select(["i.iom_dtm_api_key", "i.iom_dtm_key_saved_at", "u.display_name", "u.email"])
      .executeTakeFirstOrThrow();
    const set = r.iom_dtm_api_key !== null;
    return {
      configured: set,
      keyEnd: set ? (this.open(r.iom_dtm_api_key!)?.slice(-4) ?? null) : null,
      savedAt: set ? (r.iom_dtm_key_saved_at?.toISOString() ?? null) : null,
      savedBy: set ? (r.display_name ?? r.email ?? null) : null,
      termsUrl: IOM_DTM_TERMS_URL,
    };
  }

  /** Purpose: whether members can fetch figures now (a key is saved and the plugin is not turned off). */
  async available(): Promise<boolean> {
    if ((await pluginsOff(this.db)).has(IOM_DTM_PLUGIN)) return false;
    return (await this.key()) !== null;
  }

  /**
   * Purpose: save the DTM key after checking that IOM accepts it. Admins and Owners.
   * Side effects: audit `instance.iom_dtm_key_set` (with the key's last four characters, never the key).
   */
  async setKey(actor: ProjectActor, apiKey: string): Promise<IomDtmStatus> {
    // A key IOM refuses is not saved; the error names no key.
    await this.client.countries(apiKey);
    await this.db.transaction().execute(async (tx) => {
      const before = await tx
        .selectFrom("iam.instance")
        .select("iom_dtm_api_key")
        .forUpdate()
        .executeTakeFirstOrThrow();
      const now = new Date();
      await tx
        .updateTable("iam.instance")
        .set({
          iom_dtm_api_key: this.vault.encrypt(apiKey, IOM_DTM_KEY_PLACE),
          iom_dtm_key_saved_at: now,
          iom_dtm_key_saved_by: actor.userId,
          updated_at: now,
        })
        .execute();
      await this.audit.append(
        {
          action: "instance.iom_dtm_key_set",
          objectType: "instance",
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          before: { configured: before.iom_dtm_api_key !== null },
          after: { configured: true, keyEnd: apiKey.slice(-4) },
        },
        tx,
      );
    });
    this.forget();
    return this.status();
  }

  /** Purpose: remove the DTM key; fetching stops at once. Side effects: audit `instance.iom_dtm_key_removed`. */
  async removeKey(actor: ProjectActor): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const before = await tx
        .selectFrom("iam.instance")
        .select("iom_dtm_api_key")
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (before.iom_dtm_api_key === null) return;
      await tx
        .updateTable("iam.instance")
        .set({
          iom_dtm_api_key: null,
          iom_dtm_key_saved_at: null,
          iom_dtm_key_saved_by: null,
          updated_at: new Date(),
        })
        .execute();
      await this.audit.append(
        {
          action: "instance.iom_dtm_key_removed",
          objectType: "instance",
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          before: { configured: true },
          after: { configured: false },
        },
        tx,
      );
    });
    this.forget();
  }

  /** Purpose: the countries DTM has data for, by name. */
  async countries(): Promise<DtmCountry[]> {
    const key = await this.usableKey();
    const hit = this.lists.countries;
    if (hit && Date.now() - hit.at < LIST_CACHE_MS) return hit.v;
    const v = (await this.client.countries(key)).sort((a, b) => a.name.localeCompare(b.name));
    this.lists.countries = { at: Date.now(), v };
    return v;
  }

  /** Purpose: DTM's operations (crises), active first, then by name. */
  async operations(): Promise<DtmOperation[]> {
    const key = await this.usableKey();
    const hit = this.lists.operations;
    if (hit && Date.now() - hit.at < LIST_CACHE_MS) return hit.v;
    const v = (await this.client.operations(key)).sort(
      (a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name),
    );
    this.lists.operations = { at: Date.now(), v };
    return v;
  }

  /** Purpose: IDPs per area and reporting date for one country at one admin level. */
  async figures(q: DtmQuery): Promise<IomDtmFigures> {
    const key = await this.usableKey();
    const id = JSON.stringify([q.level, q.country, q.operation ?? "", q.from ?? "", q.to ?? ""]);
    const hit = this.recent.get(id);
    if (hit && Date.now() - hit.at < FIGURES_CACHE_MS) return hit.v;
    const rows = await this.client.displacement(key, q);
    const v: IomDtmFigures = { query: q, fetchedAt: new Date().toISOString(), figures: figures(rows, q.level) };
    this.recent.delete(id);
    this.recent.set(id, { at: Date.now(), v });
    while (this.recent.size > FIGURES_CACHE_SIZE) this.recent.delete(this.recent.keys().next().value!);
    return v;
  }

  private forget(): void {
    this.cachedKey = null;
    this.lists = {};
    this.recent.clear();
  }

  /** The saved key, or a 404 DtmError when there is none or the plugin is turned off. */
  private async usableKey(): Promise<string> {
    if ((await pluginsOff(this.db)).has(IOM_DTM_PLUGIN))
      throw new DtmError("IOM DTM data is turned off on this MobSimLab", 404);
    const key = await this.key();
    if (!key) throw new DtmError("IOM DTM data is not set up on this MobSimLab; an Admin saves the API key", 404);
    return key;
  }

  private async key(): Promise<string | null> {
    if (this.cachedKey && Date.now() - this.cachedKey.at < KEY_CACHE_MS) return this.cachedKey.key;
    const r = await this.db.selectFrom("iam.instance").select("iom_dtm_api_key").executeTakeFirstOrThrow();
    const key = r.iom_dtm_api_key ? this.open(r.iom_dtm_api_key) : null;
    this.cachedKey = { key, at: Date.now() };
    return key;
  }

  /** The stored key in plain text, or null (logged, never shown) when it cannot be read. */
  private open(stored: string): string | null {
    try {
      return this.vault.decrypt(stored, IOM_DTM_KEY_PLACE);
    } catch {
      this.log.warn(
        "the saved IOM DTM key cannot be read with this MobSimLab's master key; an Admin should save it again",
      );
      return null;
    }
  }
}
