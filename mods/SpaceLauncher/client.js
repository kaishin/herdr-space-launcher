// Machine access through an injected exec (Herdr's in the mod, node's in tests).
import { STATUS_ARGS, SEED_ROOTS, expand, parseFolders, parseStatus } from "./model.js";

// A folder's Git facts, or { repo: false } for a plain folder. Never throws.
export async function readStatus(exec, path, timeout = 8000) {
  let r;
  try { r = await exec("git", ["-C", path, ...STATUS_ARGS], { timeout }); }
  catch (error) { return { repo: false, error: /timed? ?out/i.test(String(error)) ? "timed out" : "unreadable" }; }
  if (r.code === 0) return { repo: true, ...parseStatus(r.stdout) };
  const err = `${r.stderr || ""}`;
  if (/cannot change to/i.test(err)) return { repo: false, missing: true, error: "missing" };
  if (/not a git repository/i.test(err)) return { repo: false };
  return { repo: false, error: "git failed" };
}

// Reads every path with at most `limit` git processes at once; `done` sees each result as it lands.
export async function readStatuses(exec, paths, done, limit = 6) {
  const queue = [...paths];
  const worker = async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) done(path, await readStatus(exec, path));
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
}

// Child folders of the seed roots. A missing root contributes nothing.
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
