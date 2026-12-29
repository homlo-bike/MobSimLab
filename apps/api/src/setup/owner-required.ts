import { type AppConfig, bootstrapOwnerSet } from "../config/env";
import type { Database } from "../db/database";

/**
 * Purpose: say why MobSimLab must not start (security review M1): the instance is in setup mode, has no active
 * Owner, and the operator has not named the first Owner. Such an instance can never be claimed, so it refuses to
 * start with a clear message instead of running with every sign-in refused.
 * Inputs: the config and the database. Output: the problem, or undefined when MobSimLab may start. The desktop
 * app's local mode is exempt: its single local Owner signs in without a provider.
 */
export async function missingOwnerProblem(
  config: Pick<AppConfig, "bootstrapOwnerEmail" | "bootstrapOwnerSubject" | "localLaunchKey">,
  db: Database,
): Promise<string | undefined> {
  if (config.localLaunchKey || bootstrapOwnerSet(config)) return undefined;
  const inst = await db.selectFrom("iam.instance").select("mode").executeTakeFirst();
  if (inst?.mode !== "setup") return undefined;
  const owner = await db
    .selectFrom("iam.user")
    .select("id")
    .where("instance_role", "=", "owner")
    .where("status", "=", "active")
    .executeTakeFirst();
  if (owner) return undefined;
  return (
    "MobSimLab refuses to start: the instance is in setup mode and nobody is named as its first Owner.\n" +
    " - Set MOBSIMLAB_BOOTSTRAP_OWNER_EMAIL (an e-mail the sign-in provider has verified) or\n" +
    "   MOBSIMLAB_BOOTSTRAP_OWNER_SUBJECT (the provider's user ID) in .env, then start MobSimLab again.\n" +
    "   Only that person can sign in and become Owner."
  );
}
