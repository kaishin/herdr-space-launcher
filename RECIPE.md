# Spaces

A key (`mod.open:SpaceLauncher`, e.g. ⌘⌥P) or an optional tab-bar **Spaces** button opens a popup that lists projects (Git repositories or plain folders) with live search and Git status. Enter opens the selected project as a space.

## What you see

- The toolbar button looks like the Git and Review buttons: Lucide `layers` icon and "Spaces".
- A 640 × 500 popup at the ⌘P picker's spot (top center, 40px down), or below the toolbar button. Styled after the ⌘P picker: title, project count, Refresh, an Esc chip, an optional machine filter bar (when remote `hc` machines exist), and the picker's search field with the keyboard. Then a list up to 320px tall that ends in a "+ add folder…" row (on All / This computer), and the key hints.
- Each row: repository or folder icon, name, optional **open** pill, machine badge (when remote machines exist), tilde path, branch with ahead/behind, and **clean**, **N changed**, **N conflicted**, **folder**, **missing**, **offline**, or **needs login**.

## How it behaves

- Search over name, path, machine and branch; every word must match. Name hits rank above path, then machine, then branch, then a loose in-order match. With no query, the most recently opened come first, then by name.
- ↑/↓ move; Tab/⇧Tab cycle the machine filter; Enter goes to the open space on that machine or starts `space.new {folder, machine}` with no name. ⌘Enter always starts a new space. ⌘⌫ or × removes a local project from the list only. Esc closes.
- Local projects live in shared state `space-launcher.projects.v1` as `{ projects: [{ path, added, opened }] }`. If the key is absent, the first copy seeds it from the child folders of `~/Developer/Projects`, once, and saves an empty result too. Remote projects are read from each connected machine's own `shared.json` (read-only); local recency for remote opens is stored in `space-launcher.remote-opened.v1`.
- Git status: `git -C <path> --no-optional-locks -c core.fsmonitor=false status --porcelain=v2 --branch -z`, at most six per machine at once, when the popup opens and on Refresh.

## Built from

`mods/SpaceLauncher/`:

- `main.js`: one `View` with two faces. `props.toolbar` renders the button. It records the button's bounds on mouse down and opens a `popup` at its bottom-right edge. Any other props render the launcher with top machine pills and row badges when remote `hc` machines are present.
- `model.js`: pure list editing, remote `shared.json` parsing, machine merging/filtering, status parsing, search ranking, machine-aware `spaceFor`, labels.
- `client.js`: `readStatus`, `readStatuses` (per-machine pool), `seedPaths`, `listMachines`, `readRemoteEnvironment`, and `readRemoteProjects` through injected Herdr functions.
- `ui.js`: the Codewalker/Git control family (`button`), `MOD` and icon paths.
- `mod.json`: `place: none`; overlay popup `at: "top"`, `offset: 40`, 640 × 500 (the picker's spot and width), for `mod.open:SpaceLauncher`.
- `icons/`: Lucide SVGs with their license.

## Watch out

- Do not name the folder `Spaces`: on a case-insensitive disk it is the shipped `spaces` mod.
- A popup sizes to its content: a `flex_1` list collapses to zero. Keep the explicit list height (rows × 44 + addRow, at most 320).
- `git -C` walks up, so a plain folder inside a repository reports that repository's status.
- Remote machines own their own project lists in their `shared.json`; this mod never writes to remote machines or adds remote folders from another machine.

## Done when

1. `npm test` passes.
2. `herdr-app check mods/SpaceLauncher` passes, and `herdr-app status` shows no SpaceLauncher error.
3. The toolbar button and the popup are visible in a `herdr-app shot`, with branches and statuses filled in.
