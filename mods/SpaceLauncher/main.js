// Spaces: open a project as a new space. Two faces of one mod:
//   props { toolbar: true }  the tab-bar button; it opens the launcher below itself.
//   anything else            the launcher popup: live search, Git status, ↵ to open.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, Scrollbar, ScrollHandle } from "gpui-base";
import { exec, props, theme, spaces, panes, run, openOverlay, closeOverlay, shared, setShared, home, pickFolder, checking } from "herdr";
import { KEY, readList, addProjects, removeProject, markOpened, search, spaceFor, statusLabel, basename, tilde } from "./model.js";
import { readStatus, readStatuses, seedPaths } from "./client.js";
import { MOD, button, icon, stop, tint } from "./ui.js";

const WIDTH = 640, HEIGHT = 460, ROW = 44;
// Popups size to their content, so the list needs a definite height. Like the picker's,
// it grows with its rows up to 320px. The add row is 32px plus a 4px gap.
const LIST_MAX = 320, ADD_ROW = 36, EMPTY_ROW = 52;

// The first copy to run fills the list from the seed roots, once. An empty result is
// saved too, so a machine without ~/Developer/Projects doesn't rescan every start.
function seed(cx, then) {
  if (shared(KEY) != null || checking()) return;
  cx.spawn(async cx => {
    const paths = await seedPaths(exec, home());
    if (shared(KEY) == null) setShared(KEY, addProjects(null, paths, 0));
    then?.(cx);
    cx.notify();
  });
}

export default class SpaceLauncher extends View {
  init(_props, cx) {
    const p = props() || {};
    this.toolbar = p.toolbar === true;
    seed(cx, cx => this.toolbar || this.refresh(cx));
    if (this.toolbar) { this.anchor = null; return; }
    this.home = home();
    this.statuses = {};
    this.query = "";
    this.at = 0;
    this.hovered = null;
    this.done = false;
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Open a project by name or path…" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); this.at = 0; this.scroll.scroll_to_item(0); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.pick(false, cx));
    this.handle.focus();
    this.input.focus();
    // A popup takes the keyboard a frame after it mounts; ask again once it has.
    cx.timer.after(120, () => this.input.focus());
    this.refresh(cx);
  }

  projects() { return readList(shared(KEY)); }
  rows() { return search(this.projects(), this.query, this.statuses); }

  refresh(cx) {
    if (checking()) return;
    this.loading = true;
    cx.spawn(async cx => {
      await readStatuses(exec, this.projects().map(p => p.path), (path, status) => { this.statuses[path] = status; cx.notify(); });
      this.loading = false;
      cx.notify();
    });
  }

  close() { if (props()?.overlay) closeOverlay(props().overlay); }

  open(project, fresh, _cx) {
    if (!project || this.done || this.statuses[project.path]?.missing) return;
    this.done = true;
    this.close();
    const there = fresh ? null : spaceFor(project.path, spaces(), panes());
    if (there) run("space.select", { id: there.id });
    // Unnamed, like the shipped worktree mod: Herdr names it after the repo, else the folder.
    else run("space.new", { folder: project.path, machine: "" });
    setShared(KEY, markOpened(shared(KEY), project.path));
  }

  remove(project, cx) {
    setShared(KEY, removeProject(shared(KEY), project.path));
    delete this.statuses[project.path];
    this.at = Math.max(0, Math.min(this.at, this.rows().length - 1));
    cx.notify();
  }

  add(cx) {
    cx.spawn(async cx => {
      const folder = await pickFolder({ prompt: "Add a project folder" });
      if (!folder) return;
      setShared(KEY, addProjects(shared(KEY), [folder]));
      this.statuses[folder] = await readStatus(exec, folder);
      this.input.set_value("");
      this.query = "";
      this.at = Math.max(0, this.rows().findIndex(p => p.path === folder.replace(/\/+$/, "")));
      this.scroll.scroll_to_item(this.at);
      this.input.focus();
      cx.notify();
    });
  }

  // The selection runs over the matching projects, then the add row (index rows.length).
  pick(fresh, cx) {
    const rows = this.rows();
    if (this.at >= rows.length) this.add(cx);
    else this.open(rows[this.at], fresh, cx);
  }

  key(e, cx) {
    const rows = this.rows(), n = rows.length + 1;
    if (e.key === "escape") return this.close();
    if (e.keystroke === "cmd-enter") this.pick(true, cx);
    else if (e.keystroke === "cmd-backspace" && rows[this.at]) this.remove(rows[this.at], cx);
    else if (e.key === "down" || e.key === "up") {
      this.at = (this.at + (e.key === "down" ? 1 : n - 1)) % n;
      this.scroll.scroll_to_item(this.at);
    } else return;
    cx.stop_propagation();
    cx.notify();
  }

  render(cx) {
    return this.toolbar ? this.renderButton() : this.renderLauncher(cx);
  }

  // The tab-bar entry, styled like the Git and Review buttons beside it.
  renderButton() {
    const t = theme();
    return h_flex().size_full().pr(10).justify_end().items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(h_flex().id("open-spaces").h(26).px(8).gap(5).flex_none().items_center().rounded(6).text_size(12)
        .text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
        .tooltip("Open a project as a space").accessibility_label("Open a project as a space")
        // Remember where the button is, so the popup drops from it rather than from the pointer.
        .on_mouse_down("left", (e, cx) => { this.anchor = e.bounds || null; cx.stop_propagation(); })
        .on_click(() => {
          const b = this.anchor;
          const at = b ? { x: Math.max(8, Math.round(b.x + b.width - WIDTH)), y: Math.round(b.y + b.height + 6) } : "pointer";
          openOverlay({ mod: MOD, kind: "popup", width: WIDTH, height: HEIGHT, at, props: { launcher: true } });
        })
        .child(svg(icon("layers")).size(14)).child("Spaces"));
  }

  // Styled after the shipped ⌘P picker: same frame, padding, title, search field and row
  // shape, so the two popups read as one family.
  renderLauncher(cx) {
    const t = theme();
    const all = this.projects(), rows = this.rows(), n = rows.length;
    this.at = Math.max(0, Math.min(this.at, n));
    const spaceList = spaces(), paneList = panes();
    const count = n === all.length ? `${all.length} projects` : `${n} of ${all.length}`;
    const listHeight = Math.min(LIST_MAX, n * ROW + ADD_ROW + (n ? 0 : EMPTY_ROW));

    const row = (p, i) => {
      const s = this.statuses[p.path], on = i === this.at, there = spaceFor(p.path, spaceList, paneList);
      const label = statusLabel(s), dirty = s?.repo && s.changed > 0, bad = s?.missing || s?.conflicts > 0;
      const showRemove = on || this.hovered === p.path;
      return h_flex().id(`project-${i}`).flex_none().h(ROW).mx(4).px(10).gap(10).items_center().rounded(7).cursor_pointer()
        .when(on, e => e.bg(t.hover)).hover(st => st.bg(t.hover))
        .on_hover((hovered, cx) => { const next = hovered ? p.path : this.hovered === p.path ? null : this.hovered; if (next !== this.hovered) { this.hovered = next; cx.notify(); } })
        .on_click((_e, cx) => this.open(p, false, cx))
        .child(svg(icon(s?.repo ? "git-branch" : "folder")).size(13).flex_none().text_color(s?.missing ? t.dim : t.muted))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(h_flex().gap(8).items_center().min_w(0)
            .child(div().min_w(0).truncate().text_color(s?.missing ? t.dim : t.foreground).when(Boolean(there), d => d.font_semibold()).child(basename(p.path)))
            .when(Boolean(there), e => e.child(div().flex_none().text_size(11).text_color(t.accent).child("open"))))
          .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(tilde(p.path, this.home))))
        .child(v_flex().flex_none().max_w(200).items_end().gap(1)
          .when(Boolean(s?.repo), e => e.child(h_flex().gap(6).items_center().min_w(0).text_size(11).text_color(t.muted)
            .child(div().min_w(0).truncate().child(s.branch || (s.oid ? `detached ${s.oid.slice(0, 7)}` : "no commits")))
            .when(s.ahead > 0, e => e.child(div().flex_none().text_color(t.dim).child(`↑${s.ahead}`)))
            .when(s.behind > 0, e => e.child(div().flex_none().text_color(t.dim).child(`↓${s.behind}`)))))
          .child(h_flex().gap(5).items_center().text_size(11).text_color(bad ? t.ansi1 : dirty ? t.muted : t.dim)
            .when(Boolean(dirty), e => e.child(div().size(6).rounded(3).bg(bad ? t.ansi1 : t.ansi3)))
            .child(s ? label : "…")))
        .child(div().flex_none().w(22).when(showRemove, e => e.child(
          button(`remove-${i}`, "", cx => this.remove(p, cx), { icon: "x", small: true, tooltip: "Remove from the list (⌘⌫)" }))));
    };
    // The picker's "+ new space" row, for adding a folder. It is the last pickable row.
    const addRow = h_flex().id("add-folder").flex_none().mx(4).mt(4).px(10).h(32).items_center().rounded(7).gap(8)
      .text_color(t.muted).cursor_pointer().when(this.at === n, e => e.bg(t.hover)).hover(s => s.bg(t.hover))
      .on_click((_e, cx) => this.add(cx))
      .child(div().w(13).flex_none().child("+")).child("add folder…");
    const emptyRow = v_flex().flex_none().h(EMPTY_ROW).px(14).justify_center().gap(3)
      .child(div().text_color(t.muted).child(all.length ? "No matching projects" : "No projects yet"))
      .child(div().text_size(11).text_color(t.dim).child(all.length ? "Search matches names, paths and branches." : "Add a folder to start the list."));

    return v_flex().id("space-launcher").track_focus(this.handle).w_full().min_h(0).p(18).gap(10)
      .bg(t.popover).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => this.key(e, cx))
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().text_size(15).font_semibold().child("Spaces"))
        .child(div().text_size(11).text_color(t.dim).child(count))
        .child(button("refresh", "", cx => this.refresh(cx), { icon: "refresh", small: true, enabled: !this.loading, tooltip: "Read Git status again" }))
        .child(div().id("launcher-esc").px(6).py(2).rounded(5).text_size(11).text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.close()).child("Esc")))
      .child(h_flex().h(36).flex_none().px(10).gap(8).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background)
        .child(svg("mods/workspace-chrome/search.svg").size(15).text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)))
      .child(div().relative().flex_none().h(listHeight).mb(2)
        .child(v_flex().id("project-list").size_full().overflow_y_scroll().track_scroll(this.scroll)
          .children(rows.map(row)).when(!n, e => e.child(emptyRow)).child(addRow))
        .child(Scrollbar.vertical("project-list").absolute().inset_0()))
      .child(h_flex().justify_end().text_size(11).text_color(t.dim).child("↵ open · ⌘↵ new space · ⌘⌫ remove"));
  }
}
