// Pure project-list logic. No herdr imports, so node tests load it directly.

// Herdr persists this in shared.json; every copy (toolbar, popup) reads the same list.
export const KEY = "space-launcher.projects.v1";
// Folders whose children seed the list the first time the mod runs.
export const SEED_ROOTS = ["~/Developer/Projects"];
// Read-only Git: no index refresh, no fsmonitor daemon, no pager or prompt.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false"];
export const STATUS_ARGS = [...READ, "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=normal"];

export const basename = path => path.replace(/\/+$/, "").split("/").pop() || path;
export const expand = (path, home) => (path === "~" ? home : path.startsWith("~/") ? home.replace(/\/$/, "") + path.slice(1) : path);
export const tilde = (path, home) => (home && (path === home || path.startsWith(home + "/")) ? `~${path.slice(home.length)}` : path);
const clean = path => (path.length > 1 ? path.replace(/\/+$/, "") : path);

// A stored list is `{ projects: [{ path, added, opened }] }`. Anything else reads as empty;
// duplicates and non-absolute paths are dropped, so a hand edit can't break the popup.
export function readList(value) {
  const seen = new Set(), out = [];
  for (const p of Array.isArray(value?.projects) ? value.projects : []) {
    if (typeof p?.path !== "string" || !p.path.startsWith("/")) continue;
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
    const path = clean(raw);
    if (!path.startsWith("/") || have.has(path)) continue;
    have.add(path);
    list.push({ path, added: now, opened: 0 });
  }
  return write(list);
}
export const removeProject = (value, path) => write(readList(value).filter(p => p.path !== path));
export const markOpened = (value, path, now = Date.now()) => write(readList(value).map(p => (p.path === path ? { ...p, opened: now } : p)));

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

// Live search: every word must hit the name, path or branch. Name hits rank first,
// then path, then branch; a loose in-order match on the name ranks last.
function subsequence(needle, hay) {
  let i = 0;
  for (const ch of hay) if (ch === needle[i] && ++i === needle.length) return true;
  return false;
}
function wordScore(word, name, path, branch) {
  if (name === word) return 100;
  if (name.startsWith(word)) return 80;
  if (name.includes(word)) return 60;
  if (path.includes(word)) return 30;
  if (branch && branch.includes(word)) return 20;
  if (word.length > 1 && subsequence(word, name)) return 10;
  return 0;
}
export function score(project, query, status) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const name = basename(project.path).toLowerCase(), path = project.path.toLowerCase(), branch = status?.branch?.toLowerCase() || "";
  let total = 0;
  for (const word of words) {
    const s = wordScore(word, name, path, branch);
    if (!s) return 0;
    total += s;
  }
  return total;
}
// No query: most recently opened first, then by name. With a query: best match first.
export function search(projects, query, statuses = {}) {
  const byName = (a, b) => basename(a.path).localeCompare(basename(b.path), undefined, { sensitivity: "base" });
  return projects.map(p => ({ p, s: score(p, query, statuses[p.path]) })).filter(r => r.s > 0)
    .sort((a, b) => b.s - a.s || b.p.opened - a.p.opened || byName(a.p, b.p)).map(r => r.p);
}

// A local space showing this project: its first terminal is at the path or inside it,
// else (no terminal yet) it was made there. Remote spaces never match a local path.
export function spaceFor(path, spaceList, paneList) {
  const inside = cwd => cwd === path || cwd.startsWith(path + "/");
  for (const s of spaceList) {
    if (s.machine) continue;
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
