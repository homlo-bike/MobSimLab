# ADR-0050: API reference generated from the code, and API tokens for scripts

- Status: Accepted
- Date: 2026-12-09
- Deciders: product owner, architecture
- Related: 03 §1 (REST, OpenAPI 3.1), 05 §3.1 and §3.2, ADR-0035

## Context

03 §1 promises an OpenAPI 3.1 description of the REST API, but none existed: about 170 routes, documented only
in places. Scripts could not call the REST API at all, because it accepted only a browser's session cookie with
a CSRF token. Agent tokens (ADR-0035) work only on `/mcp`. The product owner asked (2026-12-09) for every endpoint
to be documented, and for tokens that Admins make with chosen rights, for example a token that may assign agents,
one that reaches some projects, or one with admin rights.

## Decision

**Reference.** Every route carries `@ApiDoc` (summary, text, and the same zod schemas the handler checks its
body and query with) and every controller `@ApiTag`. `apps/api/src/openapi/spec.ts` builds the OpenAPI 3.1
document from the routes' decorators and serves it at `GET /api/openapi.json`. `docs/api/openapi.json` and
`docs/api/reference.md` are committed, and a test fails when a route has no description, takes a body or query
without a schema, or the committed files are out of date.

**API tokens.** Only Owners and Admins make tokens (`msl_api_…`), under Administration → API tokens. A token has
a name, an expiry (90 days by default, at most 365), at least one of seven permissions (read, edit or manage
projects; manage and assign AI agents; manage users; manage plugins and map layers; read the audit log), and
either all of its maker's projects or chosen ones. It acts as its maker: the guard resolves it to the maker's
current role, opens only the route actions its permissions name, and the project services hold it to its projects
the way they hold an agent connection. It stops working when it expires, is revoked, or the maker is no longer an
active Owner or Admin. It never reaches a person's own session, setup, connecting agents, or managing API tokens.
Changes made with it name the token in the audit record.

## Alternatives considered

| Option | Why not |
|--------|---------|
| `@nestjs/swagger` decorators | A second description of every body next to the zod schemas, which can drift; a large dependency |
| A hand-written OpenAPI file | Drifts from the code; no test can tell |
| Let agent personal access tokens call the REST API | Mixes agent keys and script keys; agent scopes describe MCP tools, not routes |
| Tokens for every user | Not asked for; the product owner chose Admins only for now |
| Tokens as their own service accounts | A token's rights would have no ceiling tied to a person; acting as the maker keeps "never more than its maker" |

## Consequences

- New routes need `@ApiDoc` and a regenerated reference (`UPDATE_API_DOCS=1`), or the build fails.
- A request with an API token ignores cookies, so the origin and CSRF checks do not apply to it; there is no
  ambient credential a cross-site page could ride on, and the API sends no CORS headers.
- Responses are described in words, not schemas, because handlers do not declare their answer types yet.
