# Spaces for Herdr

A project launcher for the [Herdr](https://herdr.dev) desktop app. A key (or an optional tab-bar button) opens a list of your projects (Git repositories or plain folders) with live search and Git status. Press Enter to open one as a space.

> **No keys or layout included.** Bind a key to `mod.open:SpaceLauncher` (below), or add the optional toolbar block to your own layout.

## What it does

- Lists projects with name, path, branch, ahead/behind, and **clean** / **N changed** / **N conflicted**. Plain folders say **folder**; a deleted folder says **missing** and cannot be opened.
- Live search over name, path and branch. Every word must match. Name matches rank first, then path, then branch, then a loose in-order match on the name (`cnjr` finds Conjure). With no query, the most recently opened projects come first.
- **Enter** goes to the space that already shows the project (tagged **open**), else starts a new local space there. **⌘Enter** always starts a new space. New spaces are unnamed, as in the shipped worktree mod: Herdr names them after the repo, else the folder.
- The last row, **+ add folder…**, adds a project with the system folder picker. **×** (or **⌘⌫**) removes the selected project from the list. It never touches the folder.
- Git status is read when the popup opens (at most six `git status` processes at once). Refresh reads it again.

## Where the list lives

Herdr shared state, key `space-launcher.projects.v1`, which Herdr persists in `~/.config/herdr-app/shared.json`:

```json
{ "projects": [{ "path": "/Users/you/Developer/Projects/app", "added": 0, "opened": 1763830000000 }] }
```

The first copy that runs fills the list once from the child folders of `~/Developer/Projects` (`SEED_ROOTS` in `model.js`). An empty result is saved too, so it does not rescan. To reseed, quit Herdr, delete that one key from `shared.json`, and start Herdr again. Do not delete `shared.json`; it belongs to every mod.

## Open it with a key

The popup opens where the built-in ⌘P picker does: top center, 40px down, 640px wide.

```json
{ "global": { "cmd-alt-p": "mod.open:SpaceLauncher" } }
```

Press the key again to close it.

## Optional: a toolbar button

Append this block to the row that holds your tab bar, after the other toolbar buttons, so it sits at the top right:

```json
{
  "id": "spaces-button",
  "type": "block",
  "size": { "px": 86 },
  "window_drag": true,
  "content": { "mod": "SpaceLauncher", "props": { "toolbar": true } }
}
```

The popup then drops from the button.

## Install

```sh
python3 scripts/install.py
herdr-app check ~/.config/herdr-app/mods/SpaceLauncher
```

The installer copies only `mods/SpaceLauncher/` and refuses a folder it did not install. It honors `HERDR_APP_HOME` and never writes layouts, settings or keys.

## Validate

```sh
npm test        # Node 20+, no dependencies
npm run check   # herdr-app check mods/SpaceLauncher
```

## Access

| Scope | Access |
| --- | --- |
| Runs | `git -C <project> status` (read-only: `--no-optional-locks`, fsmonitor off) and, once, `find ~/Developer/Projects -maxdepth 1`. |
| Writes | Its shared-state key, and `space.new` / `space.select`. |
| Never does | Network requests, remote machines, changes to project folders. |

Local projects only. Remote machines are not listed or searched.

Licensed under the [MIT license](LICENSE). Icons: Lucide, ISC (`mods/SpaceLauncher/icons/LICENSE`).
