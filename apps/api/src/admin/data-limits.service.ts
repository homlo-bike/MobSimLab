import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import {
  DATA_LIMIT_KEYS,
  DATA_LIMITS,
  type DataLimitKey,
  type DataLimitOverrides,
  currentDataLimitOverrides,
  dataLimits,
  envDataLimits,
  setDataLimitOverrides,
} from "../config/data-limits";
import { DATABASE, type Database } from "../db/database";
import type { AdminActor } from "./users.service";

/** How often the Admin's values are read again, ms: another API process may have changed them. */
const REFRESH_MS = 60_000;

/** One limit as Administration → Data limits shows it. */
export interface DataLimitStatus {
  key: DataLimitKey;
  unit: "km2" | "MB";
  /** The value in force. */
  value: number;
  /** The server default: the environment variable's value, else the built-in default. */
  serverDefault: number;
  /** The environment variable the server default comes from. */
  env: string;
  /** Whether an Admin's value is in force. */
  overridden: boolean;
  min: number;
  max: number;
}

/**
 * The data limits an Owner or Admin changes while the server runs (migration 0053, config/data-limits.ts): loads
 * them from the database at start and every minute, and saves a change with an audit record.
 */
@Injectable()
export class DataLimitsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("DataLimits");
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    for (const k of DATA_LIMIT_KEYS) {
      const d = DATA_LIMITS[k];
      const raw = process.env[d.env]?.trim();
      if (raw && envDataLimits({ [d.env]: raw })[k] !== Number(raw))
        this.log.warn(`${d.env}=${raw} is not a whole number from ${d.min} to ${d.max}; using ${d.default}`);
    }
    await this.load().catch((e: unknown) => this.log.warn(`data limits not loaded: ${(e as Error).message}`));
    this.timer = setInterval(() => void this.load().catch(() => undefined), REFRESH_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Purpose: read the Admin's values from the database and put them in force. */
  async load(): Promise<void> {
    const r = await this.db.selectFrom("iam.instance").select("data_limits").executeTakeFirst();
    setDataLimitOverrides(r?.data_limits ?? {});
  }

  /** Purpose: every limit with its value, server default and range. */
  status(): { limits: DataLimitStatus[] } {
    const now = dataLimits();
    const server = envDataLimits();
    const own = currentDataLimitOverrides();
    return {
      limits: DATA_LIMIT_KEYS.map((k) => ({
        key: k,
        unit: DATA_LIMITS[k].unit,
        value: now[k],
        serverDefault: server[k],
        env: DATA_LIMITS[k].env,
        overridden: own[k] !== undefined,
        min: DATA_LIMITS[k].min,
        max: DATA_LIMITS[k].max,
      })),
    };
  }

  /**
   * Purpose: save the Admin's values (checked by the controller): each key given replaces the server default,
   * null puts the server default back, a key left out stays as it is.
   * Side effects: the new values hold at once; an audit record names who changed what, from what to what.
   */
  async set(actor: AdminActor, change: Partial<Record<DataLimitKey, number | null>>) {
    await this.db.transaction().execute(async (tx) => {
      const row = await tx
        .selectFrom("iam.instance")
        .select("data_limits")
        .forUpdate()
        .executeTakeFirstOrThrow();
      setDataLimitOverrides(row.data_limits);
      const before = currentDataLimitOverrides();
      const after: DataLimitOverrides = { ...before };
      for (const k of DATA_LIMIT_KEYS) {
        const v = change[k];
        if (v === null) delete after[k];
        else if (v !== undefined) after[k] = v;
      }
      await tx
        .updateTable("iam.instance")
        .set({ data_limits: JSON.stringify(after), updated_at: new Date() })
        .execute();
      await this.audit.append(
        {
          action: "instance.data_limits_updated",
          objectType: "instance",
          actorId: actor.userId,
          actorIpHash: actor.ipHash,
          requestId: actor.requestId,
          before,
          after,
        },
        tx,
      );
      setDataLimitOverrides(after);
    });
    return this.status();
  }
}
