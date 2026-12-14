// Pure project-list logic. No herdr imports, so node tests load it directly.

// Herdr persists this in shared.json; every copy (toolbar, popup) reads the same list.
// Only this computer's own projects live under KEY, so another machine reading our
// shared.json sees only our projects and never loops back its own.
export const KEY = "space-launcher.projects.v1";
// Local-only recency timestamps for remote projects opened from this window.
export const REMOTE_OPENED_KEY = "space-launcher.remote-opened.v1";
// Sentinel for "all machines" in the top filter bar (never a valid hc machine name).
export const ALL_MACHINES = "*";
// Folders whose children seed the list the first time the mod runs.
export const SEED_ROOTS = ["~/Developer/Projects"];
// Read-only Git: no index refresh, no fsmonitor daemon, no pager or prompt.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false"];
export const STATUS_ARGS = [...READ, "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=normal"];

const isAbsolute = path => typeof path === "string" && (path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path));
const normalize = path => path.replace(/\\/g, "/");
const clean = path => {
  const p = normalize(path);
  if (/^[A-Za-z]:\/+$/.test(p)) return p.slice(0, 3);
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
};

export const basename = path => clean(path).split("/").pop() || path;
export const expand = (path, home) => (path === "~" ? home : path.startsWith("~/") ? normalize(home).replace(/\/$/, "") + path.slice(1) : path);
export const tilde = (path, home) => {
  if (!home) return path;
  const p = normalize(path), h = normalize(home).replace(/\/+$/, "");
  return p === h || p.startsWith(h + "/") ? `~${p.slice(h.length)}` : path;
};
export const projectKey = (path, machine = null) => JSON.stringify([machine || null, clean(path)]);

// A stored list is `{ projects: [{ path, added, opened }] }`. Anything else reads as empty;
// duplicates and non-absolute paths are dropped, so a hand edit can't break the popup.
export function readList(value) {
  const seen = new Set(), out = [];
  for (const p of Array.isArray(value?.projects) ? value.projects : []) {
    if (!isAbsolute(p?.path)) continue;
    const path = clean(p.path);
    if (seen.has(path)) continue;
    seen.add(path);
    out.push({ path, added: Number(p.added) || 0, opened: Number(p.opened) || 0 });
  }
  return out;
}
const write = projects => ({ projects });
export function addProjects(value, paths, now = Date.now()) {
  const list = readList(value), have = new Set(list.map(p => p.path));
  for (const raw of paths) {
    if (!isAbsolute(raw)) continue;
    const path = clean(raw);
    if (have.has(path)) continue;
    have.add(path);
    list.push({ path, added: now, opened: 0 });
  }
  return write(list);
}
export const removeProject = (value, path) => write(readList(value).filter(p => p.path !== clean(path)));
export const markOpened = (value, path, now = Date.now()) => write(readList(value).map(p => (p.path === clean(path) ? { ...p, opened: now } : p)));

// Parse a remote machine's shared.json text and extract its SpaceLauncher project list.
export function parseSharedProjects(text, machine) {
  if (!text || typeof text !== "string") return [];
  try {
    const data = JSON.parse(text);
    return readList(data?.[KEY]).map(p => ({ ...p, machine: machine || null }));
  } catch {
    return [];
  }
}

export function readRemoteOpened(value) {
  const out = {};
  if (!value || typeof value.opened !== "object" || Array.isArray(value.opened)) return out;
  for (const [k, v] of Object.entries(value.opened)) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) out[k] = n;
  }
  return out;
}
export function markRemoteOpened(value, machine, path, now = Date.now()) {
  const opened = readRemoteOpened(value);
  opened[projectKey(path, machine)] = now;
  return { opened };
}

// Combine this computer's local projects with each remote machine's own list.
export function mergeProjects(localProjects, remoteByMachine = {}, remoteOpenedValue = null) {
  const remoteOpened = readRemoteOpened(remoteOpenedValue);
  const out = localProjects.map(p => ({ ...p, machine: null }));
  for (const machine of Object.keys(remoteByMachine).sort()) {
    for (const p of remoteByMachine[machine] || []) {
      const k = projectKey(p.path, machine);
      out.push({ ...p, machine, opened: Math.max(p.opened || 0, remoteOpened[k] || 0) });
    }
  }
  return out;
}

// Merge remote machines from `hc machine ls`, `herdr.machines()` and `herdr.spaces()`.
// Temporary sandboxes are excluded; local (`null`) is never returned here.
export function mergeMachines(coreMachines = [], layoutMachines = [], spaceList = []) {
  const byName = new Map();
  for (const m of coreMachines || []) {
    if (!m || m.temporary || typeof m.name !== "string" || !m.name) continue;
    byName.set(m.name, { name: m.name, state: m.state || "unreachable", why: m.why || null, layout: null });
  }
  for (const m of layoutMachines || []) {
    if (!m?.name) continue;
    const prev = byName.get(m.name) || { name: m.name, state: null, why: null, layout: null };
    prev.layout = m.layout || null;
    byName.set(m.name, prev);
  }
  for (const s of spaceList || []) {
    if (!s?.machine) continue;
    if (!byName.has(s.machine)) byName.set(s.machine, { name: s.machine, state: null, why: null, layout: null });
  }
  return [...byName.values()]
    .map(m => {
      const state = m.state || (m.layout === "ready" ? "connected" : m.layout === "loading" ? "connecting" : "unreachable");
      const connected = state === "connected";
      const ready = connected && m.layout !== "unavailable";
      return { name: m.name, state, why: m.why, layout: m.layout, connected, ready };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export function machineOfflineLabel(machineInfo) {
  if (!machineInfo || machineInfo.connected) return null;
  if (machineInfo.state === "needs_login") return "needs login";
  return (machineInfo.state || "offline").replace(/_/g, " ");
}

export function filterByMachine(projects, scope = ALL_MACHINES) {
  if (scope === ALL_MACHINES) return projects;
  return projects.filter(p => (p.machine || null) === (scope || null));
}

// `find <root> -mindepth 1 -maxdepth 1 -type d` output: visible child folders, sorted by name.
export function parseFolders(stdout) {
  return stdout.split("\n").map(s => s.trim()).filter(s => s.startsWith("/") && !basename(s).startsWith("."))
    .sort((a, b) => basename(a).localeCompare(basename(b), undefined, { sensitivity: "base" }));
}

// `git status --porcelain=v2 --branch -z`: branch (null when detached), ahead/behind and
// the number of changed paths (staged, unstaged, untracked and conflicted alike).
export function parseStatus(stdout) {
  const s = { branch: null, detached: false, oid: null, upstream: null, ahead: 0, behind: 0, changed: 0, conflicts: 0 };
  for (const record of stdout.split("\0")) {
    if (!record) continue;
    if (record.startsWith("# branch.head ")) {
      const head = record.slice(14);
      s.detached = head === "(detached)";
      s.branch = s.detached ? null : head;
    } else if (record.startsWith("# branch.oid ")) s.oid = record.slice(13) === "(initial)" ? null : record.slice(13);
    else if (record.startsWith("# branch.upstream ")) s.upstream = record.slice(18);
    else if (record.startsWith("# branch.ab ")) {
      const m = record.match(/\+(\d+) -(\d+)/);
      if (m) { s.ahead = Number(m[1]); s.behind = Number(m[2]); }
    } else if (/^[12u?] /.test(record)) {
      s.changed++;
      if (record[0] === "u") s.conflicts++;
    }
    // A rename record ("2 ...") is followed by its original path as a bare record;
    // it has no prefix, so the pattern above already skips it.
  }
  return s;
}

// Live search: every word must hit the name, path, machine or branch. Name hits rank first,
// then path, then machine, then branch; a loose in-order match on the name ranks last.
function subsequence(needle, hay) {
  let i = 0;
  for (const ch of hay) if (ch === needle[i] && ++i === needle.length) return true;
  return false;
}
function wordScore(word, name, path, branch, machine) {
  if (name === word) return 100;
  if (name.startsWith(word)) return 80;
  if (name.includes(word)) return 60;
  if (path.includes(word)) return 30;
  if (machine ? machine.includes(word) : word === "local") return 25;
  if (branch && branch.includes(word)) return 20;
  if (word.length > 1 && subsequence(word, name)) return 10;
  return 0;
}
export function score(project, query, status) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const name = basename(project.path).toLowerCase(), path = project.path.toLowerCase();
  const branch = status?.branch?.toLowerCase() || "";
  const machine = project.machine ? project.machine.toLowerCase() : "";
  let total = 0;
  for (const word of words) {
    const s = wordScore(word, name, path, branch, machine);
    if (!s) return 0;
    total += s;
  }
  return total;
}
// No query: most recently opened first, then by name. With a query: best match first.
export function search(projects, query, statuses = {}) {
  const byName = (a, b) => basename(a.path).localeCompare(basename(b.path), undefined, { sensitivity: "base" })
    || (a.machine || "").localeCompare(b.machine || "", undefined, { sensitivity: "base" });
  const statusOf = p => statuses[projectKey(p.path, p.machine)] ?? (!p.machine ? statuses[p.path] : undefined);
  return projects.map(p => ({ p, s: score(p, query, statusOf(p)) })).filter(r => r.s > 0)
    .sort((a, b) => b.s - a.s || b.p.opened - a.p.opened || byName(a.p, b.p)).map(r => r.p);
}

// A space on the same machine showing this project: its first terminal is at the path or
// inside it, else (no terminal yet) it was made there.
export function spaceFor(path, spaceList, paneList, machine = null) {
  const target = machine || null;
  const root = clean(path);
  const inside = cwd => cwd === root || cwd.startsWith(root + "/");
  for (const s of spaceList) {
    if ((s.machine || null) !== target) continue;
    const tabs = new Set((s.tabs || []).map(t => t.id));
    const cwd = paneList.find(p => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || "";
    if (cwd && inside(clean(cwd))) return s;
  }
  return null;
}

// One short, factual status label: what the row's right side says.
export function statusLabel(s) {
  if (!s) return "";
  if (s.error) return s.error;
  if (!s.repo) return "folder";
  if (s.conflicts) return `${s.conflicts} conflicted`;
  return s.changed ? `${s.changed} changed` : "clean";
}
