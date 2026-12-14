# Design

A Navigate surface in the visual family of the Git and Codewalker mods (`../herdr-git-mod/DESIGN.md`) and the shipped worktree picker. No private palette or identity.

- Host theme and UI font throughout. Herdr draws the popup frame; the mod fills it with `popover`.
- Toolbar entry: 26px ghost, 8px padding, 14px Lucide `layers` icon, 5px gap, 12px label "Spaces". It is the same as the Git and Review buttons beside it, in an 86px block with 10px right padding.
- Popup 640 wide at the shipped picker's spot (top, offset 40), styled after the picker so ⌘P and ⌘⌥P read as one family: `popover` fill, 18px padding, 10px gaps.
- Header: "Spaces" (15px semibold), project count (11px dim), small Refresh ghost, and the picker's "Esc" chip (11px dim, 5px corners, hover fill).
- Machine filter bar (shown only when remote `hc` machines exist): wrapping row of 24px pills (`All`, `This computer` with monitor icon, and each remote machine with server icon and a 6px status dot). `Tab` / `⇧Tab` cycles the filter.
- Search field: the picker's, 36px tall, 9px corners, accent border, `background` fill, 15px search glyph, 12.8px text.
- List: grows with its rows up to 320px, as the picker's does. Popups size to their content, so the list has an explicit height. Rows are 44px (two lines, for the Git facts), inset 4px, 7px corners, 10px padding. The selected and hovered rows use `hover`, as in the picker. Columns: 13px icon (`git-branch` for repositories, `folder` otherwise); name (13px) with optional `open` label and (when remote machines exist) a 17px `raised` machine badge (`local` or remote machine name) over tilde path (11px dim); on the right, branch with dim ↑/↓ counts (11px muted) over the status.
- Status is factual and quiet: **clean** in dim; **N changed** muted with a 6px `ansi3` dot; **offline** in dim; **needs login** in `blocked`; conflicts and missing folders are the only `ansi1` text. A project that an existing space on the same machine already shows has a semibold name and an 11px accent "open" label, like the picker's "needs you".
- The remove × (22px small ghost) appears only on local rows when selected or hovered.
- The last row is the picker's "+ new space" shape: 32px, muted "+ add folder…", keyboard-selectable, shown on `All` and `This computer` (omitted when filtered to a remote machine). Below the list, right-aligned 11px dim hints.
- No decorative animation and no polling: Git status is read once per open, and on Refresh.
