# Code the API and the web app share

The files here are used by both `apps/api` and `apps/web`, so a rule that both must follow is written once. The
API imports them like any of its files; the web app imports them as `@shared/<file>` (an alias in
`apps/web/vite.config.ts` and `apps/web/tsconfig.json`).

Rules for a file here:

- Plain TypeScript only: no Node.js modules, no browser objects and no npm packages, so it runs in both places.
- No imports from outside this folder.
- It is compiled twice (by the API's and the web app's type check) and tested where it is used.
