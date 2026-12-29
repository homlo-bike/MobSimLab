# Security policy

## Supported versions

MobSimLab is in pre-release development. Releases are tagged by date (for example `v2026.12.28`) and published as
pre-releases with the ready-made image `ghcr.io/homlo-bike/mobsimlab:<version>` and the desktop installers.

| Version | Security fixes |
| --- | --- |
| The latest release | Yes |
| `main` | Yes: fixes land here first and go out with the next release |
| Older releases | No: update to the latest release (`MOBSIMLAB_VERSION` in `.env`, then `docker compose pull && docker compose up -d`) |

## Reporting a vulnerability

Please report vulnerabilities privately through
[GitHub Security Advisories](https://github.com/homlo-bike/MobSimLab/security/advisories/new). Do not open a public
issue, pull request or discussion for it.

A useful report says:

- the version or commit (shown under **About** in the app) and how MobSimLab was installed (server image, a build of
  this repository, or the desktop app);
- what an attacker can do, and from where: without signing in, with which role on the instance and in the project,
  through an AI agent connection, or as a plugin or an uploaded file;
- the steps to reproduce it, as short as possible.

Test only on an instance you run yourself, never on someone else's, and do not keep or share other people's data you
come across.

We aim to acknowledge reports within 7 days and to publish a fix and advisory within 90 days. We credit reporters who
wish to be named.

## Scope

In scope: the code in this repository and what is built from it, namely the web app and API, the simulation worker,
the Rust kernels, the bundled plugins, the plugin sandbox, the AI agent connection (`/mcp` and its OAuth endpoints),
the container image and `compose.yaml`, the deploy scripts, the desktop app and the static viewer.

Out of scope: your identity provider, reverse proxy and host; third-party map, elevation and data services; findings
that need host or Docker access (the operator is trusted); and an instance exposed to the internet against the
deployment model below, unless the finding also applies on a private network.

## Deployment model

MobSimLab is built for self-hosting on a private network behind a TLS reverse proxy, not for direct exposure to the
internet. In short:

- Keep `MOBSIMLAB_BIND=127.0.0.1` and put a TLS reverse proxy in front; set `MOBSIMLAB_TRUSTED_PROXIES` to its address
  ([reverse proxy guide](docs/user/reverse-proxy.md)).
- Name the first Owner with `MOBSIMLAB_BOOTSTRAP_OWNER_EMAIL` or `MOBSIMLAB_BOOTSTRAP_OWNER_SUBJECT` before the first
  start; nobody else can sign in until setup is finished.
- Make the secrets with `deploy/scripts/init-secrets` and keep `deploy/secrets` out of version control and of backups
  that do not keep file modes. Provide `master_key` and `session_secret` as Docker secrets on a production instance,
  and back up the `mobsimlab-data` volume together with the database.
- Leave `MOBSIMLAB_DEVELOPMENT_MODE=false`: in development mode an Owner may allow unsigned plugins.
- Keep the instance up to date with the latest release.

The app and the simulation worker run in two containers of the same image, each as a non-root user with a read-only
root filesystem, all capabilities dropped and a CPU and memory limit of its own. The database runs in a third
container and is not published on the host.
See [05 Security and users](docs/architecture/05-security-users.md), the
[threat model](docs/security/threat-model.md) and the [alpha release review](docs/security/alpha-release-review.md),
which also lists the risks accepted so far.
