# MobSimLab REST API

Every MobSimLab instance has a REST API under `/api/`. The web app uses it, and scripts can use it too.

- **Reference:** [reference.md](reference.md) lists every route, with its parameters, body fields, answer and
  who may call it. [openapi.json](openapi.json) is the same reference in OpenAPI 3.1 format, for API tools and
  client generators. A running instance also serves it at `GET /api/openapi.json` (sign-in or API token needed).
- **AI agents** use the MCP endpoint `/mcp` instead, with agent tokens. See [the AI agents guide](../user/ai-agents.md).

Both reference files are generated from the code. Each route carries an `@ApiDoc` decorator with its summary and
the zod schemas it checks its body and query with, so the reference describes exactly what the API accepts.
`apps/api/test/openapi.test.ts` fails when a route has no description or the committed files are out of date.
To regenerate them after changing a route, run:

```sh
cd apps/api && UPDATE_API_DOCS=1 pnpm vitest run test/openapi.test.ts
```

## Signing in from a script: API tokens

Owners and Admins make API tokens under **Administration → API tokens**:

1. Name the token after the script that will use it.
2. Tick what it may do. Nothing is ticked by default.

   | Permission | Opens |
   | --- | --- |
   | Read projects (`projects:read`) | Reading projects, their saved data, results, runs, comments and members |
   | Edit projects (`projects:write`) | Also changing them: lines, railway, depots, imports, runs, comments |
   | Manage projects (`projects:manage`) | Also creating, copying and opening project files, archiving, deleting, members and sharing |
   | Manage and assign AI agents (`agents:assign`) | The Administration routes for AI agents |
   | Manage users (`users:manage`) | Users, roles, sign-up rules, group mappings and the log level |
   | Manage plugins and map layers (`plugins:manage`) | Plugins, publisher keys, the Esri key and map layers |
   | Read the audit log (`audit:read`) | The instance audit log |

   Any token may also read what every member may read: map data, places, terrain, economy figures and the API
   reference.
3. For project permissions, choose **all projects you are a member of**, or **only some**. A token limited to
   some projects also reaches projects it creates itself.
4. Choose when it expires: 90 days by default, at most 365.

The token is shown once. Copy it into your script's secret store. Send it in the `Authorization` header:

```sh
curl -H "Authorization: Bearer msl_api_…" https://mobsimlab.example.org/api/projects
```

With a token, no cookie, `Origin` header or CSRF token is needed, also for changes:

```sh
curl -X PATCH -H "Authorization: Bearer msl_api_…" -H "Content-Type: application/json" \
  -d '{"name":"Riverside tram, option B"}' https://mobsimlab.example.org/api/projects/<project id>
```

**What a token can and cannot do**

- It acts as the Owner or Admin who made it, limited by its permissions and projects. It never has more rights
  than its maker has now: when the maker is demoted or removed, the token stops working.
- It can never change a person's own session or preferences, run setup, connect AI agents or make agent tokens,
  or make, list or revoke API tokens.
- It does not work on the agent endpoint `/mcp`, and agent tokens do not work on the REST API.
- Any Owner or Admin can revoke any token, or tick several and revoke them at once; scripts using them are refused
  from their next request. Administration shows when each token was last used.
- A project's rules for agents' railway saves (Project preferences) hold saves made with a token too, and a token
  cannot change those rules.
- Every change made with a token is in the audit log under its maker, with the token's name and ID.
- Tokens have the same rate limits as people: `MOBSIMLAB_RATE_LIMIT_WRITES` changes a minute, and
  `MOBSIMLAB_RATE_LIMIT_MAP` map-data requests a minute (tiles, water, basemap tiles, place search). When one is
  reached the API answers `429` with a `Retry-After` header.

## Signing in from a browser

The web app signs in through the instance's identity provider and holds a session cookie (`__Host-msl_session`,
or `msl_session` on plain-HTTP installs). `GET /api/auth/me` returns the session's CSRF token as `csrfToken`.
Every request that changes something must send it in the `X-CSRF-Token` header, with the instance's own address
in the `Origin` header.

## Answers and errors

Answers are JSON unless the reference says otherwise (tiles, images and files). Errors look like this:

```json
{ "statusCode": 403, "message": "this API token may only read projects", "msg": { "key": "api.tokens.read_only" } }
```

| Status | Means |
| --- | --- |
| 400 | The request did not fit; `message` lists the reasons |
| 401 | No session or token, or the token is unknown, expired or revoked |
| 403 | The role, project role, token permission, `Origin` or CSRF token does not allow this |
| 404 | Nothing with this ID, or nothing you may see (projects a token does not reach are 404) |
| 409 | Someone else changed it first, or it is still in use |
| 429 | Too many changes in a minute; wait for the `Retry-After` seconds |
