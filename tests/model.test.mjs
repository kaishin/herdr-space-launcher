import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ALL_MACHINES, KEY, projectKey, readList, addProjects, removeProject, markOpened,
  parseSharedProjects, readRemoteOpened, markRemoteOpened, mergeProjects, mergeMachines,
  machineOfflineLabel, filterByMachine,
  parseFolders, parseStatus, search, spaceFor, statusLabel, tilde, expand,
} from "../mods/SpaceLauncher/model.js";
import { listMachines, readRemoteEnvironment, readRemoteProjects, readStatus, readStatuses, seedPaths } from "../mods/SpaceLauncher/client.js";

const execute = promisify(execFile);
// Herdr's exec contract: resolves { code, stdout, stderr }, rejects only when it can't start.
async function exec(program, args) {
  try { const r = await execute(program, args, { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }); return { code: 0, ...r }; }
  catch (e) { if (typeof e.code !== "number") throw e; return { code: e.code, stdout: e.stdout, stderr: e.stderr }; }
}
async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), "space-launcher-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("stored lists drop junk and duplicates, and edits keep the rest", () => {
  assert.deepEqual(readList(null), []);
  assert.deepEqual(readList({ projects: "nope" }), []);
  const list = readList({ projects: [{ path: "/a/" }, { path: "/a" }, { path: "relative" }, { path: 3 }, { path: "/b", opened: 5 }] });
  assert.deepEqual(list.map(p => p.path), ["/a", "/b"]);
  assert.equal(list[1].opened, 5);
  let value = addProjects({ projects: list }, ["/c", "/a", "nope"], 7);
  assert.deepEqual(readList(value).map(p => [p.path, p.added]), [["/a", 0], ["/b", 0], ["/c", 7]]);
  value = markOpened(value, "/c", 9);
  assert.equal(readList(value).find(p => p.path === "/c").opened, 9);
  assert.deepEqual(readList(removeProject(value, "/a")).map(p => p.path), ["/b", "/c"]);
});

test("porcelain v2 status gives branch, ahead/behind and every kind of change", () => {
  const out = ["# branch.oid abc123", "# branch.head feature/日本語", "# branch.upstream origin/feature", "# branch.ab +2 -1",
    "1 .M N... 100644 100644 100644 a b src/a.js", "2 R. N... 100644 100644 100644 a b R100 new.js", "old.js", "u UU N... 1 2 3 4 a b c x.js", "? notes.md", ""].join("\0");
  assert.deepEqual(parseStatus(out), { branch: "feature/日本語", detached: false, oid: "abc123", upstream: "origin/feature", ahead: 2, behind: 1, changed: 4, conflicts: 1 });
  const detached = parseStatus("# branch.oid (initial)\0# branch.head (detached)\0");
  assert.equal(detached.branch, null); assert.equal(detached.detached, true); assert.equal(detached.oid, null);
});

test("search matches name, then path, then branch; every word must match", () => {
  const p = path => ({ path, added: 0, opened: 0 });
  const projects = [p("/u/Projects/Conjure"), p("/u/Projects/folio"), p("/u/Spikes/conjure-old"), p("/u/Work/api")];
  const statuses = { "/u/Work/api": { branch: "fix-login" } };
  assert.deepEqual(search(projects, "conjure").map(x => x.path), ["/u/Projects/Conjure", "/u/Spikes/conjure-old"]);
  assert.deepEqual(search(projects, "spikes").map(x => x.path), ["/u/Spikes/conjure-old"]);
  assert.deepEqual(search(projects, "projects fol").map(x => x.path), ["/u/Projects/folio"]);
  assert.deepEqual(search(projects, "login", statuses).map(x => x.path), ["/u/Work/api"]);
  assert.deepEqual(search(projects, "cnjr").map(x => x.path), ["/u/Projects/Conjure", "/u/Spikes/conjure-old"]);
  assert.deepEqual(search(projects, "zzz"), []);
  // No query: most recently opened first, then by name.
  projects[3].opened = 10;
  assert.deepEqual(search(projects, "").map(x => x.path), ["/u/Work/api", "/u/Projects/Conjure", "/u/Spikes/conjure-old", "/u/Projects/folio"]);
});

test("an open local space is found by its first terminal's folder, never a remote one", () => {
  const spaceList = [
    { id: "r", machine: "vps", folder: "/u/Projects/Conjure", tabs: [] },
    { id: "a", machine: null, folder: "/u", tabs: [{ id: "t1" }] },
    { id: "b", machine: null, folder: "/u/Projects/folio", tabs: [{ id: "t2" }] },
  ];
  const paneList = [{ tab: "t1", cwd: "/u/Projects/Conjure/src" }];
  assert.equal(spaceFor("/u/Projects/Conjure", spaceList, paneList)?.id, "a");
  assert.equal(spaceFor("/u/Projects/folio", spaceList, paneList)?.id, "b");
  assert.equal(spaceFor("/u/Projects/Con", spaceList, paneList), null);
});

test("labels and paths read plainly", () => {
  assert.equal(statusLabel({ repo: true, changed: 0, conflicts: 0 }), "clean");
  assert.equal(statusLabel({ repo: true, changed: 3, conflicts: 0 }), "3 changed");
  assert.equal(statusLabel({ repo: true, changed: 3, conflicts: 1 }), "1 conflicted");
  assert.equal(statusLabel({ repo: false }), "folder");
  assert.equal(statusLabel({ repo: false, missing: true, error: "missing" }), "missing");
  assert.equal(tilde("/Users/k/Developer", "/Users/k"), "~/Developer");
  assert.equal(tilde("/Users/kk", "/Users/k"), "/Users/kk");
  assert.equal(expand("~/Developer/Projects", "/Users/k"), "/Users/k/Developer/Projects");
  assert.deepEqual(parseFolders("/r/b\n/r/.hidden\n/r/A\n\n"), ["/r/A", "/r/b"]);
});

test("real folders: seeding, plain folders, repos, dirty trees and missing paths", async t => {
  const root = await scratch(t);
  const repo = join(root, "Projects", "repo with spaces"), plain = join(root, "Projects", "plain");
  await mkdir(repo, { recursive: true }); await mkdir(plain); await mkdir(join(root, "Projects", ".git-cache"));
  assert.equal((await exec("git", ["init", "-q", "-b", "main", repo])).code, 0);
  assert.deepEqual(await seedPaths(exec, root, ["~/Projects", "~/Missing"]), [plain, repo]);

  const clean = await readStatus(exec, repo);
  assert.equal(clean.repo, true); assert.equal(clean.branch, "main"); assert.equal(clean.changed, 0);
  await writeFile(join(repo, "a.txt"), "x");
  assert.equal((await readStatus(exec, repo)).changed, 1);
  assert.deepEqual(await readStatus(exec, plain), { repo: false });
  assert.equal((await readStatus(exec, join(root, "gone"))).missing, true);

  const seen = {};
  await readStatuses(exec, [repo, plain], (path, s) => { seen[path] = s; }, 1);
  assert.deepEqual(Object.keys(seen).sort(), [plain, repo].sort());
});

test("multi-machine projects: parsing shared.json, merging recency, filtering, search and spaceFor", () => {
  const remoteJson = JSON.stringify({
    other: true,
    [KEY]: { projects: [{ path: "/u/Projects/Conjure/", added: 1, opened: 5 }, { path: "/srv/api", added: 2, opened: 2 }] },
  });
  const studio = parseSharedProjects(remoteJson, "studio");
  assert.deepEqual(studio.map(p => [p.machine, p.path, p.opened]), [["studio", "/u/Projects/Conjure", 5], ["studio", "/srv/api", 2]]);
  assert.deepEqual(parseSharedProjects("not json", "studio"), []);
  assert.deepEqual(parseSharedProjects(null, "studio"), []);

  const remoteOpened = markRemoteOpened(null, "studio", "/srv/api", 20);
  assert.equal(readRemoteOpened(remoteOpened)[projectKey("/srv/api", "studio")], 20);

  const local = [{ path: "/u/Projects/Conjure", added: 0, opened: 10 }];
  const all = mergeProjects(local, { studio }, remoteOpened);
  assert.equal(all.length, 3);
  assert.equal(all.find(p => p.machine === "studio" && p.path === "/srv/api").opened, 20);
  // Same path on two different machines stays distinct.
  assert.equal(all.filter(p => p.path === "/u/Projects/Conjure").length, 2);

  // Machine filtering.
  assert.equal(filterByMachine(all, ALL_MACHINES).length, 3);
  assert.deepEqual(filterByMachine(all, null).map(p => p.path), ["/u/Projects/Conjure"]);
  assert.deepEqual(filterByMachine(all, "studio").map(p => p.path), ["/u/Projects/Conjure", "/srv/api"]);

  // Search matches machine name and composite-keyed status branch without matching random substrings of "local".
  const statuses = {
    [projectKey("/srv/api", "studio")]: { branch: "deploy-v2" },
  };
  assert.deepEqual(search(all, "studio conjure", statuses).map(p => [p.machine, p.path]), [["studio", "/u/Projects/Conjure"]]);
  assert.deepEqual(search(all, "local conjure", statuses).map(p => [p.machine, p.path]), [[null, "/u/Projects/Conjure"]]);
  assert.deepEqual(search(all, "deploy", statuses).map(p => [p.machine, p.path]), [["studio", "/srv/api"]]);
  // Substrings of "local" must not spuriously match local projects.
  assert.deepEqual(search(all, "loc", statuses), []);

  // spaceFor matches the right machine only.
  const spaceList = [
    { id: "r", machine: "studio", folder: "/u/Projects/Conjure", tabs: [] },
    { id: "l", machine: null, folder: "/u/Projects/Conjure", tabs: [] },
  ];
  assert.equal(spaceFor("/u/Projects/Conjure", spaceList, [], null)?.id, "l");
  assert.equal(spaceFor("/u/Projects/Conjure", spaceList, [], "studio")?.id, "r");
  assert.equal(spaceFor("/u/Projects/Conjure", spaceList, [], "vps"), null);
});

test("merging hc machines skips temporary sandboxes and surfaces offline states", () => {
  const merged = mergeMachines(
    [
      { name: "vps", state: "needs_login", temporary: false },
      { name: "sandbox-1", state: "connected", temporary: true },
      { name: "studio", state: "connected", temporary: false },
    ],
    [
      { name: null, layout: "ready" },
      { name: "studio", layout: "ready" },
      { name: "vps", layout: "unavailable" },
    ],
    [{ id: "s1", machine: "mini" }],
  );
  assert.deepEqual(merged.map(m => m.name), ["mini", "studio", "vps"]);
  assert.equal(merged.find(m => m.name === "studio").ready, true);
  assert.equal(merged.find(m => m.name === "vps").connected, false);
  assert.equal(machineOfflineLabel(merged.find(m => m.name === "vps")), "needs login");
  assert.equal(machineOfflineLabel(merged.find(m => m.name === "studio")), null);
});

test("remote client readers pass `on` through exec/readTextFile and honor HERDR_APP_HOME", async () => {
  const calls = [];
  const fakeExec = async (cmd, args, opts) => {
    calls.push([cmd, args, opts]);
    if (cmd === "sh") return { code: 0, stdout: "/home/dev\n/home/dev/.custom-herdr", stderr: "" };
    if (cmd === "git" && opts?.on === "studio") return { code: 0, stdout: "# branch.head main\0", stderr: "" };
    if (cmd === "git" && opts?.on === "vps") throw new Error("machine vps is unreachable");
    return { code: 0, stdout: "# branch.head local-branch\0", stderr: "" };
  };
  const fakeRead = async (path, opts) => {
    calls.push(["readTextFile", path, opts]);
    if (path === "/home/dev/.custom-herdr/shared.json" && opts?.on === "studio") {
      return JSON.stringify({ [KEY]: { projects: [{ path: "/home/dev/work/app", added: 1, opened: 3 }] } });
    }
    return null;
  };
  const fakeHc = async () => ({
    code: 0,
    stdout: JSON.stringify({ machines: [{ name: "studio", state: "connected" }, { name: "tmp", state: "connected", temporary: true }] }),
    stderr: "",
  });

  assert.deepEqual((await listMachines(fakeHc)).map(m => m.name), ["studio"]);
  const env = await readRemoteEnvironment(fakeExec, "studio");
  assert.deepEqual(env, { home: "/home/dev", appHome: "/home/dev/.custom-herdr" });

  const loaded = await readRemoteProjects(fakeExec, fakeRead, "studio", env);
  assert.equal(loaded.error, null);
  assert.deepEqual(loaded.projects.map(p => [p.machine, p.path]), [["studio", "/home/dev/work/app"]]);

  const seen = {};
  await readStatuses(
    fakeExec,
    [
      { path: "/local/app", machine: null },
      { path: "/home/dev/work/app", machine: "studio" },
      { path: "/srv/down", machine: "vps" },
    ],
    (item, status) => { seen[projectKey(item.path, item.machine)] = status; },
  );
  assert.equal(seen[projectKey("/local/app", null)].branch, "local-branch");
  assert.equal(seen[projectKey("/home/dev/work/app", "studio")].branch, "main");
  assert.equal(seen[projectKey("/srv/down", "vps")].offline, true);
  assert.equal(seen[projectKey("/srv/down", "vps")].error, "offline");
});
