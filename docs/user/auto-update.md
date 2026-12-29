# Keeping an instance on the latest main

`deploy/scripts/auto-update` keeps a MobSimLab instance that runs from a checkout of this repository (see **Run it yourself** in the README) on the latest `main`. It checks every hour and, when the instance runs an older commit, updates it with `deploy/scripts/update`: build, database backup, switch, health check, and the previous image back if anything fails.

It is meant for a test or staging instance that should always show the newest work. A production instance is better updated by hand to a release, following [the deploy checklist](../releases/deploy-checklist.md).

## When it waits

An update restarts the app: open pages reload, a simulation run that is working stops (Resume starts its current step again from the beginning), and imports and background jobs fail. So the script holds an update while:

- **a simulation run, an OSM or DEM import or a background job is queued or running** (background jobs are population, map data and street tile work and the like). It waits for as long as they take, with no time limit.
- **someone is working**: in the last 30 minutes a project was saved, a person used the app (an open tab that polls counts), or an agent called `/mcp`. It waits until it has been quiet for 30 minutes, but at most 6 hours, because agents can keep saving around the clock. After 6 hours it updates anyway, though still never while a run, import or job is open.
- **`data/updates/PAUSE` exists.** Create the file to stop updates (`touch data/updates/PAUSE`), and delete it to let them go on.
- **it cannot read the database.** A failed check counts as busy and as an open run, so it holds rather than update without knowing.

While it holds, it checks again every 10 minutes. When it is quiet (or the 6 hours are over), it builds the new image first, then checks again before the switch, since a build takes a while and someone may have started working in the meantime. `deploy/scripts/update` checks for open runs, imports and jobs once more right before the switch, after its own backup, and ends with `held` in `data/updates/status` if one has started; the script then tries again 10 minutes later.

Only one copy of the script runs at a time: a second one started in the same folder ends at once.

## Starting it

Run it from the folder with `compose.yaml` and `.env`, as the same user that runs `docker compose` there. It runs until stopped, so start it somewhere that outlives your terminal, for example a tmux session:

```bash
tmux new-session -d -s msl-autoupdate -c /path/to/mobsimlab deploy/scripts/auto-update
```

or a systemd user service (`~/.config/systemd/user/mobsimlab-auto-update.service`, then `systemctl --user enable --now mobsimlab-auto-update`; run `loginctl enable-linger` once so it runs without a login):

```ini
[Unit]
Description=Keep MobSimLab on the latest main

[Service]
WorkingDirectory=/path/to/mobsimlab
ExecStart=/path/to/mobsimlab/deploy/scripts/auto-update
Restart=on-failure

[Install]
WantedBy=default.target
```

To stop it, end the tmux session or the service. Do not stop it while an update runs (`data/updates/status` starts with `running`; the update holds `data/updates/.lock`, so a status left on `running` by an update that was killed does not block later ones): stopping the script can stop the update halfway, and nothing would log how it ended. Use `PAUSE` to hold updates without stopping the script.

Each check writes one line to `data/updates/auto-update.log`, which says what it saw and why it updated or waited. The updates' own logs are `data/updates/update-*.log`, and the app container's log from before each update is kept in `data/logs/`.

## Settings

All optional, as environment variables of the script:

| Variable | Default | What it sets |
| --- | --- | --- |
| `MOBSIMLAB_UPDATE_ROOT` | the checkout the script is in | The folder with `compose.yaml` and `.env`. |
| `MOBSIMLAB_AUTO_UPDATE_CHECK_MINUTES` | 60 | Time between checks, at least 1. |
| `MOBSIMLAB_AUTO_UPDATE_RETRY_MINUTES` | 10 | Time between checks while an update is held or a build failed, at least 1. |
| `MOBSIMLAB_AUTO_UPDATE_QUIET_MINUTES` | 30 | How long nobody may have been busy before an update. |
| `MOBSIMLAB_UPDATE_MAX_WAIT_HOURS` | 6 | How long an update waits on busy people and agents before it goes ahead. Open runs, imports and jobs hold it with no limit. |
| `MOBSIMLAB_UPDATE_BUILD_MINUTES` | 120 | Longest the build before the switch may take, at least 1 (also used by `deploy/scripts/update`). |
| `MOBSIMLAB_AUTO_UPDATE_ONCE` | 0 | `1` makes one check and ends, for running it from cron or a systemd timer instead of as a loop. |

A value that is not a whole number, or is below the least allowed, is ignored and the default used. The settings of `deploy/scripts/update` (backups, images kept, time limits) apply to the updates it starts.

The script needs `git`, `flock` (util-linux) and `docker` with the compose plugin. If `docker` is not on `PATH`, it also looks in `~/.local/bin`. It reads the database through the `postgres` service of `compose.yaml` and finds the app as its `mobsimlab` service.

`deploy/scripts/test-auto-update` tests the script against a stand-in for Docker and needs only bash, git and flock.
