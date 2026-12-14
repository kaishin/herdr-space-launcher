// Spaces: open a project as a new space. Two faces of one mod:
//   props { toolbar: true }  the tab-bar button; it opens the launcher below itself.
//   anything else            the launcher popup: live search, Git status, ↵ to open.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, Scrollbar, ScrollHandle } from "gpui-base";
import { exec, hc, readTextFile, props, theme, spaces, machines, panes, run, openOverlay, closeOverlay, shared, setShared, home, pickFolder, checking } from "herdr";
import {
  KEY, REMOTE_OPENED_KEY, ALL_MACHINES,
  projectKey, readList, addProjects, removeProject, markOpened, markRemoteOpened,
  mergeProjects, mergeMachines, machineOfflineLabel, filterByMachine,
  search, spaceFor, statusLabel, basename, tilde,
} from "./model.js";
import { listMachines, readRemoteProjects, readStatus, readStatuses, seedPaths } from "./client.js";
import { MOD, button, icon } from "./ui.js";

const WIDTH = 640, HEIGHT = 500, ROW = 44;
// Popups size to their content, so the list needs a definite height. Like the picker's,
// it grows with its rows up to 320px. The add row is 32px plus a 4px gap.
const LIST_MAX = 320, ADD_ROW = 36, EMPTY_ROW = 52;

// In-memory cache shared across popup opens in this session (kept out of module top level).
function getRemoteCache() {
  if (checking()) return { coreMachines: [], envs: {}, projects: {} };
  const sym = Symbol.for("space-launcher.remoteCache.v1");
  return (globalThis[sym] ??= { coreMachines: [], envs: {}, projects: {} });
}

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
    this.cache = getRemoteCache();
    this.coreMachines = this.cache.coreMachines;
    this.machineFilter = ALL_MACHINES;
    this.statuses = {};
    this.refreshSeq = 0;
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
    if (!checking()) cx.timer.after(120, () => this.input.focus());
    this.refresh(cx);
  }

  remoteMachines() {
    return mergeMachines(this.coreMachines, machines(), spaces());
  }

  projects() {
    return mergeProjects(readList(shared(KEY)), this.cache.projects, shared(REMOTE_OPENED_KEY));
  }

  scopedProjects() {
    return filterByMachine(this.projects(), this.machineFilter);
  }

  rows() {
    return search(this.scopedProjects(), this.query, this.statuses);
  }

  canAdd() {
    return this.machineFilter === ALL_MACHINES || this.machineFilter === null;
  }

  setFilter(scope, cx) {
    if (this.machineFilter === scope) return;
    this.machineFilter = scope;
    this.at = 0;
    this.scroll.scroll_to_item(0);
    this.input.focus();
    cx.notify();
  }

  cycleFilter(delta, cx) {
    const remotes = this.remoteMachines();
    if (!remotes.length) return;
    const scopes = [ALL_MACHINES, null, ...remotes.map(m => m.name)];
    const i = Math.max(0, scopes.indexOf(this.machineFilter));
    this.setFilter(scopes[(i + delta + scopes.length) % scopes.length], cx);
  }

  refresh(cx) {
    if (checking()) return;
    const seq = ++this.refreshSeq;
    this.loading = true;
    cx.spawn(async cx => {
      const localItems = readList(shared(KEY)).map(p => ({ path: p.path, machine: null }));
      const localJob = readStatuses(exec, localItems, (item, status) => {
        if (seq !== this.refreshSeq) return;
        this.statuses[projectKey(item.path, null)] = status;
        cx.notify();
      });

      const remoteJob = (async () => {
        const listed = await listMachines(hc);
        if (seq !== this.refreshSeq) return;
        if (listed !== null) {
          this.coreMachines = listed;
          this.cache.coreMachines = listed;
        }
        const remotes = this.remoteMachines();
        const known = new Set(remotes.map(m => m.name));
        for (const name of Object.keys(this.cache.projects)) if (!known.has(name)) delete this.cache.projects[name];
        for (const name of Object.keys(this.cache.envs)) if (!known.has(name)) delete this.cache.envs[name];
        cx.notify();

        await Promise.all(remotes.map(async m => {
          if (!m.connected) {
            const error = machineOfflineLabel(m) || "offline";
            for (const p of this.cache.projects[m.name] || []) {
              this.statuses[projectKey(p.path, m.name)] = { repo: false, offline: true, error };
            }
            cx.notify();
            return;
          }
          const res = await readRemoteProjects(exec, readTextFile, m.name, this.cache.envs[m.name]);
          if (seq !== this.refreshSeq) return;
          if (res.env) this.cache.envs[m.name] = res.env;
          if (res.projects === null) {
            for (const p of this.cache.projects[m.name] || []) {
              this.statuses[projectKey(p.path, m.name)] = { repo: false, offline: true, error: res.error || "offline" };
            }
            cx.notify();
            return;
          }
          this.cache.projects[m.name] = res.projects;
          cx.notify();
          await readStatuses(exec, res.projects, (item, status) => {
            if (seq !== this.refreshSeq) return;
            this.statuses[projectKey(item.path, item.machine)] = status;
            cx.notify();
          });
        }));
      })();

      await Promise.all([localJob, remoteJob]);
      if (seq === this.refreshSeq) {
        this.loading = false;
        cx.notify();
      }
    });
  }

  close() { if (props()?.overlay) closeOverlay(props().overlay); }

  open(project, fresh, _cx) {
    if (!project || this.done) return;
    const k = projectKey(project.path, project.machine);
    const st = this.statuses[k];
    if (st?.missing || st?.offline) return;
    if (project.machine) {
      const info = this.remoteMachines().find(m => m.name === project.machine);
      if (info && !info.ready) return;
    }
    this.done = true;
    this.close();
    const there = fresh ? null : spaceFor(project.path, spaces(), panes(), project.machine);
    if (there) run("space.select", { id: there.id });
    // Unnamed, like the shipped worktree mod: Herdr names it after the repo, else the folder.
    else run("space.new", { folder: project.path, machine: project.machine || "" });
    if (project.machine) setShared(REMOTE_OPENED_KEY, markRemoteOpened(shared(REMOTE_OPENED_KEY), project.machine, project.path));
    else setShared(KEY, markOpened(shared(KEY), project.path));
  }

  remove(project, cx) {
    if (!project || project.machine) return;
    setShared(KEY, removeProject(shared(KEY), project.path));
    delete this.statuses[projectKey(project.path, null)];
    this.at = Math.max(0, Math.min(this.at, this.rows().length - 1));
    cx.notify();
  }

  add(cx) {
    if (!this.canAdd()) return;
    cx.spawn(async cx => {
      const folder = await pickFolder({ prompt: "Add a project folder" });
      if (!folder) return;
      setShared(KEY, addProjects(shared(KEY), [folder]));
      this.statuses[projectKey(folder, null)] = await readStatus(exec, folder);
      this.input.set_value("");
      this.query = "";
      const targetKey = projectKey(folder, null);
      this.at = Math.max(0, this.rows().findIndex(p => !p.machine && projectKey(p.path, null) === targetKey));
      this.scroll.scroll_to_item(this.at);
      this.input.focus();
      cx.notify();
    });
  }

  // The selection runs over the matching projects, then the add row (when local/All).
  pick(fresh, cx) {
    const rows = this.rows();
    if (this.at < rows.length) this.open(rows[this.at], fresh, cx);
    else if (this.canAdd()) this.add(cx);
  }

  key(e, cx) {
    const rows = this.rows(), canAdd = this.canAdd(), n = rows.length + (canAdd ? 1 : 0);
    if (e.key === "escape") return this.close();
    if (e.key === "tab" && this.remoteMachines().length > 0) {
      this.cycleFilter(e.modifiers?.shift ? -1 : 1, cx);
      cx.stop_propagation();
      return;
    }
    if (e.keystroke === "cmd-enter") this.pick(true, cx);
    else if (e.keystroke === "cmd-backspace" && rows[this.at] && !rows[this.at].machine) this.remove(rows[this.at], cx);
    else if ((e.key === "down" || e.key === "up") && n > 0) {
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

  renderMachineBar(t, remotes) {
    const pill = (id, scope, label, opts = {}) => {
      const active = this.machineFilter === scope;
      const offline = opts.connected === false;
      const dotColor = opts.state === "needs_login" ? t.blocked : offline ? t.dim : t.ansi2;
      return h_flex().id(id).h(24).px(8).gap(5).flex_none().items_center().rounded(6).text_size(11.5).cursor_pointer()
        .text_color(active ? t.foreground : offline ? t.dim : t.muted)
        .when(active, e => e.bg(t.selected).font_medium())
        .when(!active, e => e.hover(s => s.bg(t.hover).text_color(t.foreground)))
        .when(Boolean(opts.tooltip), e => e.tooltip(opts.tooltip))
        .on_click((_e, cx) => this.setFilter(scope, cx))
        .when(Boolean(opts.icon), e => e.child(svg(`mods/workspace-chrome/${opts.icon}.svg`).size(12).flex_none()))
        .child(label)
        .when(opts.dot, e => e.child(div().size(6).rounded(3).flex_none().bg(dotColor)));
    };
    return h_flex().flex_none().flex_wrap().gap(5).items_center()
      .child(pill("machine-all", ALL_MACHINES, "All"))
      .child(pill("machine-local", null, "This computer", { icon: "monitor" }))
      .children(remotes.map(m => pill(
        `machine-remote-${m.name}`, m.name, m.name,
        {
          icon: "server", dot: true, connected: m.connected, state: m.state,
          tooltip: m.connected ? `${m.name} · connected` : `${m.name} · ${machineOfflineLabel(m)}`,
        },
      )));
  }

  // Styled after the shipped ⌘P picker: same frame, padding, title, search field and row
  // shape, so the two popups read as one family.
  renderLauncher(cx) {
    const t = theme();
    const remotes = this.remoteMachines();
    const multi = remotes.length > 0;
    if (this.machineFilter !== ALL_MACHINES && this.machineFilter !== null && !remotes.some(m => m.name === this.machineFilter)) {
      this.machineFilter = ALL_MACHINES;
    }
    const scoped = this.scopedProjects(), rows = this.rows(), n = rows.length;
    const canAdd = this.canAdd();
    const maxAt = canAdd ? n : Math.max(0, n - 1);
    this.at = Math.max(0, Math.min(this.at, maxAt));
    const spaceList = spaces(), paneList = panes();
    const count = n === scoped.length ? `${scoped.length} projects` : `${n} of ${scoped.length}`;
    const listHeight = Math.min(LIST_MAX, n * ROW + (canAdd ? ADD_ROW : 0) + (n ? 0 : EMPTY_ROW));
    const selectedMachine = typeof this.machineFilter === "string" && this.machineFilter !== ALL_MACHINES
      ? remotes.find(m => m.name === this.machineFilter) : null;

    const row = (p, i) => {
      const k = projectKey(p.path, p.machine);
      const s = this.statuses[k], on = i === this.at, there = spaceFor(p.path, spaceList, paneList, p.machine);
      const info = p.machine ? remotes.find(m => m.name === p.machine) : null;
      const offline = Boolean(s?.offline || (info && !info.connected));
      const unavailable = Boolean(s?.missing || offline || (info && !info.ready));
      const offlineText = machineOfflineLabel(info) || s?.error || "offline";
      const label = offline ? offlineText : statusLabel(s);
      const dirty = !offline && s?.repo && s.changed > 0;
      const bad = !offline && (s?.missing || s?.conflicts > 0);
      const needsLogin = offline && info?.state === "needs_login";
      const showRemove = !p.machine && (on || this.hovered === k);
      const homeDir = p.machine ? (this.cache.envs[p.machine]?.home || "") : this.home;
      return h_flex().id(`project-${i}`).flex_none().h(ROW).mx(4).px(10).gap(10).items_center().rounded(7)
        .when(!unavailable, e => e.cursor_pointer())
        .when(on, e => e.bg(t.hover)).hover(st => st.bg(t.hover))
        .on_hover((hovered, cx) => { const next = hovered ? k : this.hovered === k ? null : this.hovered; if (next !== this.hovered) { this.hovered = next; cx.notify(); } })
        .on_click((_e, cx) => this.open(p, false, cx))
        .child(svg(icon(s?.repo ? "git-branch" : "folder")).size(13).flex_none().text_color(unavailable ? t.dim : t.muted))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(h_flex().gap(7).items_center().min_w(0)
            .child(div().min_w(0).truncate().text_color(unavailable ? t.dim : t.foreground).when(Boolean(there), d => d.font_semibold()).child(basename(p.path)))
            .when(Boolean(there), e => e.child(div().flex_none().text_size(11).text_color(t.accent).child("open")))
            .when(multi, e => e.child(h_flex().flex_none().px(5).h(17).gap(4).items_center().rounded(4).bg(t.raised)
              .text_size(10.5).text_color(p.machine ? t.muted : t.dim)
              .child(svg(`mods/workspace-chrome/${p.machine ? "server" : "monitor"}.svg`).size(10).flex_none())
              .child(p.machine || "local"))))
          .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(tilde(p.path, homeDir))))
        .child(v_flex().flex_none().max_w(200).items_end().gap(1)
          .when(Boolean(!offline && s?.repo), e => e.child(h_flex().gap(6).items_center().min_w(0).text_size(11).text_color(t.muted)
            .child(div().min_w(0).truncate().child(s.branch || (s.oid ? `detached ${s.oid.slice(0, 7)}` : "no commits")))
            .when(s.ahead > 0, e => e.child(div().flex_none().text_color(t.dim).child(`↑${s.ahead}`)))
            .when(s.behind > 0, e => e.child(div().flex_none().text_color(t.dim).child(`↓${s.behind}`)))))
          .child(h_flex().gap(5).items_center().text_size(11).text_color(bad ? t.ansi1 : needsLogin ? t.blocked : dirty ? t.muted : t.dim)
            .when(Boolean(dirty), e => e.child(div().size(6).rounded(3).bg(bad ? t.ansi1 : t.ansi3)))
            .child(offline || s ? label : "…")))
        .when(canAdd, e => e.child(div().flex_none().w(22).when(showRemove, el => el.child(
          button(`remove-${i}`, "", cx => this.remove(p, cx), { icon: "x", small: true, tooltip: "Remove from the list (⌘⌫)" })))));
    };
    // The picker's "+ new space" row, for adding a local folder. It is the last pickable row.
    const addRow = h_flex().id("add-folder").flex_none().mx(4).mt(4).px(10).h(32).items_center().rounded(7).gap(8)
      .text_color(t.muted).cursor_pointer().when(this.at === n, e => e.bg(t.hover)).hover(s => s.bg(t.hover))
      .on_click((_e, cx) => this.add(cx))
      .child(div().w(13).flex_none().child("+")).child("add folder…");

    const emptyCopy = () => {
      if (selectedMachine && !selectedMachine.connected) {
        const why = machineOfflineLabel(selectedMachine);
        return [
          `${selectedMachine.name} is ${why}`,
          selectedMachine.state === "needs_login"
            ? `Run hc machine login ${selectedMachine.name} to connect.`
            : "Projects will load once the machine reconnects.",
        ];
      }
      if (scoped.length) {
        return ["No matching projects", multi ? "Search matches names, paths, machines and branches." : "Search matches names, paths and branches."];
      }
      if (selectedMachine) {
        if (this.loading && !(selectedMachine.name in this.cache.projects)) {
          return ["Loading projects…", `Reading project list from ${selectedMachine.name}.`];
        }
        return [`No projects on ${selectedMachine.name}`, `Add folders in Spaces on ${selectedMachine.name} to see them here.`];
      }
      return ["No projects yet", "Add a folder to start the list."];
    };
    const [emptyTitle, emptyDetail] = emptyCopy();
    const emptyRow = v_flex().flex_none().h(EMPTY_ROW).px(14).justify_center().gap(3)
      .child(div().text_color(t.muted).child(emptyTitle))
      .child(div().text_size(11).text_color(t.dim).child(emptyDetail));

    const hints = [
      ...(multi ? ["Tab machine"] : []),
      "↵ open",
      "⌘↵ new space",
      ...(canAdd ? ["⌘⌫ remove"] : []),
    ].join(" · ");

    return v_flex().id("space-launcher").track_focus(this.handle).w_full().min_h(0).p(18).gap(10)
      .bg(t.popover).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => this.key(e, cx))
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().text_size(15).font_semibold().child("Spaces"))
        .child(div().text_size(11).text_color(t.dim).child(count))
        .child(button("refresh", "", cx => this.refresh(cx), { icon: "refresh", small: true, enabled: !this.loading, tooltip: "Read Git status again" }))
        .child(div().id("launcher-esc").px(6).py(2).rounded(5).text_size(11).text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.close()).child("Esc")))
      .when(multi, e => e.child(this.renderMachineBar(t, remotes)))
      .child(h_flex().h(36).flex_none().px(10).gap(8).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background)
        .child(svg("mods/workspace-chrome/search.svg").size(15).text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)))
      .child(div().relative().flex_none().h(listHeight).mb(2)
        .child(v_flex().id("project-list").size_full().overflow_y_scroll().track_scroll(this.scroll)
          .children(rows.map(row)).when(!n, e => e.child(emptyRow)).when(canAdd, e => e.child(addRow)))
        .child(Scrollbar.vertical("project-list").absolute().inset_0()))
      .child(h_flex().justify_end().text_size(11).text_color(t.dim).child(hints));
  }
}
