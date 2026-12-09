/**
 * English messages of Administration → API tokens (apps/web/src/admin/ApiTokensAdmin.tsx). Merged into each
 * language's dictionary; every language has its own file next to this one.
 */
export const apiTokensEn = {
  "apiTokens.tab": "API tokens",
  "apiTokens.intro":
    "API tokens let scripts call this instance's API. A token acts with your rights, limited to the permissions and projects you tick, and stops working when it expires, is revoked, or you are no longer an Owner or Admin.",
  "apiTokens.reference": "API reference",
  "apiTokens.new": "New API token",
  "apiTokens.permissions": "Permissions",
  "apiTokens.perm.projects:read": "Read projects",
  "apiTokens.perm.projects:write": "Edit projects",
  "apiTokens.perm.projects:manage": "Manage projects (create, members, sharing, delete)",
  "apiTokens.perm.agents:assign": "Manage and assign AI agents",
  "apiTokens.perm.users:manage": "Manage users",
  "apiTokens.perm.plugins:manage": "Manage plugins and map layers",
  "apiTokens.perm.audit:read": "Read the audit log",
  "apiTokens.projects": "Projects",
  "apiTokens.allProjects": "All projects I am a member of",
  "apiTokens.chosenProjects": "Only these projects",
  "apiTokens.allShort": "All",
  "apiTokens.expiresIn": "Expires after (days)",
  "apiTokens.create": "Make token",
  "apiTokens.none": "No API tokens yet.",
  "apiTokens.col.madeBy": "Made by",
  "apiTokens.col.expires": "Expires",
  "apiTokens.col.lastUsed": "Last used",
  "apiTokens.col.state": "State",
  "apiTokens.never": "Never",
  "apiTokens.state.live": "Active",
  "apiTokens.state.expired": "Expired",
  "apiTokens.state.revoked": "Revoked",
  "apiTokens.state.maker_lost": "Maker is no longer an admin",
  "apiTokens.revoke": "Revoke",
  "apiTokens.confirmRevoke": "Revoke {name}? Scripts using it stop working at once.",
};

/** A language's API token messages: every key of the English ones. */
export type ApiTokensMessages = Record<keyof typeof apiTokensEn, string>;
