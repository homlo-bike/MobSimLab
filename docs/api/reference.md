# MobSimLab REST API reference

<!-- Generated from the code by apps/api/test/openapi.test.ts (UPDATE_API_DOCS=1). Do not edit by hand. -->

How to sign in, send changes and read errors: [README.md](README.md). The same reference as OpenAPI 3.1:
[openapi.json](openapi.json), also served by every instance at `/api/openapi.json`.

- [Administration: API tokens](#administration-api-tokens)
- [Administration: users](#administration-users)
- [AI agents](#ai-agents)
- [AI agents: chat](#ai-agents-chat)
- [AI agents: OAuth](#ai-agents-oauth)
- [Basemaps and map layers](#basemaps-and-map-layers)
- [Calendar](#calendar)
- [Comments](#comments)
- [Economy and benefits](#economy-and-benefits)
- [Health](#health)
- [Logs](#logs)
- [Map data](#map-data)
- [Map data imports](#map-data-imports)
- [Places](#places)
- [Plugins](#plugins)
- [Population](#population)
- [Project area](#project-area)
- [Project files](#project-files)
- [Projects](#projects)
- [Reference](#reference)
- [Saved results](#saved-results)
- [Schematic](#schematic)
- [Setup](#setup)
- [Sign-in and account](#sign-in-and-account)
- [Simulation runs](#simulation-runs)
- [Street photos](#street-photos)
- [Terrain](#terrain)

## Administration: API tokens

Tokens for scripts that call this API, made by Owners and Admins.

### `GET /api/admin/api-tokens`

List API tokens

Every token of the instance, newest first, whoever made it. The tokens themselves are never shown again.

Who may call it: Owners and Admins, signed in (never with an API token).

Answer `200` (application/json): `{ tokens, permissions, defaultDays, maxDays }`.

### `POST /api/admin/api-tokens`

Make an API token

`projects` is `"all"` (every project you are a member of) or the ids of chosen projects you are a member of. The token acts with your rights, capped by its permissions. `expiresInDays` defaults to 90 and is at most 365.

Who may call it: Owners and Admins, signed in (never with an API token).

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `name` | string | yes |  |
| `permissions` | "projects:read" \\| "projects:write" \\| "projects:manage" \\| "agents:assign" \\| "users:manage" \\| "plugins:manage" \\| "audit:read"[] | yes |  |
| `projects` | "all" \\| string[] | yes |  |
| `expiresInDays` | integer | no |  |

Answer `201` (application/json): `{ token, row }`. The token is shown only in this answer.

### `DELETE /api/admin/api-tokens/{id}`

Revoke an API token

Scripts using it are refused from their next request.

Who may call it: Owners and Admins, signed in (never with an API token).

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

## Administration: users

Users, sign-up rules, group mappings and the audit log.

### `GET /api/admin/audit`

Page through the audit log, newest first, and verify its chain

Query: `before` (sequence number), `limit` (max 200).

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `before` | query | integer | no |  |
| `limit` | query | integer | no |  |

Answer `200` (application/json): Records and `brokenAt` (null if intact).

### `GET /api/admin/data-limits`

The data limits: the value in force, the server default and the allowed range of each

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `PUT /api/admin/data-limits`

Change data limits

Body: some limits by key, each a whole number within its range or null for the server default. Takes effect at once. Audited.

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `osmMaxAreaKm2` | integer \\| null | no |  |
| `osmPbfMaxMb` | integer \\| null | no |  |
| `areaMaxMb` | integer \\| null | no |  |
| `demMaxAreaKm2` | integer \\| null | no |  |
| `demUploadMaxMb` | integer \\| null | no |  |
| `populationMaxAreaKm2` | integer \\| null | no |  |
| `populationUploadMb` | integer \\| null | no |  |
| `mslabMaxMb` | integer \\| null | no |  |

Answer `200` (application/json): OK.

### `GET /api/admin/group-mappings`

List group mappings

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `POST /api/admin/group-mappings`

Map a sign-in provider group to a role

Only an Owner may map a group to Admin.

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `group` | string | yes |  |
| `role` | "admin" \\| "user" \\| "viewer" \\| "restricted" | yes |  |
| `issuer` | string \\| null | no |  |

Answer `201` (application/json): OK.

### `DELETE /api/admin/group-mappings/{id}`

Remove a group mapping

Users keep their current role until their next sign-in.

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/admin/registration`

The auto-registration rules

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `PUT /api/admin/registration`

Set the auto-registration rules

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `autoRegistration` | boolean | yes |  |
| `defaultRole` | "user" \\| "viewer" | yes |  |
| `allowedEmailDomains` | string[] | yes |  |
| `allowedGroups` | string[] | yes |  |

Answer `200` (application/json): OK.

### `GET /api/admin/users`

List users

Query: `status` (pending, active, deleted), `q` (search text).

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `status` | query | "pending" \\| "active" \\| "deleted" | no |  |
| `q` | query | string | no |  |

Answer `200` (application/json): OK.

### `PATCH /api/admin/users/{id}`

Change a user's role, or pin it against group mappings

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `role` | "owner" \\| "admin" \\| "user" \\| "viewer" \\| "restricted" | no |  |
| `roleOverride` | boolean | no |  |

Answer `200` (application/json): OK.

### `DELETE /api/admin/users/{id}`

Delete a user or reject a pending one

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `reason` | string | no |  |

Answer `200` (application/json): OK.

### `POST /api/admin/users/{id}/approve`

Approve a pending user

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `role` | "owner" \\| "admin" \\| "user" \\| "viewer" \\| "restricted" | no |  |

Answer `200` (application/json): OK.

## AI agents

The agent endpoint, agent connections, tokens, changes and proposals.

### `GET /api/agents/activity`

What the user's agents did since `?after=` (an activity id), for the message console

Without `after` it lists nothing and gives the latest id, so the console shows only what happens from then on.

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `after` | query | string | no |  |

Answer `200` (application/json): OK.

### `GET /api/agents/admin/assignments`

The agents Admins set up, with how people answered

Admins.

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `POST /api/agents/admin/assignments`

Set up an agent for one person or a group

Admins. Exactly one of `userId` and `group`. No token is made: each person accepts it in Connected agents.

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `name` | string | yes |  |
| `scopes` | "project:read" \\| "analysis:run" \\| "scenario:write" \\| "simulation:run" \\| "project:write"[] | yes |  |
| `expiresInDays` | integer | yes |  |
| `userId` | string \\| null | yes |  |
| `group` | string \\| null | yes |  |

Answer `201` (application/json): OK.

### `GET /api/agents/admin/connections`

Every connected agent of the instance and the person it belongs to

Admins.

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `DELETE /api/agents/admin/connections/{id}`

Disconnect anyone's agent or revoke anyone's agent token

Admins. Takes effect on its next call.

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/agents/admin/groups`

Group names to pick from when setting up an agent for a group

Admins.

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `POST /api/agents/changes/{session}/undo`

Undo every change of one session of an agent

With `force`, also undoes parts someone saved since. With conflicts and no force nothing is undone.

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `session` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `force` | boolean | no |  |

Answer `200` (application/json): `{ undone, conflicts }`.

### `GET /api/agents/clients`

The registered OAuth clients with their live connection counts (Admins)

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `DELETE /api/agents/clients/{id}`

Delete a registered OAuth client no live connection uses (Admins)

409 while one does.

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/agents/connections`

The user's connected agents and tokens, with their last actions

Who may call it: Owners, Admins and Users.

Answer `200` (application/json): OK.

### `DELETE /api/agents/connections/{id}`

Disconnect an agent or revoke a token

Takes effect on its next call.

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `PATCH /api/agents/connections/{id}`

Rename one of the user's connected agents or tokens

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `name` | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/agents/connections/{id}/changes`

The sessions of changes one of the user's connections made, newest first, for undo

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/agents/connections/{id}/settings`

What one of the user's connections may do

Which projects it may use and how, its daily run limits, and what it ran in the last 24 hours.

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `PUT /api/agents/connections/{id}/settings`

Set what one of the user's connections may do

Access is write, read or none, a limit null for none.

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `defaultAccess` | "write" \\| "propose" \\| "read" \\| "none" | yes |  |
| `projects` | object[] | yes |  |
| `runsPerDay` | integer \\| null | yes |  |
| `computeMinutesPerDay` | integer \\| null | yes |  |
| `teams` | string[] | no |  |
| `model` | string \\| null | no |  |

Answer `200` (application/json): OK.

### `GET /api/agents/info`

Scopes with labels and the MCP endpoint URL to paste into an AI app

Who may call it: Owners, Admins and Users.

Answer `200` (application/json): OK.

### `GET /api/agents/offers`

The agents Admins set up for the caller that wait for their answer

Who may call it: Owners, Admins and Users.

Answer `200` (application/json): `{ offers }`.

### `POST /api/agents/offers/{id}/accept`

Accept an agent an Admin set up

`projectIds` are the projects its session works in, or null for an account session.

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `projectIds` | string[] \\| null | yes |  |

Answer `201` (application/json): The personal access token, shown once, as for `POST /api/agents/tokens`.

### `POST /api/agents/offers/{id}/decline`

Decline an agent an Admin set up

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/agents/proposals`

The user's open proposals from agents, with what each changes

Who may call it: Owners, Admins and Users.

Answer `200` (application/json): OK.

### `POST /api/agents/proposals/{id}/accept`

Accept a proposal: its parts are saved as the user's change

A part saved since the agent started from it gets only the agent's changes, merged onto it. When the agent and the later saves changed the same places, nothing is saved and `conflicts` names them.

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): `{ saved, conflicts }`.

### `POST /api/agents/proposals/{id}/reject`

Reject a proposal

Nothing is saved.

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/agents/scenarios`

The user's scenarios (agent-made ones carry `origin: agent` and the client name)

Who may call it: Owners, Admins and Users.

Answer `200` (application/json): OK.

### `GET /api/agents/scenarios/{id}`

One scenario with its routed lines and validation findings, for the map

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `DELETE /api/agents/scenarios/{id}`

Delete one of the user's scenarios

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/agents/scenarios/{id}/coverage`

The walk coverage and catchment layer of a scenario

Query: `minutes` (default 15).

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `minutes` | query | string | no |  |

Answer `200` (application/json): OK.

### `GET /api/agents/settings`

Agent settings of the instance (Admins)

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `PUT /api/agents/settings`

Switch Dynamic Client Registration on or off

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `dynamicRegistration` | boolean | yes |  |

Answer `200` (application/json): OK.

### `POST /api/agents/tokens`

Create a personal access token

The token is shown once.

Who may call it: Owners, Admins and Users.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `name` | string | yes |  |
| `scopes` | "project:read" \\| "analysis:run" \\| "scenario:write" \\| "simulation:run" \\| "project:write"[] | yes |  |
| `expiresInDays` | integer | yes |  |
| `projectIds` | string[] \\| null | yes |  |

Answer `201` (application/json): OK.

### `GET /mcp`

The MCP endpoint for AI agents

POST one MCP JSON-RPC message. GET and DELETE answer 405 (stateless). The tools are listed in docs/user/ai-agents.md.

Needs an agent access token (Bearer).

Answer `200` (application/json): OK.

### `POST /mcp`

The MCP endpoint for AI agents

POST one MCP JSON-RPC message. GET and DELETE answer 405 (stateless). The tools are listed in docs/user/ai-agents.md.

Needs an agent access token (Bearer).

Answer `201` (application/json): OK.

### `DELETE /mcp`

The MCP endpoint for AI agents

POST one MCP JSON-RPC message. GET and DELETE answer 405 (stateless). The tools are listed in docs/user/ai-agents.md.

Needs an agent access token (Bearer).

Answer `200` (application/json): OK.

## AI agents: chat

The agents chat of a project: the shared tab and each person's private tabs with their agents.

### `GET /api/projects/{id}/agent-chat`

The agents chat the caller sees in a project

Oldest first, at most 200 messages. Query: `after` a message id for newer ones only, `before` a message id for older ones, `since` a time for messages edited or deleted since then (`changes`).

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `after` | query | string | no |  |
| `before` | query | string | no |  |
| `since` | query | string | no |  |

Answer `200` (application/json): `{ messages, hasOlder, changes, now, agents, participants, shared, canShare, canWriteShared, canUseAgents, summary }`; `summary` is the shared tab's running summary or null, `agentSummaries` the own summary of each of the caller's agent sessions by id.

### `POST /api/projects/{id}/agent-chat`

Write in the shared tab or to one of the caller's agent sessions

At most 20 messages a minute per person in a project (429).

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `text` | string | yes |  |
| `to` | string \\| null | no |  |
| `mentions` | object | no |  |

Answer `201` (application/json): `{ message }`.

### `PATCH /api/projects/{id}/agent-chat/{messageId}`

Edit one of the caller's own messages

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `messageId` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `text` | string | yes |  |

Answer `200` (application/json): `{ message }`.

### `DELETE /api/projects/{id}/agent-chat/{messageId}`

Delete one of the caller's own messages

A project Owner may delete any message of a chat open to everyone.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `messageId` | path | string | yes |  |

Answer `200` (application/json): `{ deleted }`, the message id.

### `POST /api/projects/{id}/agent-chat/clear`

Delete a chat history

`own`: the caller's private tabs with their agents, and their All tab while the project has not opened it to everyone. `shared`: the All tab the project opened to everyone (project Owners). Their summaries go too. Other people's private tabs are never touched.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `chat` | "own" \\| "shared" | yes |  |

Answer `201` (application/json): `{ deleted }`, the number of messages deleted.

### `PUT /api/projects/{id}/agent-chat/keep`

Choose how long the project keeps its agents chat

Project Owners. `days`: 30, 90, 180 or 365, or null to keep messages for good. Older messages are deleted for good in every tab, at once and then hourly; the running summaries stay.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `days` | 30 \\| 90 \\| 180 \\| 365 \\| null | yes |  |

Answer `200` (application/json): `{ keepDays }`.

### `PUT /api/projects/{id}/agent-chat/shared`

Open the shared tab to every member and their agents, or close it

Project Owners.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `shared` | boolean | yes |  |

Answer `200` (application/json): `{ shared }`.

### `PUT /api/projects/{id}/agent-chat/summary`

Write the running summary of the shared tab

A short text standing for the older messages, which agents read instead of them. It keeps the messages it covers; the first summary covers up to the newest message. Needs the right to write in the shared tab.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `text` | string | yes |  |
| `agent` | string | no |  |

Answer `200` (application/json): `{ summary }`.

### `PUT /api/projects/{id}/agent-chat/summary-keeper`

Choose the agent that keeps the shared summary

Project Owners. Each one of the project's agent sessions, or null. The fallback keeps it while the keeper is gone or idle for 30 minutes; with neither available, no agent writes it. Only the agent keeping it writes the shared summary among the agents.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `keeper` | string \\| null | yes |  |
| `fallback` | string \\| null | yes |  |

Answer `200` (application/json): `{ summaryKeeper, summaryFallback }`.

## AI agents: OAuth

How AI apps connect: OAuth 2.1 metadata, registration, authorization and tokens.

### `GET /.well-known/oauth-authorization-server`

Authorization Server Metadata (RFC 8414)

Open to anyone.

Answer `200` (application/json): OK.

### `GET /.well-known/oauth-authorization-server/mcp`

Authorization Server Metadata (RFC 8414)

Open to anyone.

Answer `200` (application/json): OK.

### `GET /.well-known/oauth-protected-resource`

Protected Resource Metadata for `/mcp` (RFC 9728)

Open to anyone.

Answer `200` (application/json): OK.

### `GET /.well-known/oauth-protected-resource/mcp`

Protected Resource Metadata for `/mcp` (RFC 9728)

Open to anyone.

Answer `200` (application/json): OK.

### `GET /api/agents/consent/{id}`

What the consent page shows: client, requested permissions, and whether this user may consent

Who may call it: any signed-in user, Restricted users included.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/agents/consent/{id}`

The person's answer

Who may call it: any signed-in user, Restricted users included.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `approve` | boolean | yes |  |
| `scopes` | "project:read" \\| "analysis:run" \\| "scenario:write" \\| "simulation:run" \\| "project:write"[] | no |  |
| `projectIds` | string[] \\| null | no |  |

Answer `200` (application/json): `{ redirect }` back to the client.

### `GET /oauth/authorize`

Authorization endpoint

Validates the request and sends the browser to the consent page (which asks the person to sign in first when needed). Unknown clients and redirect URIs are shown, never redirected.

Open to anyone.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `response_type` | query | "code" | yes |  |
| `client_id` | query | string | yes |  |
| `redirect_uri` | query | string | yes |  |
| `code_challenge` | query | string | yes | PKCE S256 challenge |
| `code_challenge_method` | query | "S256" | yes |  |
| `state` | query | string | no |  |
| `scope` | query | string | no | Space-separated scopes; empty asks for all |
| `resource` | query | string | no | The /mcp address (RFC 8707) |

Answer `302`: OK.

### `POST /oauth/register`

Dynamic Client Registration (RFC 7591)

Rate limited per client address. Admins can switch registration off.

Open to anyone.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `client_name` | string | yes |  |
| `redirect_uris` | string[] | yes |  |
| `client_uri` | string | no |  |

Answer `201` (application/json): OK.

### `POST /oauth/revoke`

Token revocation (RFC 7009)

Always answers 200.

Open to anyone.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `token` | string | yes |  |
| `token_type_hint` | string | no |  |

Answer `200` (application/json): OK.

### `POST /oauth/token`

Token endpoint

Takes a form (application/x-www-form-urlencoded) or JSON body.

Open to anyone.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `grant_type` | "authorization_code" \\| "refresh_token" | yes |  |
| `code` | string | no |  |
| `code_verifier` | string | no |  |
| `redirect_uri` | string | no |  |
| `refresh_token` | string | no |  |
| `client_id` | string | yes |  |
| `scope` | string | no |  |
| `resource` | string | no |  |

Answer `200` (application/json): `{ access_token, token_type, expires_in, refresh_token, scope }`.

## Basemaps and map layers

Keyed basemaps and the WMS, WMTS and XYZ layers Admins add.

### `GET /api/admin/basemaps`

Whether the Esri key is saved, its last four characters and who accepted the terms

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `PUT /api/admin/basemaps/esri`

Save the ArcGIS key

The key is never sent back.

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `apiKey` | string | yes |  |
| `acceptTerms` | true | yes |  |

Answer `200` (application/json): OK.

### `DELETE /api/admin/basemaps/esri`

Remove the ArcGIS key

Esri imagery is no longer offered.

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `GET /api/admin/map-layers`

The services Admins added, with their layers

Passwords and keys never come back.

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `POST /api/admin/map-layers`

Add a service with the picked layers

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `kind` | "wms" \\| "wmts" \\| "xyz" | yes |  |
| `url` | string | yes |  |
| `auth` | object \\| object \\| object \\| object | yes |  |
| `name` | string | yes |  |
| `attribution` | string | yes |  |
| `showAs` | "basemap" \\| "overlay" | yes |  |
| `layers` | string[] | yes |  |
| `maxzoom` | integer | no |  |

Answer `201` (application/json): OK.

### `DELETE /api/admin/map-layers/{id}`

Remove a service

Its layers leave the maps.

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `PUT /api/admin/map-layers/{id}/hidden`

Hide a service from the maps, or show it again

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `hidden` | boolean | yes |  |

Answer `200` (application/json): OK.

### `POST /api/admin/map-layers/inspect`

Read a service's layers before adding it

Nothing is stored.

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `kind` | "wms" \\| "wmts" \\| "xyz" | yes |  |
| `url` | string | yes |  |
| `auth` | object \\| object \\| object \\| object | yes |  |
| `maxzoom` | integer | no |  |

Answer `200` (application/json): OK.

### `GET /api/basemaps`

The keyed basemaps and added map layers members can pick

`["esri"]` once an Admin has saved the key, and the WMS and WMTS layers Admins added (`layers`, tiles through `/api/map-layers/`).

Who may call it: Owners, Admins, Users and Viewers.

Answer `200` (application/json): OK.

### `GET /api/basemaps/esri/tiles/{z}/{y}/{x}`

One Esri World Imagery tile, fetched with the saved key and not stored

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `z` | path | string | yes |  |
| `y` | path | string | yes |  |
| `x` | path | string | yes |  |

Answer `200` (image/*): The tile image.

### `GET /api/map-layers/{service}/{index}/tiles/{z}/{x}/{y}`

One tile of an added layer, fetched with the service's sign-in details and never saved

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `service` | path | string | yes |  |
| `index` | path | string | yes |  |
| `z` | path | string | yes |  |
| `x` | path | string | yes |  |
| `y` | path | string | yes |  |

Answer `200` (application/x-protobuf, image/*): The tile, as the service sent it.

## Calendar

Climate and public holidays for day types.

### `GET /api/calendar/climate`

The monthly climate (1991–2020) at the project's location, for weather day types

Inputs: ?lat=52.52&lon=13.41 (rounded to 0.1° before the request).

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `lat` | query | number | yes |  |
| `lon` | query | number | yes |  |
| `project` | query | string | no |  |

Answer `200` (application/json): { lat, lon, from_year, to_year, months: [{ mean_c, max_c, min_c, max_sd_c, min_sd_c }] ×12, source }.

### `GET /api/calendar/holidays`

A country's public holidays in a year

Inputs: ?country=DE (ISO alpha-2)&year=2027.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `country` | query | string | yes |  |
| `year` | query | integer | yes |  |
| `project` | query | string | no |  |

Answer `200` (application/json): { country, year, holidays: [{ date, localName, name, regions }], source }.

## Comments

Comments on a project's objects.

### `GET /api/comments/new`

The caller's new comments, newest first, and how many there are

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

Answer `200` (application/json): OK.

### `POST /api/comments/read`

Mark comments as read

Body: `{ ids }` or `{ all: true }`.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| *one of, form 1* | | | |
| `ids` | string[] | yes |  |
| *one of, form 2* | | | |
| `all` | true | yes |  |

Answer `201` (application/json): OK.

### `GET /api/projects/{id}/comments`

Every comment of the project, oldest first, and who can be @-mentioned

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/comments`

Start a thread on an object or reply to one

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `objectType` | "station" \\| "track" \\| "switch" \\| "signal" \\| "street-line" \\| "service-line" \\| "depot" \\| "map-pin" \\| "street" \\| "junction" \\| "simulation-run" | yes |  |
| `objectId` | string | yes |  |
| `body` | string | yes |  |
| `parentId` | string | no |  |
| `mentions` | object | no |  |
| `at` | any[] | no |  |
| `label` | string | no |  |
| `requestKey` | string | no |  |

Answer `201` (application/json): OK.

### `PATCH /api/projects/{id}/comments/{commentId}`

Change the text of one's own comment

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `commentId` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `body` | string | yes |  |
| `mentions` | object | no |  |

Answer `200` (application/json): OK.

### `DELETE /api/projects/{id}/comments/{commentId}`

Delete a comment (and its replies, when it starts a thread)

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `commentId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `PUT /api/projects/{id}/comments/{commentId}/resolved`

Mark a thread resolved or open it again

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `commentId` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `resolved` | boolean | yes |  |

Answer `200` (application/json): OK.

### `PUT /api/projects/{id}/comments/{commentId}/status`

Set a thread's status: open, resolved, dismissed or archived

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `commentId` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `status` | "open" \\| "resolved" \\| "dismissed" \\| "archived" | yes |  |

Answer `200` (application/json): OK.

## Economy and benefits

Country figures, population and areas for costs, benefits and appraisal.

### `GET /api/benefits/indicators`

GDP per capita (local currency), employment ratio, share aged 0–14 and population of a country

Inputs: ?code=FRA.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `code` | query | string | yes |  |
| `project` | query | string | no |  |

Answer `200` (application/json): BenefitIndicators.

### `GET /api/benefits/osm-areas`

The OpenStreetMap areas that contain a point, smallest first, with their outline

Administrative boundaries, neighbourhoods and named places. Query: `lon`, `lat`, and `wide=1` for states and provinces too.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `lon` | query | number | yes |  |
| `lat` | query | number | yes |  |
| `wide` | query | "0" \\| "1" | no |  |
| `project` | query | string | no |  |

Answer `200` (application/json): `{areas: OsmArea[], source}`.

### `POST /api/benefits/population`

WorldPop population inside each area (station catchments)

Inputs: `{areas: [{id, ring: [[lon, lat], …]}]}`, up to 400 areas of up to 200 points.

Who may call it: Owners, Admins, Users and Viewers.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `areas` | object[] | yes |  |

Answer `200` (application/json): `{year, populations: {id: people | null}, failed, source}`.

### `GET /api/economy/appraisal`

What the appraisal fits to a country

GDP per capita at PPP and road deaths compared with the EU's, household consumption per person, income shares by fifth and the grid's emission intensity. Query: `code`, ISO alpha-2 or alpha-3.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `code` | query | string | yes |  |
| `project` | query | string | no |  |

Answer `200` (application/json): AppraisalFacts.

### `GET /api/economy/countries`

The countries the World Bank has data for

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `project` | query | string | no |  |

Answer `200` (application/json): { countries: [{ iso3, iso2, name }] }.

### `GET /api/economy/country-at`

The country a point lies in

Inputs: ?lon=&lat=.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `lon` | query | number | yes |  |
| `lat` | query | number | yes |  |
| `project` | query | string | no |  |

Answer `200` (application/json): { iso3, iso2, name (null codes at sea), source }.

### `GET /api/economy/indicators`

A country's PPP conversion factor, exchange rate and the US GDP deflator

Inputs: ?code=DEU (ISO alpha-2 or alpha-3)&base=2023 (price base year of the unit costs).

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `code` | query | string | yes |  |
| `base` | query | integer | no |  |
| `project` | query | string | no |  |

Answer `200` (application/json): CountryEconomy.

## Health

Whether the API is up.

### `GET /api/health`

Report that the API process is up

Open to anyone.

Answer `200` (application/json): `{ status: "ok" }`.

## Logs

Server log lines and browser log entries.

### `GET /api/admin/log-level`

The level in use now, the level the server starts with, and the levels there are

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `PUT /api/admin/log-level`

Set the server's log level

Takes effect at once. The database keeps WARN and above whatever the level. Audited.

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `level` | "trace" \\| "debug" \\| "info" \\| "warn" \\| "error" \\| "critical" | yes |  |

Answer `200` (application/json): OK.

### `POST /api/logs`

Take a batch of browser log entries

At most 50 entries; the body is capped at 100 kB. Each entry goes through the server logger.

Who may call it: any signed-in user, Restricted users included.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `entries` | object[] | yes |  |

Answer `204`: Done.

### `GET /api/logs/recent`

The server's latest log lines, for the web app's message console

Query: `after`, the number of the last line the client has. Administrators get every line; others only the lines of their own requests.

Who may call it: any signed-in user, Restricted users included.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `after` | query | string | no |  |

Answer `200` (application/json): `{ latest, level, items }`: the newest line's number, the server's log level, and at most 200 lines after `after`, oldest first.

## Map data

Streets, railways, buildings, places and water from OpenStreetMap.

### `GET /api/street-network/bike-amenity-tiles/14/{x}/{y}`

Bicycle charging points and secure or cargo bike parking of one zoom-14 tile

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `x` | path | string | yes |  |
| `y` | path | string | yes |  |

Answer `200` (application/json): `{ amenities: [{ id, kind, lonlat, name?, hours?, fee?, capacity? }] }`.

### `POST /api/street-network/building-clashes`

The buildings that infrastructure comes near, touches or runs through

Body: `{ items: [{ kind, level, coords }], near_m? }`. Query: `project` for the project's import.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `project` | query | string | no |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `items` | object[] | yes |  |
| `near_m` | number | no |  |

Answer `201` (application/json): A GeoJSON FeatureCollection of the buildings with `clash` (through, touching, under or near) and `truncated` when the items span too many tiles.

### `GET /api/street-network/building-tiles/14/{x}/{y}`

The building footprints of one zoom-14 tile

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `x` | path | string | yes |  |
| `y` | path | string | yes |  |
| `project` | query | string | no |  |

Answer `200` (application/json): `{ buildings: [{ id, ring, height_m?, levels? }] }`; 502 or 504 when OpenStreetMap is unavailable.

### `GET /api/street-network/main-tiles`

The zoom-14 tiles of a project held at "Main roads and railways only"

As `x/y` keys. `full` lists the tiles of the Full polygons too. Query: `project` (read access checked).

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `project` | query | string | no |  |

Answer `200` (application/json): `{ tiles, full }`, both empty without main polygons.

### `GET /api/street-network/place-tiles/14/{x}/{y}`

Schools, universities, hospitals and clinics of one zoom-14 tile

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `x` | path | string | yes |  |
| `y` | path | string | yes |  |
| `project` | query | string | no |  |

Answer `200` (application/json): `{ places: [{ id, kind, lonlat, name? }] }`; 502 or 504 when OpenStreetMap is unavailable.

### `GET /api/street-network/rail-area`

OSM XML with every railway of the project's OpenStreetMap import, or read live for its area

Query: `project` (read access checked) and, optionally, `bbox=west,south,east,north`: the map view, read for a project without an area yet.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `bbox` | query | string | no |  |
| `project` | query | string | no |  |

Answer `200` (application/xml): OSM XML; 204 when the project has no import and no area small enough to read live; 502 or 504 when OpenStreetMap is unavailable.

### `GET /api/street-network/rail-overview`

The existing railways of the project's OpenStreetMap import inside a box, simplified

Query: `bbox=west,south,east,north` (a limited span).

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `project` | query | string | no |  |
| `bbox` | query | string | no |  |

Answer `200` (application/json): A GeoJSON FeatureCollection with `covered` (false without an import there).

### `GET /api/street-network/rail-tiles/14/{x}/{y}`

OSM XML with the railway tracks of one zoom-14 tile

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `x` | path | string | yes |  |
| `y` | path | string | yes |  |
| `project` | query | string | no |  |

Answer `200` (application/xml): OSM XML; 502 or 504 when OpenStreetMap is unavailable.

### `GET /api/street-network/street-overview`

The streets of the project's OpenStreetMap import inside a box, as OSM XML

Query: `bbox=west,south,east,north` (a limited span) and `project` (read access checked).

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `project` | query | string | no |  |
| `bbox` | query | string | no |  |

Answer `200` (application/xml): OSM XML; 204 when no import holds the whole box.

### `GET /api/street-network/tiles/14/{x}/{y}`

OSM XML with the streets of one web-mercator tile at zoom 14

Query: `light=1` for its main roads only.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `x` | path | string | yes |  |
| `y` | path | string | yes |  |
| `light` | query | string | no |  |
| `project` | query | string | no |  |

Answer `200` (application/xml): OSM XML; 502 or 504 when OpenStreetMap is unavailable.

### `GET /api/street-network/walk-tiles/14/{x}/{y}`

OSM XML with the ways people may walk or cycle in one zoom-14 tile

Roads, cycleways, paths, tracks and footways.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `x` | path | string | yes |  |
| `y` | path | string | yes |  |
| `project` | query | string | no |  |

Answer `200` (application/xml): OSM XML; 502 or 504 when OpenStreetMap is unavailable.

### `GET /api/street-network/water`

Sea, lakes and rivers inside a box, simplified

Query: `bbox=west,south,east,north`, at most 1° a side.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `project` | query | string | no |  |
| `bbox` | query | string | no |  |

Answer `200` (application/json): `{ areas, rivers, sea }`; 502 or 504 when OpenStreetMap is unavailable.

### `GET /api/street-network/water-crossings`

Bridges and locks inside a box

Query: `bbox=west,south,east,north`, at most 1° a side.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `bbox` | query | string | no |  |

Answer `200` (application/json): `{ bridges: [{ name, line, clearance_m, movable }], locks: [{ name, line }] }`.

## Map data imports

OpenStreetMap and elevation imports of a project.

### `GET /api/projects/{id}/geodata`

The project area, the current and latest import of each kind, and the limits

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/geodata/check`

Check that the current imports are whole

Lists, per current import, the pieces it could not get when it ran, and whether its kept map file and its rows and elevation tiles in the database are all there.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/geodata/dem`

Start a Copernicus GLO-30 elevation import

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `201` (application/json): OK.

### `POST /api/projects/{id}/geodata/dem/upload`

Import one's own elevation GeoTIFF

Body: the GeoTIFF as application/octet-stream. It wins over GLO-30 where it has heights. Query: `name` (required), and optionally `crs`, `source`, `licence` and `accuracy` (vertical, metres).

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `name` | query | string | no |  |
| `crs` | query | string | no |  |
| `source` | query | string | no |  |
| `licence` | query | string | no |  |
| `accuracy` | query | number | no |  |

Body: `application/octet-stream`.

Answer `201` (application/json): OK.

### `POST /api/projects/{id}/geodata/fetch-missing`

Get again what the current import is missing

Runs the current OpenStreetMap or elevation import again; what it already had comes from the download caches, so only the missing pieces are downloaded. Refused (409) for an uploaded file.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `kind` | "osm" \\| "dem" | yes |  |

Answer `201` (application/json): OK.

### `GET /api/projects/{id}/geodata/geofabrik-regions`

The Geofabrik regions an import of the project area downloads (one per country it needs)

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `DELETE /api/projects/{id}/geodata/imports/{importId}`

Remove an import and its data (such as the planner's own elevation grid)

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `importId` | path | string | yes |  |

Answer `204`: Done.

### `POST /api/projects/{id}/geodata/imports/{importId}/cancel`

Cancel a queued or running import

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `importId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/geodata/osm`

Start an OpenStreetMap import

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `method` | "overpass" \\| "geofabrik" | yes |  |
| `region` | string | no |  |
| `planned` | boolean | no |  |

Answer `201` (application/json): OK.

### `POST /api/projects/{id}/geodata/osm/upload`

Import an uploaded `.osm.pbf` file

Body: the file as application/octet-stream. Query: `name` (the file name) and `planned=true` to keep planned roads.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `planned` | query | string | no |  |
| `name` | query | string | no |  |

Body: `application/octet-stream`.

Answer `201` (application/json): OK.

## Places

Searching for places by name.

### `GET /api/places/search`

Places matching a text, best first, nearer the map centre when given

Query: `q`, `lang`, `lon`, `lat` (the map centre), `limit`, and `areas=1` to list towns and regions first.

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `q` | query | string | yes |  |
| `lang` | query | string | no |  |
| `lon` | query | number | no |  |
| `lat` | query | number | no |  |
| `limit` | query | integer | no |  |
| `areas` | query | "0" \\| "1" | no |  |

Answer `200` (application/json): { places: [{ name, context, kind, lonLat, bbox }], source }.

## Plugins

Installing plugins (Admins) and using them in projects.

### `POST /api/admin/plugin-keys`

Trust a publisher's public key

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `name` | string | yes |  |
| `publicKey` | string | yes |  |

Answer `201` (application/json): OK.

### `DELETE /api/admin/plugin-keys/{id}`

Stop trusting a key

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `PUT /api/admin/plugin-limits`

Set the memory and time limits of plugin code

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `memoryMb` | integer | yes |  |
| `timeS` | integer | yes |  |

Answer `200` (application/json): OK.

### `PUT /api/admin/plugin-settings`

Allow unsigned plugins (Owners, development mode only)

Who may call it: Owners and Admins.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `allowUnsigned` | boolean | yes |  |

Answer `200` (application/json): OK.

### `GET /api/admin/plugins`

Bundled and installed plugins, trusted keys and whether unsigned plugins are allowed

Who may call it: Owners and Admins.

Answer `200` (application/json): OK.

### `POST /api/admin/plugins`

Install a `.msplugin` package

Body: the package file as application/octet-stream. 400 `{ problems }` when it cannot be installed.

Who may call it: Owners and Admins.

Body: `application/octet-stream`.

Answer `201` (application/json): OK.

### `DELETE /api/admin/plugins/{id}/{version}`

Remove an installed version

409 `{ projects }` when projects use it.

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `version` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `force` | boolean | no |  |

Answer `200` (application/json): OK.

### `PUT /api/admin/plugins/{id}/enabled`

Turn a plugin on or off for the whole instance

Who may call it: Owners and Admins.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `enabled` | boolean | yes |  |

Answer `200` (application/json): `{ off }`.

### `POST /api/admin/plugins/inspect`

Check a `.msplugin` package without installing it

Body: the package file as application/octet-stream.

Who may call it: Owners and Admins.

Body: `application/octet-stream`.

Answer `200` (application/json): OK.

### `GET /api/plugin-ui/{sha}/{path}`

A file of an installed plugin's tab page, by package hash

Open to anyone.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `sha` | path | string | yes |  |
| `path` | path | string | yes |  |

Answer `200` (application/octet-stream): OK.

### `GET /api/projects/{id}/plugins`

The plugins a project can use, with whether each is on and its version, and the limits the browser runs plugin code with

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `PUT /api/projects/{id}/plugins/{pluginId}`

Turn a plugin on or off for a project (project Owners)

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `pluginId` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `enabled` | boolean | yes |  |
| `version` | string | no |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/plugins/{pluginId}/code/{path}`

A compiled file of an enabled plugin's component

For the browser's plugin host: `…/code/<component path>/glue.js` or `…/glue.core.wasm`. Project members only.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `pluginId` | path | string | yes |  |
| `path` | path | string | yes |  |

Answer `200` (application/octet-stream): OK.

### `POST /api/projects/{id}/plugins/{pluginId}/run`

Run one call of an enabled plugin's code on the server

In the sandboxed tool runner, with the instance's memory and time limits. Project members only. Body: `{ world, id, input?, files? (base64), options? }`.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `pluginId` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `world` | "calculation" \\| "importer" \\| "exporter" | yes |  |
| `id` | string | yes |  |
| `input` | string | no |  |
| `files` | object[] | no |  |
| `options` | object | no |  |

Answer `200` (application/json): `{ ok: true, value, logs }` (value: the JSON text a calculation or importer returned, or the exporter's files in base64) or `{ ok: false, error, crashed, logs }`, as the page's plugin host answers.

## Population

Population layers of a project and people counts over areas.

### `POST /api/population/grid`

People per cell over a box

Inputs: { bbox: [west, south, east, north] }, at most 0.3° on a side.

Who may call it: Owners, Admins, Users and Viewers.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `bbox` | any[] | yes |  |

Answer `200` (application/json): { status: "ready", grid: { x0, y0, dx, dy, nx, ny, people }, source } or { status: "loading", reason, countries } or { status: "unavailable", reason }; 502/504 when OpenStreetMap cannot place the area.

### `GET /api/projects/{id}/population`

The project area, the layers and the choices an import offers

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/population/catchments`

People inside each area, from the project's primary population layer

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `areas` | object[] | yes |  |

Answer `200` (application/json): As `POST /api/benefits/population`.

### `POST /api/projects/{id}/population/grid`

People per 100 m cell over a box, from the project's primary population layer

Uses WorldPop's live grid when the project has no primary layer. The box is at most 0.3° on a side.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `bbox` | any[] | yes |  |

Answer `200` (application/json): As `POST /api/population/grid`.

### `POST /api/projects/{id}/population/imports`

Import WorldPop or GHSL for the project area

Body: `{ source: "worldpop", year? }` or `{ source: "ghsl", epoch?, resolution? }`, with optional `name` and `confidence`.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| *one of, form 1* | | | |
| `source` | "worldpop" | yes |  |
| `year` | integer | no |  |
| `name` | string | no |  |
| `confidence` | "high" \\| "medium" \\| "low" | no |  |
| `view` | any[] | no |  |
| *one of, form 2* | | | |
| `source` | "ghsl" | yes |  |
| `epoch` | integer | no |  |
| `resolution` | "3ss" \\| "30ss" | no |  |
| `name` | string | no |  |
| `confidence` | "high" \\| "medium" \\| "low" | no |  |
| `view` | any[] | no |  |

Answer `201` (application/json): `{ layer }`, importing; poll `GET layers/:layerId` until it is ready or failed.

### `POST /api/projects/{id}/population/lattice`

A layer, or a layer minus another (the difference layer), on a lattice over the project area

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `layerId` | string | yes |  |
| `minusId` | string \\| null | no |  |
| `cellM` | number | no |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/population/layers/{layerId}`

One layer (to follow an import)

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `layerId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `PATCH /api/projects/{id}/population/layers/{layerId}`

Change a layer's details

Body: any of `{ name, licence, sourceUrl, citation, confidence, referenceYear }`.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `layerId` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `name` | string | no |  |
| `licence` | string | no |  |
| `sourceUrl` | string | no |  |
| `citation` | string | no |  |
| `confidence` | "high" \\| "medium" \\| "low" | no |  |
| `referenceYear` | integer \\| null | no |  |

Answer `200` (application/json): OK.

### `DELETE /api/projects/{id}/population/layers/{layerId}`

Delete a layer

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `layerId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/population/layers/{layerId}/retry`

Start a failed WorldPop or GHSL import again

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `layerId` | path | string | yes |  |

Answer `201` (application/json): `{ layer }`, importing; poll `GET layers/:layerId` until it is ready or failed.

### `PUT /api/projects/{id}/population/primary`

Choose the primary layer, or none (WorldPop's live grid)

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `layerId` | string \\| null | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/population/uploads`

Upload the planner's own population file as a new layer

Body: the raw file as application/octet-stream. Query: `info`, JSON `{ details: { name, licence, sourceUrl, citation, confidence, referenceYear }, file: { format: "geotiff" | "geojson" | "csv", … } }`.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `info` | query | string | no |  |

Body: `application/octet-stream`.

Answer `201` (application/json): OK.

## Project area

A project's area and the map data imported for it.

### `POST /api/area/estimate`

What a drawn area would hold

For the area window while the planner draws, also before the project exists. Pure geometry: nothing is fetched.

Who may call it: Owners, Admins, Users and Viewers.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `polygons` | object[] | yes |  |
| `previous` | object[] | no |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/area`

The project's regions, the box imports cover and its size

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `PUT /api/projects/{id}/area`

Set the project area and queue its map data imports

Body: `{ polygons, import }` or `{ regions, import }`. 400 when the polygons hold more map data than the limit.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `polygons` | object[] | yes |  |
| `import` | boolean | no |  |

Answer `200` (application/json): The area and the imports.

### `PUT /api/projects/{id}/area/mode`

Choose a drawn or an automatic project area

Body: `{ mode, stationM?, lineM? }`. `auto`: the area follows what is drawn, circles of `stationM` m round the stations, stops and depots and bands of `lineM` m along the lines, updated a minute after each change. `drawn`: the area last drawn.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `mode` | "drawn" \\| "auto" | yes |  |
| `stationM` | integer | no |  |
| `lineM` | integer | no |  |

Answer `200` (application/json): The area.

### `POST /api/projects/{id}/area/refresh`

Download the area's map data again

Answers what happened to each import.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

## Project files

Opening and downloading .mslab project files.

### `GET /api/projects/{id}/mslab`

Download the project as a `.mslab` file

Query: `runs=true` adds the finished simulation runs; `map=true` adds the map data of the project area for the static viewer (format 1.1; may take minutes when the OpenStreetMap tiles are not cached); `results=false` leaves out the results the tools worked out and `vehicles=false` the project's own vehicles and fleet; `comments=false` and `history=false` leave out the comments and the history of changed values (format 1.5); `facts`, `economy`, `otherFetched`, `liveTiles`, `elevation`, `population`, `uploads` and `osm` `=false` leave out that kind of fetched or imported data (format 1.6).

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runs` | query | "true" \\| "false" | no |  |
| `map` | query | "true" \\| "false" | no |  |
| `results` | query | "true" \\| "false" | no |  |
| `vehicles` | query | "true" \\| "false" | no |  |
| `comments` | query | "true" \\| "false" | no |  |
| `history` | query | "true" \\| "false" | no |  |
| `facts` | query | "true" \\| "false" | no |  |
| `economy` | query | "true" \\| "false" | no |  |
| `otherFetched` | query | "true" \\| "false" | no |  |
| `liveTiles` | query | "true" \\| "false" | no |  |
| `elevation` | query | "true" \\| "false" | no |  |
| `population` | query | "true" \\| "false" | no |  |
| `osm` | query | "true" \\| "false" | no |  |
| `uploads` | query | "true" \\| "false" | no |  |

Answer `200` (application/octet-stream): The `.mslab` file, as an attachment.

### `GET /api/projects/{id}/mslab/contents`

What the project holds of each kind of data a `.mslab` file can carry

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): `{ rows: SavedDataRow[] }` with size, count, date and source.

### `GET /api/projects/{id}/mslab/jobs/{job}`

How saving the project as a `.mslab` file is going

For a save started with the header `Prefer: respond-async`, which answers 202 `{ job }` at once. The file is kept 15 minutes after it is made.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `job` | path | string | yes |  |

Answer `200` (application/json): `{ state: "running", seconds }`, `{ state: "done", bytes, fileName }` or `{ state: "failed", statusCode, message, msg }`.

### `DELETE /api/projects/{id}/mslab/jobs/{job}`

Cancel saving the project as a `.mslab` file

For a save started with the header `Prefer: respond-async`. The file is removed once it is made, or at once when it is already made.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `job` | path | string | yes |  |

Answer `204`: Nothing (204).

### `GET /api/projects/{id}/mslab/jobs/{job}/file`

Download the `.mslab` file a save job made

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `job` | path | string | yes |  |

Answer `200` (application/octet-stream): The `.mslab` file, as an attachment.

### `POST /api/projects/import`

Open a `.mslab` file as a new project owned by the caller

Body: the file as application/octet-stream, at most the instance's limit (`GET /api/projects/import/limits`, never over 1 GB).

Who may call it: Owners, Admins and Users.

Body: `application/octet-stream`.

Answer `201` (application/json): `{ project, skipped, migratedFrom, queued }`. 400 with a plain message when the file cannot be opened.

### `GET /api/projects/import/jobs/{job}`

How opening a `.mslab` file is going

For an import started with the header `Prefer: respond-async`, which answers 202 `{ job }` at once. Kept an hour after it ends.

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `job` | path | string | yes |  |

Answer `200` (application/json): `{ state: "running" }`, `{ state: "done", project, skipped, migratedFrom, queued }` or `{ state: "failed", statusCode, message, msg }`.

### `GET /api/projects/import/limits`

The largest `.mslab` file this instance opens

So a client can leave out the largest data of a file over it.

Who may call it: Owners, Admins and Users.

Answer `200` (application/json): `{ maxBytes, maxUnpackedBytes }`.

## Projects

Projects, their members, sharing, saved drawings and value history.

### `GET /api/projects`

The caller's projects

Query: `archived=true` lists archived projects instead; `public=true` lists the public projects the caller is not a member of; `bin=true` lists the projects in the bin the caller owns, with `deletedAt` and `purgeAt`.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `archived` | query | "true" \\| "false" | no |  |
| `public` | query | "true" \\| "false" | no |  |
| `bin` | query | "true" \\| "false" | no |  |

Answer `200` (application/json): OK.

### `POST /api/projects`

Create a project

Who may call it: Owners, Admins and Users.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `name` | string | yes |  |
| `description` | string | no |  |
| `areaName` | string \\| null | no |  |
| `modes` | "bus" \\| "brt" \\| "trolleybus" \\| "intercity_bus" \\| "tram" \\| "light_rail" \\| "metro" \\| "commuter_rail" \\| "regional_rail" \\| "intercity_rail" \\| "high_speed_rail"[] | no |  |

Answer `201` (application/json): OK.

### `GET /api/projects/{id}`

One project

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `PATCH /api/projects/{id}`

Rename a project or change its details

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `name` | string | no |  |
| `description` | string | no |  |
| `areaName` | string \\| null | no |  |
| `modes` | "bus" \\| "brt" \\| "trolleybus" \\| "intercity_bus" \\| "tram" \\| "light_rail" \\| "metro" \\| "commuter_rail" \\| "regional_rail" \\| "intercity_rail" \\| "high_speed_rail"[] | no |  |
| `country` | string \\| null | no |  |

Answer `200` (application/json): OK.

### `DELETE /api/projects/{id}`

Move a project to the bin

Body: `confirmName`, the project's name typed by the person.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `confirmName` | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/agent-rail-guard`

The project's guard rules for agents' railway saves

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `PUT /api/projects/{id}/agent-rail-guard`

Set the project's guard rules for agents' railway saves (Owners)

Body: `{ protectedTracks, maxSwitchMoveM, cooldownMin }`: tracks agents may not change, the most one agent save may move a switch (m) and the minutes after a person's railway save during which agents may not save the railway. An empty list or null turns that rule off.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `protectedTracks` | integer[] | yes |  |
| `maxSwitchMoveM` | number \\| null | yes |  |
| `cooldownMin` | integer \\| null | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/archive`

Archive a project for everyone

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/drawings`

Every drawing saved in the project (street lines, railway, street setups), by kind

Query: `kind` returns that one only (a drawing someone else just saved).

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `kind` | query | string | no |  |

Answer `200` (application/json): OK.

### `PUT /api/projects/{id}/drawings/{kind}`

Save one drawing

Body: `{ doc, baseVersion }`, where `baseVersion` is the version the caller loaded (null if none was saved yet). 409 `{ current }` when someone else saved first.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `kind` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `doc` | object | yes |  |
| `baseVersion` | integer \\| null | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/drawings/{kind}/versions`

The kept versions of one drawing, newest first

Every save keeps a version: all of the last 24 hours, then the last of each hour for a week, then the last of each day for 90 days. `canDeleteOlder`: the caller may delete the older versions (an Owner). Also lists the parts that have versions and the current version. Query: `before` (a version, for the next page).

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `kind` | path | string | yes |  |
| `before` | query | integer | no |  |

Answer `200` (application/json): OK.

### `DELETE /api/projects/{id}/drawings/{kind}/versions`

Delete the older versions of one drawing

Project Owners. Deletes every kept version but the current one, for good.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `kind` | path | string | yes |  |

Answer `200` (application/json): `{ deleted }`, how many versions were deleted.

### `GET /api/projects/{id}/drawings/{kind}/versions/{version}`

One kept version of a drawing with its document

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `kind` | path | string | yes |  |
| `version` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/drawings/{kind}/versions/{version}/preview`

A kept railway version as GeoJSON (track and stations), to preview it on the map

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `kind` | path | string | yes |  |
| `version` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/drawings/{kind}/versions/{version}/restore`

Restore a kept version of a drawing (saved again as a new version)

Body: `{ baseVersion }`, the version the caller has open. 409 `{ current }` when someone else saved first.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `kind` | path | string | yes |  |
| `version` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `baseVersion` | integer \\| null | yes |  |

Answer `201` (application/json): OK.

### `POST /api/projects/{id}/duplicate`

Copy into a new project the caller owns

With the header `Prefer: respond-async` the answer is 202 `{ job }` at once and the copy is made after; ask `GET /api/projects/{id}/duplicate/jobs/{job}` how it is going.

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `name` | string | no |  |

Answer `201` (application/json): OK.

### `GET /api/projects/{id}/duplicate/jobs/{job}`

How copying a project is going

For a copy started with the header `Prefer: respond-async`, which answers 202 `{ job }` at once. Kept an hour after it ends.

Who may call it: Owners, Admins and Users.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `job` | path | string | yes |  |

Answer `200` (application/json): `{ state: "running", seconds }`, `{ state: "done", project }` or `{ state: "failed", statusCode, message, msg }`.

### `GET /api/projects/{id}/member-suggestions`

People to suggest while the Owner types in the share dialog

Query: `q`, at least 2 characters of a name or e-mail. Owners only.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `q` | query | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/members`

People with access to a project

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/members`

Give someone access to a project

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `email` | string | yes |  |
| `role` | "editor" \\| "commenter" \\| "viewer" | yes |  |

Answer `201` (application/json): OK.

### `PUT /api/projects/{id}/members/{userId}`

Change someone's project role

Project Owners only.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `userId` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `role` | "editor" \\| "commenter" \\| "viewer" | yes |  |

Answer `200` (application/json): OK.

### `DELETE /api/projects/{id}/members/{userId}`

Remove someone's access, or leave the project (own user id)

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `userId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/people/{userId}/picture`

The profile picture of someone in a project, for the people bar

Only for those who may read the project, and only of its members or of someone who has it open now (a visitor of a public project): a picture of anyone else on the instance is 404. The address carries the picture's version (`?v=`), so the browser may keep it.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `userId` | path | string | yes |  |

Answer `200` (image/*): The image.

### `POST /api/projects/{id}/restore`

Bring a project back from the bin

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/unarchive`

Bring an archived project back

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/value-history`

The change history of the project's values (who, when, old and new value, reason), newest first

Query: `id` (one assumption id), `before` (a `seq`, for the next page), `limit` (default 100, max 500).

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `id` | query | string | no |  |
| `before` | query | integer | no |  |
| `limit` | query | integer | no |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/value-history/file`

The history of changed values opened from a `.mslab` file (read-only), newest first

Empty for a project not opened from a file.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `PUT /api/projects/{id}/viewers-comment`

Let the project's Viewers comment on its objects, or stop them (Owners)

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `allowed` | boolean | yes |  |

Answer `200` (application/json): OK.

### `PUT /api/projects/{id}/visibility`

Make the project public or private

Making it public needs `licenceAccepted: true`.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `visibility` | "private" \\| "public" | yes |  |
| `licenceAccepted` | boolean | no |  |

Answer `200` (application/json): OK.

## Reference

This API's own description.

### `GET /api/openapi.json`

The OpenAPI 3.1 description of this API

Every route of this instance, with its permission and the schemas of what it accepts.

Who may call it: Owners, Admins, Users and Viewers.

Answer `200` (application/json): An OpenAPI 3.1 document.

## Saved results

Results the browser worked out and saved with a project.

### `GET /api/projects/{id}/results`

The project's saved results: kind, input fingerprint, when worked out and size

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/results/{kind}`

One saved result, gzipped as it was sent

Headers `X-Inputs` (its input fingerprint) and `X-Computed-At`. 404 when there is none.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `kind` | path | string | yes |  |

Answer `200` (application/octet-stream): OK.

### `PUT /api/projects/{id}/results/{kind}`

Save a newly worked out result

Body: the gzipped result as application/octet-stream. Query: `inputs`, its input fingerprint.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `kind` | path | string | yes |  |
| `inputs` | query | string | no |  |

Body: `application/octet-stream`.

Answer `200` (application/json): When it was saved.

### `DELETE /api/projects/{id}/results/{kind}`

Forget a saved result

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `kind` | path | string | yes |  |

Answer `204`: Done.

## Schematic

The network map's layout.

### `POST /api/schematic/layout`

Start the layout of a network map

Body: `{ stations: [{ id, lonLat, notServing? }], edges: [{ from, to, lines: [{ id, color }] }] }`.

Who may call it: Owners, Admins, Users and Viewers.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `stations` | object[] | yes |  |
| `edges` | object[] | yes |  |

Answer `200` (application/json): `{ key, status, positions?, error? }`; ask `GET /api/schematic/layout/{key}` until it is done.

### `GET /api/schematic/layout/{key}`

A network map layout started before

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `key` | path | string | yes | The key the start answered. |

Answer `200` (application/json): `{ key, status, positions?, error? }`; 404 when it is not kept (start it again).

## Setup

The first-run setup wizard.

### `GET /api/setup`

The setup wizard's state

Who may call it: the Owner, during setup.

Answer `200` (application/json): OK.

### `POST /api/setup/finish`

Finish setup

Other users can sign in from now on.

Who may call it: the Owner, during setup.

Answer `200` (application/json): OK.

### `PUT /api/setup/instance`

Set the instance name while in setup mode

Inputs: `{ name }`.

Who may call it: the Owner, during setup.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `name` | string | yes |  |

Answer `200` (application/json): OK.

## Sign-in and account

Signing in and out, the current user, and one's own preferences.

### `GET /api/auth/callback`

Provider callback

Validates state (single use, bound to the browser), exchanges the code, applies the sign-in rules and starts a session.

Open to anyone.

Answer `302`: Redirect to `/`, or to `/?signin=<reason>` when refused.

### `POST /api/auth/local`

Sign in the desktop app's local Owner

Local mode only (404 on a server). Needs the desktop app's launch key header, which a browser cannot send.

Open to anyone.

Answer `200` (application/json): `{ ok: true }` and a new session cookie.

### `GET /api/auth/login`

Start signing in with the instance's identity provider

Redirects the browser to the provider. `return_to` (a path on this instance) is where the browser lands afterwards. A short-lived cookie binds the sign-in to this browser.

Open to anyone.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `return_to` | query | string | no |  |

Answer `302`: A redirect to the provider.

### `POST /api/auth/logout`

Sign out

Revokes the session server-side and returns the provider's end-session URL, if any, for the browser to visit.

Who may call it: any signed-in user, Restricted users included.

Answer `200` (application/json): OK.

### `GET /api/auth/me`

Current user, CSRF token and instance state for the web app

Open to anyone.

Answer `200` (application/json): `{ instance, signInAvailable, user?, csrfToken? }`.

### `GET /api/auth/picture`

One's own profile picture, from the sign-in provider

The address carries the picture's version (`?v=`), so the browser may keep it; a new picture has a new address.

Who may call it: any signed-in user, Restricted users included.

Answer `200` (image/*): The image; 404 when there is none.

### `PUT /api/auth/preferences`

Change one's own preferences (language, units, theme)

Body: the fields to change; the rest stay.

Who may call it: any signed-in user, Restricted users included.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `language` | string | no |  |
| `units` | "auto" \\| "metric" \\| "imperial" | no |  |
| `theme` | "auto" \\| "light" \\| "dark" | no |  |
| `mapStyle` | string | no |  |
| `largerTargets` | boolean | no |  |
| `reduceMotion` | boolean | no |  |
| `existingRailways` | boolean | no |  |
| `messageConsole` | boolean | no |  |
| `consoleKinds` | "tool" \\| "suggestion" \\| "warning" \\| "system" \\| "error" \\| "agent"[] | no |  |
| `consoleLogs` | boolean | no |  |
| `webLogLevel` | "trace" \\| "debug" \\| "info" \\| "warn" \\| "error" \\| "critical" | no |  |
| `mapLayers` | object | no |  |

Answer `200` (application/json): `{ preferences }`, the stored set.

## Simulation runs

Background simulation runs of a project and their results.

### `GET /api/projects/{id}/simulation-runs`

The project's saved runs, newest first

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/simulation-runs`

Start a run on the background worker

Body: `{ kind: "capacity", network, params, sweep }`, where `network` is `{ kind: "example" }` or `{ kind: "files", topology, topologyName, lines, linesName }`; or `{ kind: "road", params, scenario }` for the road simulation; or `{ kind: "calendar", network, params, plan }` for many years, a date or a row of dates. `{ kind: "demand", bundle, values, summary }` for the demand model. `{ kind: "line_design", params }` for street lines and headways designed from a demand run. `{ kind: "simulation", network, params, plan, simulation, scenario, tag }` for a simulation of the Sim Lab: one period or every simulation year, day type and the whole service day, with the checks asked for; `tag` is the project scenario `{ id, name }` it runs, kept with the run and never changed.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| *one of, form 1* | | | |
| `kind` | "capacity" | yes |  |
| `network` | object \\| object | yes |  |
| `params` | object | yes |  |
| `sweep` | boolean | yes |  |
| *one of, form 2* | | | |
| `kind` | "road" | yes |  |
| `params` | object | yes |  |
| `scenario` | object | yes |  |
| *one of, form 3* | | | |
| `kind` | "demand" | yes |  |
| `bundle` | string | yes |  |
| `values` | object | yes |  |
| `summary` | object | yes |  |
| `gbfsUrl` | string | no |  |
| `observed` | object | no |  |
| *one of, form 4* | | | |
| `kind` | "calendar" | yes |  |
| `network` | object \\| object \\| null | yes |  |
| `params` | object | yes |  |
| `plan` | object | yes |  |
| *one of, form 5* | | | |
| `kind` | "line_design" | yes |  |
| `params` | object | yes |  |
| *one of, form 6* | | | |
| `kind` | "simulation" | yes |  |
| `network` | object \\| object \\| null | yes |  |
| `params` | object | yes |  |
| `plan` | object | yes |  |
| `simulation` | object | yes |  |
| `scenario` | object \\| null | yes |  |
| `tag` | object \\| null | no |  |
| `dwellPlan` | object | no |  |

Answer `201` (application/json): OK.

### `GET /api/projects/{id}/simulation-runs/{runId}`

One run with its progress and result

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `DELETE /api/projects/{id}/simulation-runs/{runId}`

Delete a saved run for everyone (a run that is still going is stopped)

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/simulation-runs/{runId}/cancel`

Stop a queued, running or paused run

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/simulation-runs/{runId}/files/{name}`

Download a file a run saved next to its result (a demand run's `od.omx`)

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |
| `name` | path | string | yes |  |

Answer `200` (application/octet-stream): The file, as an attachment.

### `POST /api/projects/{id}/simulation-runs/{runId}/line-design/save`

Save options of a finished line design as Tables tab scenarios

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `options` | integer[] | yes |  |
| `names` | string[] | no |  |

Answer `200` (application/json): The scenarios made and the scenarios drawing's new version.

### `GET /api/projects/{id}/simulation-runs/{runId}/parts/{part}`

A saved part of a simulation's replay

The movement of a day type (`movement-<day type>`), a street peak's replay (`road-<peak>`) or the demand model's result of the Ridership step (`ridership-result`): gzipped JSON, sent with `Content-Encoding: gzip`.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |
| `part` | path | string | yes |  |

Answer `200` (application/octet-stream): OK.

### `POST /api/projects/{id}/simulation-runs/{runId}/pause`

Pause a simulation after the step it is on

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/simulation-runs/{runId}/record`

A simulation's run record

What went into a simulation and what it did, as one JSON document: the run, its scenario, the app's version, the version of each saved part of the project, the settings, the steps asked for and done, and the assumptions the project changed from the library. Sent as a file to download.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/simulation-runs/{runId}/replay`

The replay of a road run

Gzipped JSON with the street line vehicles' positions, sent with `Content-Encoding: gzip`.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |

Answer `200` (application/octet-stream): OK.

### `POST /api/projects/{id}/simulation-runs/{runId}/rerun`

Run a saved run again with the same network and settings, replacing its result

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `POST /api/projects/{id}/simulation-runs/{runId}/resume`

Resume a paused simulation with its next step

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/simulation-runs/{runId}/scenario`

The scenario a road run ran, as JSON

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |

Answer `200` (application/json): OK.

### `GET /api/projects/{id}/simulation-runs/{runId}/topology`

The track layout a simulation ran on

The rail topology saved with the simulation: JSON, gzipped and sent with `Content-Encoding: gzip`. 404 when the simulation ran without a drawn railway.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |
| `runId` | path | string | yes |  |

Answer `200` (application/octet-stream): OK.

### `GET /api/projects/{id}/simulation-runs/line-design/basis`

The run a line design takes its trips from

The latest full simulation whose Ridership step kept the demand model's trips, else the latest finished demand run; null when there is neither.

Who may call it: Owners, Admins, Users and Viewers; the project role decides the rest.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `id` | path | string | yes |  |

Answer `200` (application/json): OK.

## Street photos

Street-level photos near a point.

### `GET /api/street-photos`

The street photo sources members can use now (`["panoramax"]`)

Who may call it: Owners, Admins, Users and Viewers.

Answer `200` (application/json): OK.

### `GET /api/street-photos/{provider}/near`

The photos near a point, nearest first

Query: `lon`, `lat`, `radius` (metres, 5 to 200).

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `provider` | path | string | yes |  |
| `lon` | query | number | yes |  |
| `lat` | query | number | yes |  |
| `radius` | query | integer | no |  |

Answer `200` (application/json): OK.

### `GET /api/street-photos/{provider}/photos/{ref}/{size}`

One picture of a photo (`thumb` or `sd`), fetched from the source and not stored

Who may call it: Owners, Admins, Users and Viewers.

| Parameter | In | Type | Required | About |
| --- | --- | --- | --- | --- |
| `provider` | path | string | yes |  |
| `ref` | path | string | yes |  |
| `size` | path | string | yes |  |

Answer `200` (image/*): The image.

## Terrain

Heights, height profiles and water depths.

### `POST /api/terrain/depths`

Water depths at points from the GEBCO grid, for the ferry route checks

Inputs: { points: [[lon, lat], ...] }.

Who may call it: Owners, Admins, Users and Viewers.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `points` | any[][] | yes |  |
| `projectId` | string | no |  |

Answer `200` (application/json): { depthsM: (number | null)[] (metres below sea level; land is negative), source }; 503 when depths are turned off on this instance. With `projectId` (a project the caller can read), depths the project already asked for come from the project and new ones are kept with it, so a saved project file carries them and the checks work without the depth service.

### `POST /api/terrain/points`

Heights at points, without resampling

Inputs: { points: [[lon, lat], ...] }.

Who may call it: Owners, Admins, Users and Viewers.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `points` | any[][] | yes |  |
| `projectId` | string | no |  |

Answer `200` (application/json): { elevationsM: (number | null)[], source }.

### `POST /api/terrain/profile`

Height profiles of lines, sampled every `spacingM` metres (default 50) and at every vertex

Inputs: { lines: [[[lon, lat], ...], ...], spacingM?, buildings? }.

Who may call it: Owners, Admins, Users and Viewers.

Body (JSON):

| Field | Type | Required | About |
| --- | --- | --- | --- |
| `lines` | any[][][] | yes |  |
| `spacingM` | number | no |  |
| `buildings` | boolean | no |  |
| `projectId` | string | no |  |

Answer `200` (application/json): { spacingM, lines: [{ lengthM, samples: [{ distM, lon, lat, elevationM | null }], buildings?: [{ fromM, toM, heightM, estimated, osmId }] }], source, buildingSource? }. With `buildings`, each line also lists the OpenStreetMap buildings it passes over (cable car clearance).
