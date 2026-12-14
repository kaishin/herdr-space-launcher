// Machine access through injected Herdr functions (real in the mod, fakes in tests).
import { STATUS_ARGS, SEED_ROOTS, expand, parseFolders, parseSharedProjects, parseStatus } from "./model.js";

// A folder's Git facts, or { repo: false } for a plain folder. Never throws.
// Third argument may be a numeric timeout (legacy) or `{ on, timeout }`.
export async function readStatus(exec, path, options = 8000) {
  const { on = null, timeout = 8000 } = typeof options === "number" ? { timeout: options } : (options || {});
  const execOpts = on ? { on, timeout } : { timeout };
  let r;
  try { r = await exec("git", ["-C", path, ...STATUS_ARGS], execOpts); }
  catch (error) {
    const msg = String(error);
    if (/timed? ?out/i.test(msg)) return { repo: false, error: "timed out" };
    if (/unreachable|offline|not connected|disconnect|needs?[_ ]login/i.test(msg)) return { repo: false, offline: true, error: "offline" };
    return { repo: false, error: "unreadable" };
  }
  if (r.code === 0) return { repo: true, ...parseStatus(r.stdout) };
  const err = `${r.stderr || ""}`;
  if (/cannot change to/i.test(err)) return { repo: false, missing: true, error: "missing" };
  if (/not a git repository/i.test(err)) return { repo: false };
  return { repo: false, error: "git failed" };
}

// Reads every item with at most `limit` git processes per machine at once (staying below
// a remote core's 16-exec cap and preventing one slow machine from stalling others).
// Accepts either string paths (legacy: `done(path, status)`) or `{ path, machine }` objects (`done(item, status)`).
export async function readStatuses(exec, items, done, limit = 6) {
  const byMachine = new Map();
  for (const item of items) {
    const key = typeof item === "string" ? "" : (item.machine || "");
    if (!byMachine.has(key)) byMachine.set(key, []);
    byMachine.get(key).push(item);
  }
  await Promise.all([...byMachine.values()].map(async group => {
    const queue = [...group];
    const worker = async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
        if (typeof item === "string") done(item, await readStatus(exec, item));
        else done(item, await readStatus(exec, item.path, { on: item.machine || null }));
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
  }));
}

// Child folders of the seed roots on this machine. A missing root contributes nothing.
export async function seedPaths(exec, home, roots = SEED_ROOTS) {
  const out = [];
  for (const root of roots) {
    try {
      const r = await exec("find", [expand(root, home), "-mindepth", "1", "-maxdepth", "1", "-type", "d"], { timeout: 8000 });
      if (r.code === 0) out.push(...parseFolders(r.stdout));
    } catch {}
  }
  return out;
}

// Remote machines known to herdr-core (excluding temporary sandboxes). Null on failure.
export async function listMachines(hc) {
  try {
    const r = await hc(["machine", "ls", "--json"]);
    if (r.code !== 0) return null;
    const data = JSON.parse(r.stdout);
    return (data?.machines || []).filter(m => !m.temporary && typeof m.name === "string" && m.name);
  } catch {
    return null;
  }
}

// Remote machine's home directory and Herdr appHome (~/.config/herdr-app or $HERDR_APP_HOME).
export async function readRemoteEnvironment(exec, machine, timeout = 8000) {
  try {
    const r = await exec("sh", ["-c", 'printf "%s\\n%s" "$HOME" "${HERDR_APP_HOME:-}"'], { on: machine, timeout });
    if (r.code === 0) {
      const [homeDir = "", appHomeDir = ""] = r.stdout.split("\n");
      const home = homeDir.trim().replace(/\/+$/, "");
      const appHome = appHomeDir.trim().replace(/\/+$/, "") || (home ? `${home}/.config/herdr-app` : "");
      if (home) return { home, appHome };
    }
  } catch {}
  try {
    const r = await exec("powershell.exe", ["-NoProfile", "-Command", '[Console]::Write("$HOME`n$env:HERDR_APP_HOME`n$env:APPDATA")'], { on: machine, timeout });
    if (r.code === 0) {
      const [homeDir = "", appHomeDir = "", appData = ""] = r.stdout.split("\n").map(s => s.trim().replace(/\\/g, "/").replace(/\/+$/, ""));
      const appHome = appHomeDir || (appData ? `${appData}/herdr-app` : homeDir ? `${homeDir}/.config/herdr-app` : "");
      if (homeDir) return { home: homeDir, appHome };
    }
  } catch {}
  return null;
}

// Read a remote machine's own SpaceLauncher list from its shared.json.
export async function readRemoteProjects(exec, readTextFile, machine, cachedEnv = null, timeout = 8000) {
  const env = cachedEnv?.appHome ? cachedEnv : await readRemoteEnvironment(exec, machine, timeout);
  if (!env?.appHome) return { env: cachedEnv, projects: null, error: "offline" };
  try {
    const raw = await readTextFile(`${env.appHome}/shared.json`, { on: machine });
    if (raw === null) return { env, projects: [], error: null };
    return { env, projects: parseSharedProjects(raw, machine), error: null };
  } catch {
    return { env, projects: null, error: "offline" };
  }
}
