// Local CI runner (assets/local-ci/local-ci.mjs.template), driven against a fake docker CLI.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");
const ASSETS = path.join(REPO, "assets", "local-ci");
const FAKE_DOCKER = path.join(HERE, "fake-docker.mjs");

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe", encoding: "utf8" });
const VITEST_OK = " Test Files  2 passed (2)\n      Tests  12 passed | 1 skipped (13)\n";
const QUICK = [["install", 0], ["lint", 0], ["typecheck", 0], ["unit", 0, VITEST_OK]];

function makeRepo({ config = {}, runScript = "#!/bin/bash\necho steps-v1\n" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lci-"));
  const results = fs.mkdtempSync(path.join(os.tmpdir(), "lci-results-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "core.autocrlf", "false");
  const lci = path.join(dir, ".agent-team", "local-ci");
  fs.mkdirSync(lci, { recursive: true });
  fs.copyFileSync(path.join(ASSETS, "local-ci.mjs.template"), path.join(lci, "local-ci.mjs"));
  const cfg = { name: "demo", image: "node:22-bookworm@sha256:abc", servicesImage: "docker:dind@sha256:def", modes: { quick: ["install", "lint", "typecheck", "unit"], full: ["@quick", "services", "integration"] }, testSteps: ["unit", "integration*"], resultsDir: results, ...config };
  fs.writeFileSync(path.join(lci, "local-ci.json"), JSON.stringify(cfg, null, 2));
  fs.writeFileSync(path.join(lci, "ci-run.sh"), runScript);
  fs.writeFileSync(path.join(lci, "ci-services.sh"), "#!/bin/sh\necho services\n");
  fs.writeFileSync(path.join(dir, "app.txt"), "v1\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  return { dir, results, machine: path.join(results, "machine"), dockerLog: path.join(results, "docker-calls.log"), lci };
}

function lci(r, args = [], { steps = QUICK, env = {} } = {}) {
  const p = spawnSync("node", [path.join(r.lci, "local-ci.mjs"), ...args], {
    cwd: r.dir,
    encoding: "utf8",
    timeout: 60000,
    env: { ...process.env, LOCAL_CI_DOCKER: JSON.stringify(["node", FAKE_DOCKER]), FAKE_DOCKER_LOG: r.dockerLog, FAKE_STEPS: JSON.stringify(steps), LOCAL_CI_MIN_FREE_GB: "0", LOCAL_CI_NO_DOCKER_START: "1", LOCAL_CI_MACHINE_DIR: r.machine, LOCAL_CI_POLL_MS: "100", LOCAL_CI_FREE_MEM_GB: "64", ...env },
  });
  return { status: p.status, out: (p.stdout || "") + (p.stderr || "") };
}
const history = (r) => {
  const f = path.join(r.results, "history.csv");
  if (!fs.existsSync(f)) return [];
  const [head, ...rows] = fs.readFileSync(f, "utf8").trim().split(/\r?\n/);
  const cols = head.split(",").map((c) => c.replace(/"/g, ""));
  return rows.map((l) => Object.fromEntries(l.split(",").map((c, i) => [cols[i], c.replace(/^"|"$/g, "")])));
};
const calls = (r) => (fs.existsSync(r.dockerLog) ? fs.readFileSync(r.dockerLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
// The file names in a tar archive (ustar headers), without depending on a tar binary that reads C:\\ as a host name.
function tarNames(file) {
  const b = fs.readFileSync(file);
  const names = [];
  for (let off = 0; off + 512 <= b.length; ) {
    const name = b.toString("utf8", off, off + 100).replace(/\0.*$/s, "");
    if (!name) break;
    const prefix = b.toString("utf8", off + 345, off + 500).replace(/\0.*$/s, "");
    const size = parseInt(b.toString("utf8", off + 124, off + 136).replace(/\0.*$/s, "").trim() || "0", 8);
    names.push(prefix ? prefix + "/" + name : name);
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return names;
}
const lastRun = (r) => {
  const runs = path.join(r.results, "runs");
  return path.join(runs, fs.readdirSync(runs).sort().pop());
};

test("local CI: a passing quick run reports each step and the test totals, writes latest.txt and history, and touches only <name>-lci-* names", () => {
  const r = makeRepo();
  const res = lci(r);
  assert.equal(res.status, 0, res.out);
  const latest = fs.readFileSync(path.join(r.results, "latest.txt"), "utf8");
  assert.match(latest, /PASS {2}unit \(1s, tests: 12 passed, 0 failed, 1 skipped\)/);
  assert.match(latest, /tests in total: 12 passed, 0 failed, 1 skipped/);
  assert.match(latest, /^PASS after \d+s$/m);
  const h = history(r);
  assert.equal(h.length, 1);
  assert.equal(h[0].result, "PASS");
  assert.equal(h[0].tree, git(r.dir, "rev-parse", "HEAD^{tree}").trim());
  const named = calls(r).flatMap((a) => a.filter((_, i) => ["--name", "-f"].includes(a[i - 1]) || (a[0] === "volume" && i === 3)));
  assert.ok(named.length && named.every((n) => /^demo-lci-/.test(n) || n === "-v"), JSON.stringify(named));
  assert.ok(!fs.existsSync(path.join(r.results, "lock")), "the lock is released");
});

test("local CI: only committed files are tested, and the checkout is not changed", () => {
  const r = makeRepo();
  fs.writeFileSync(path.join(r.dir, "app.txt"), "uncommitted\n");
  fs.writeFileSync(path.join(r.dir, "new.txt"), "untracked\n");
  assert.equal(lci(r).status, 0);
  const list = tarNames(path.join(r.results, "work", "src.tar")).join("\n");
  assert.match(list, /app\.txt/);
  assert.doesNotMatch(list, /new\.txt/);
  assert.equal(fs.readFileSync(path.join(r.dir, "app.txt"), "utf8"), "uncommitted\n");
  assert.match(git(r.dir, "status", "--porcelain"), /app\.txt/, "the change is still there");
});

test("local CI: a tree that already passed is not run again; --force runs it; a full pass covers quick but not the reverse", () => {
  const r = makeRepo();
  assert.equal(lci(r).status, 0);
  const n = calls(r).length;
  const again = lci(r);
  assert.equal(again.status, 0);
  assert.match(again.out, /PASS \(not run again\): this tree passed quick/);
  assert.equal(calls(r).length, n, "no docker call at all");
  lci(r, ["--force"]);
  assert.ok(calls(r).length > n, "--force runs it");
  const full = lci(r, ["--mode", "full"], { steps: [...QUICK, ["integration", 0, VITEST_OK]] });
  assert.equal(full.status, 0, full.out);
  assert.doesNotMatch(full.out, /not run again/, "a quick pass does not cover full");
  const r2 = makeRepo();
  assert.equal(lci(r2, ["--mode", "full"], { steps: [...QUICK, ["integration", 0, VITEST_OK]] }).status, 0);
  assert.match(lci(r2, ["--mode", "quick"]).out, /passed full/, "full ran every quick step");
});

test("local CI: a failed step, a step that never ran, and a test step with no totals all fail the run", () => {
  const r = makeRepo();
  const res = lci(r, [], { steps: [["install", 0], ["lint", 1], ["unit", 0, "no summary here\n"]] });
  assert.equal(res.status, 1);
  assert.match(res.out, /FAIL {2}lint \(1s\)/);
  assert.match(res.out, /FAIL {2}typecheck \(did not run\)/);
  assert.match(res.out, /FAIL {2}unit \(1s, no test totals in the log\)/);
  assert.equal(history(r)[0].failed_steps, "lint typecheck unit");
  const failedTests = lci(makeRepo(), [], { steps: [...QUICK.slice(0, 3), ["unit", 1, "      Tests  3 failed | 9 passed (12)\n"]] });
  assert.match(failedTests.out, /FAIL {2}unit \(1s, tests: 9 passed, 3 failed, 0 skipped\)/);
});

test("local CI: a commit is tested with its own ci-run.sh and local-ci.json, not the working copy's", () => {
  const r = makeRepo({ runScript: "#!/bin/bash\necho steps-committed\n" });
  fs.writeFileSync(path.join(r.lci, "ci-run.sh"), "#!/bin/bash\r\necho steps-edited-not-committed\r\n");
  const cfg = JSON.parse(fs.readFileSync(path.join(r.lci, "local-ci.json"), "utf8"));
  cfg.modes.quick.push("extra-step");
  fs.writeFileSync(path.join(r.lci, "local-ci.json"), JSON.stringify(cfg));
  const res = lci(r);
  assert.equal(res.status, 0, res.out);
  assert.equal(fs.readFileSync(path.join(lastRun(r), "ci-run.seen"), "utf8"), "#!/bin/bash\necho steps-committed\n");
  assert.doesNotMatch(res.out, /extra-step/);
});

test("local CI verify: exit 1 until the ref's tree has passed, then 0; an amend that changes no file still counts", () => {
  const r = makeRepo();
  const v = () => spawnSync("node", [path.join(r.lci, "local-ci.mjs"), "verify", "HEAD"], { cwd: r.dir, encoding: "utf8" });
  assert.equal(v().status, 1);
  assert.match(v().stderr, /has not passed quick\. Run: node \.agent-team\/local-ci\/local-ci\.mjs --mode quick --ref HEAD/);
  lci(r);
  assert.equal(v().status, 0);
  git(r.dir, "commit", "-q", "--amend", "-m", "reworded");
  assert.equal(v().status, 0, "same tree, new commit");
});

test("local CI --nightly: tests the queue in order, removes each ref that passed, keeps the ones that failed", () => {
  const r = makeRepo();
  const first = git(r.dir, "rev-parse", "HEAD").trim();
  fs.writeFileSync(path.join(r.dir, "app.txt"), "v2\n");
  git(r.dir, "commit", "-qam", "v2");
  const second = git(r.dir, "rev-parse", "HEAD").trim();
  fs.writeFileSync(path.join(r.results, "queue.txt"), `# comment\n${first}\nnot-a-ref\n${second}\n`);
  const res = lci(r, ["--nightly"]);
  assert.equal(res.status, 1, "one queued ref failed");
  assert.match(res.out, /FAIL: 'not-a-ref' is not a commit or tree/);
  assert.equal(fs.readFileSync(path.join(r.results, "queue.txt"), "utf8"), "# comment\nnot-a-ref\n");
});

test("local CI: refuses to start on low disk or when Docker is down, and records why", () => {
  const r = makeRepo();
  const disk = lci(r, [], { env: { LOCAL_CI_MIN_FREE_GB: "1000000000" } });
  assert.equal(disk.status, 1);
  assert.match(disk.out, /refused to start, not enough free disk space/);
  const down = lci(r, [], { env: { FAKE_DOCKER_INFO: "1" } });
  assert.match(down.out, /Docker is not running/);
  assert.deepEqual(history(r).map((h) => h.failed_steps), ["disk-space", "docker"]);
});

test("local CI: a mode with a services step starts the services container and runs the steps on its network", () => {
  const r = makeRepo();
  const res = lci(r, ["--mode", "full"], { steps: [...QUICK, ["integration", 0, VITEST_OK]], env: { FAKE_SERVICES_RC: "3" } });
  assert.equal(res.status, 1);
  assert.match(res.out, /FAIL {2}services/);
  const c = calls(r);
  assert.ok(c.some((a) => a[0] === "run" && a.includes("--privileged") && a.includes("docker:dind@sha256:def")));
  assert.ok(c.some((a) => a.includes("/ci/ci-run.sh") && a.includes("container:demo-lci-services")));
});

test("local CI: config problems are refused with the reason", () => {
  const r = makeRepo({ config: { image: "<the image the CI job runs in>", name: "Bad Name" } });
  const res = lci(r);
  assert.equal(res.status, 1);
  assert.match(res.out, /"name" must be lowercase/);
  assert.match(res.out, /"image" is missing or still a placeholder/);
});

test("local CI test totals: Vitest, Jest, pytest and gotestsum summaries", async () => {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lci-mod-")), "local-ci.mjs");
  fs.copyFileSync(path.join(ASSETS, "local-ci.mjs.template"), tmp);
  const { testTotals } = await import(pathToFileURL(tmp).href);
  const pick = (t) => [t.passed, t.failed, t.skipped];
  assert.deepEqual(pick(testTotals("\x1b[32m      Tests  40 passed | 2 skipped | 1 todo (43)\x1b[0m")), [40, 0, 3]);
  assert.deepEqual(pick(testTotals("Tests:       1 failed, 2 skipped, 40 passed, 43 total")), [40, 1, 2]);
  assert.deepEqual(pick(testTotals("========= 40 passed, 2 skipped, 1 error in 3.21s =========")), [40, 1, 2]);
  assert.deepEqual(pick(testTotals("DONE 120 tests, 3 skipped, 1 failure in 4.2s")), [116, 1, 3]);
  assert.equal(testTotals("all good").lines, 0);
  assert.deepEqual(pick(testTotals("RESULT ok=7 bad=1", [{ line: "^RESULT (.*)$", count: "(\\d+)" }])), [0, 0, 0], "a custom pattern only counts the kinds it names");
});

test("local CI schedule --dry-run: a Task Scheduler task on Windows, a crontab line elsewhere", () => {
  const r = makeRepo();
  const res = lci(r, ["schedule", "--dry-run", "--time", "02:30"]);
  assert.equal(res.status, 0, res.out);
  if (process.platform === "win32") {
    assert.match(res.out, /Register-ScheduledTask -TaskName 'demo local CI'/);
    assert.match(res.out, /New-ScheduledTaskSettingsSet -WakeToRun -ExecutionTimeLimit/);
    assert.doesNotMatch(res.out, /OnBatteries/, "not starting on battery and stopping on battery are the defaults; the cmdlet has no flag to ask for them");
    assert.match(res.out, /--nightly --mode full/);
    assert.match(res.out, /-At '02:30'/);
  } else {
    assert.match(res.out, /^30 2 \* \* \* cd .*--nightly --mode full/m);
  }
});

test("pre-push hook: a push is refused until the tree has passed local CI", () => {
  const r = makeRepo();
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), "lci-remote-"));
  git(bare, "init", "-q", "--bare");
  fs.mkdirSync(path.join(r.dir, ".githooks"));
  fs.copyFileSync(path.join(ASSETS, "githooks-pre-push.template"), path.join(r.dir, ".githooks", "pre-push"));
  fs.chmodSync(path.join(r.dir, ".githooks", "pre-push"), 0o755);
  git(r.dir, "config", "core.hooksPath", ".githooks");
  git(r.dir, "remote", "add", "origin", bare);
  const push = () => spawnSync("git", ["push", "-q", "origin", "main"], { cwd: r.dir, encoding: "utf8" });
  const refused = push();
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /has not passed quick/);
  lci(r);
  assert.equal(push().status, 0);
});

test("local CI templates: generic placeholders only, and the runner's step contract is documented in ci-run.sh", () => {
  const run = fs.readFileSync(path.join(ASSETS, "ci-run.sh.template"), "utf8");
  assert.match(run, /printf '%s\\t%s\\t%s\\n' "\$n" "\$rc"/, "one steps.tsv line per step");
  assert.match(run, /<install command/);
  const cfg = JSON.parse(fs.readFileSync(path.join(ASSETS, "local-ci.json.template"), "utf8"));
  assert.deepEqual(cfg.modes.full.slice(0, 2), ["@quick", "services"]);
});

// ---- the machine queue: heavy runs do not pile up ----
// A ticket another process holds in the shared queue. `pid` must be alive for it to count.
function ticket(r, { project = "other", mode = "full", weight = 2, state = "running", pid = process.pid, age = 1000 } = {}) {
  const dir = path.join(r.machine, ".machine", "queue");
  fs.mkdirSync(dir, { recursive: true });
  const id = `${String(Date.now() - age).padStart(15, "0")}-${String(pid).padStart(7, "0")}-test`;
  const file = path.join(dir, `${id}.json`);
  fs.writeFileSync(file, JSON.stringify({ id, pid, project, repo: "/elsewhere", mode, ref: "HEAD", weight, state, since: new Date().toISOString() }));
  return file;
}
const shortWait = { LOCAL_CI_MAX_WAIT_MINUTES: "0.02" }; // about a second

test("machine queue: a heavy run elsewhere keeps this run waiting; it gives up as 'machine busy' (exit 1), or at once with --no-wait (exit 2)", () => {
  const r = makeRepo();
  ticket(r, { weight: 2 });
  const res = lci(r, [], { env: shortWait });
  assert.equal(res.status, 1);
  assert.match(res.out, /waiting: the machine is full: other full \(weight 2 of 2, this run needs 1\)/);
  assert.match(res.out, /FAIL: machine busy for 0\.02 minutes/);
  assert.equal(history(r).pop().failed_steps, "machine-busy");
  const now = lci(r, ["--no-wait"]);
  assert.equal(now.status, 2);
  assert.match(now.out, /BUSY: the machine is full.*Nothing was done \(--no-wait\)/);
  assert.equal(history(r).length, 1, "--no-wait records nothing");
});

test("machine queue: two light runs share the machine; a heavy run (a mode with services) waits until it can run alone", () => {
  const r = makeRepo();
  ticket(r, { mode: "quick", weight: 1 });
  assert.equal(lci(r).status, 0, "quick (1) + quick (1) fits a capacity of 2");
  const heavy = lci(r, ["--mode", "full"], { steps: [...QUICK, ["integration", 0, VITEST_OK]], env: shortWait });
  assert.equal(heavy.status, 1);
  assert.match(heavy.out, /this run needs 2/);
  const r2 = makeRepo({ config: { weights: { full: 1 } } });
  ticket(r2, { mode: "quick", weight: 1 });
  assert.equal(lci(r2, ["--mode", "full"], { steps: [...QUICK, ["integration", 0, VITEST_OK]] }).status, 0, "weights in local-ci.json override the default");
});

test("machine queue: first come, first served; a run of the same project never overlaps; tickets of dead processes are dropped", () => {
  const r = makeRepo();
  ticket(r, { project: "early", mode: "quick", weight: 1, state: "waiting", age: 60000 });
  assert.match(lci(r, [], { env: shortWait }).out, /waiting: early \(quick\) is ahead in the queue/);
  const r2 = makeRepo();
  ticket(r2, { project: "demo", mode: "quick", weight: 1 });
  assert.match(lci(r2, [], { env: shortWait }).out, /another run of this project \(quick of HEAD\) is in progress/);
  const r3 = makeRepo();
  const stale = ticket(r3, { pid: 999999 });
  assert.equal(lci(r3).status, 0, "a ticket whose process is gone does not block");
  assert.ok(!fs.existsSync(stale), "and it is cleaned up");
  assert.deepEqual(fs.readdirSync(path.join(r3.machine, ".machine", "queue")), [], "this run's own ticket is released");
});

test("machine queue: a waiting run starts as soon as the run ahead of it ends, and the wait is reported", async () => {
  const r = makeRepo();
  const { spawn } = await import("node:child_process");
  const holder = spawn("node", ["-e", "setTimeout(() => {}, 1500)"], { stdio: "ignore" });
  ticket(r, { pid: holder.pid, weight: 2 });
  const res = await new Promise((resolve) => {
    const p = spawn("node", [path.join(r.lci, "local-ci.mjs")], { cwd: r.dir, env: { ...process.env, LOCAL_CI_DOCKER: JSON.stringify(["node", FAKE_DOCKER]), FAKE_DOCKER_LOG: r.dockerLog, FAKE_STEPS: JSON.stringify(QUICK), LOCAL_CI_MIN_FREE_GB: "0", LOCAL_CI_NO_DOCKER_START: "1", LOCAL_CI_MACHINE_DIR: r.machine, LOCAL_CI_POLL_MS: "100", LOCAL_CI_FREE_MEM_GB: "64" } });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("close", (status) => resolve({ status, out }));
  });
  assert.equal(res.status, 0, res.out);
  assert.match(res.out, /waiting: the machine is full/);
  assert.match(res.out, /waited \d+s for a turn/);
  assert.match(fs.readFileSync(path.join(r.results, "latest.txt"), "utf8"), /waiting: the machine is full[\s\S]*PASS after/, "latest.txt keeps what happened while waiting");
});

test("machine queue: with another run going, a run waits while free memory is under the floor; alone it starts anyway", () => {
  const r = makeRepo();
  ticket(r, { mode: "quick", weight: 1 });
  const low = lci(r, [], { env: { ...shortWait, LOCAL_CI_FREE_MEM_GB: "1", LOCAL_CI_MEMORY_FLOOR_GB: "4" } });
  assert.match(low.out, /waiting: free memory is 1\.0 GB, under the 4 GB floor, while other runs/);
  const alone = makeRepo();
  assert.equal(lci(alone, [], { env: { LOCAL_CI_FREE_MEM_GB: "1", LOCAL_CI_MEMORY_FLOOR_GB: "4" } }).status, 0);
});

test("machine queue: a name belongs to one checkout, so two projects cannot share containers and results", () => {
  const a = makeRepo();
  const b = makeRepo({ config: { resultsDir: a.results } });
  assert.equal(lci(a).status, 0);
  const clash = lci({ ...b, machine: a.machine });
  assert.equal(clash.status, 1);
  assert.match(clash.out, /the name "demo" is already used by .*: give this project another "name"/);
});

test("limits: every container gets the CPU and memory caps; a step killed at the cap is reported as out of memory", () => {
  const r = makeRepo({ config: { limits: { cpus: "2", memory: "3g" } } });
  const res = lci(r, [], { steps: [["install", 0], ["lint", 0], ["typecheck", 137], ["unit", 0, VITEST_OK]] });
  assert.equal(res.status, 1);
  assert.match(res.out, /FAIL {2}typecheck \(1s, killed \(exit 137\): out of memory, limit 3g\)/);
  const runs = calls(r).filter((a) => a[0] === "run");
  assert.ok(runs.length >= 2 && runs.every((a) => a.join(" ").includes("--cpus 2 --memory 3g")), JSON.stringify(runs));
  const none = makeRepo({ config: { limits: { cpus: "<optional, e.g. 4>", memory: "<optional, e.g. 6g>" } } });
  lci(none);
  assert.ok(!calls(none).some((a) => a.includes("--cpus") || a.includes("--memory")), "template placeholders are not caps");
});

test("disk watch: free space that drops below the floor during the run stops it and says so", () => {
  const r = makeRepo();
  const free = path.join(r.results, "free-gb.txt");
  fs.writeFileSync(free, "100");
  const res = lci(r, [], { env: { LOCAL_CI_FAKE_FREE_GB_FILE: free, LOCAL_CI_MIN_FREE_GB: "10", LOCAL_CI_WATCH_MS: "100", FAKE_SLEEP_MS: "1500", FAKE_WRITE_FILE: free, FAKE_WRITE_VALUE: "2" } });
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /note: stopped: free disk space fell below the floor during the run \(.* has 2\.0 GB free, needs 10 GB\)/);
  assert.ok(calls(r).filter((a) => a[0] === "rm" && a.includes("demo-lci-run")).length >= 3, "the steps container was removed by the watch");
});

test("status shows the machine queue; schedule's stop time leaves room for the wait", () => {
  const r = makeRepo();
  ticket(r, { project: "other", mode: "full", weight: 2 });
  const st = lci(r, ["status"]);
  assert.match(st.out, /machine queue \(capacity 2, memory floor 4 GB, free now 64\.0 GB\):\n {2}running {2}other full \(weight 2\) of HEAD/);
  if (process.platform === "win32") assert.match(lci(r, ["schedule", "--dry-run"]).out, /-ExecutionTimeLimit \(New-TimeSpan -Minutes 360\)/);
});

// ---- 1.13.1: Windows fixes ----
test("schedule on Windows: the generated task script really runs (every cmdlet and parameter exists); only registering is skipped", { skip: process.platform !== "win32" }, () => {
  const r = makeRepo();
  const ps = lci(r, ["schedule", "--dry-run"]).out.trim();
  const parts = ps.split("; ");
  assert.match(parts.pop(), /^Register-ScheduledTask /, "the last statement registers the task");
  const check = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; ${parts.join("; ")}; 'battery: ' + $s.DisallowStartIfOnBatteries + ' ' + $s.StopIfGoingOnBatteries + ', wake: ' + $s.WakeToRun`], { encoding: "utf8", timeout: 60000 });
  assert.equal(check.status, 0, check.stderr || check.stdout);
  assert.match(check.stdout, /battery: True True, wake: True/, "no start on battery and stop on battery come from the defaults");
});

test("Docker Desktop is found beside the docker CLI, wherever it is installed, and in Program Files", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lci-dd-"));
  const mod = path.join(tmp, "local-ci.mjs");
  fs.copyFileSync(path.join(ASSETS, "local-ci.mjs.template"), mod);
  const { findDockerDesktop } = await import(pathToFileURL(mod).href);
  const install = path.join(tmp, "D", "Docker", "Docker");
  fs.mkdirSync(path.join(install, "resources", "bin"), { recursive: true });
  const cli = path.join(install, "resources", "bin", "docker.exe");
  fs.writeFileSync(cli, "");
  const nowhere = path.join(tmp, "no-program-files");
  assert.equal(findDockerDesktop([cli], nowhere), null, "no app yet");
  fs.writeFileSync(path.join(install, "Docker Desktop.exe"), "");
  assert.equal(findDockerDesktop([path.join(install, "resources", "bin", "docker"), cli], nowhere), path.resolve(install, "Docker Desktop.exe"));
  const pf = path.join(tmp, "PF");
  fs.mkdirSync(path.join(pf, "Docker", "Docker"), { recursive: true });
  fs.writeFileSync(path.join(pf, "Docker", "Docker", "Docker Desktop.exe"), "");
  assert.equal(findDockerDesktop([], pf), path.resolve(pf, "Docker", "Docker", "Docker Desktop.exe"));
});

// ---- init: the per-project files written from the project's CI workflow, or from its stack ----
function initRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lci-init-"));
  const results = fs.mkdtempSync(path.join(os.tmpdir(), "lci-results-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "core.autocrlf", "false");
  const l = path.join(dir, ".agent-team", "local-ci");
  fs.mkdirSync(l, { recursive: true });
  fs.copyFileSync(path.join(ASSETS, "local-ci.mjs.template"), path.join(l, "local-ci.mjs"));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return { dir, results, machine: path.join(results, "machine"), dockerLog: path.join(results, "docker-calls.log"), lci: l };
}
async function runnerModule() {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lci-mod-")), "local-ci.mjs");
  fs.copyFileSync(path.join(ASSETS, "local-ci.mjs.template"), tmp);
  return import(pathToFileURL(tmp).href);
}
const readLci = (r, f) => fs.readFileSync(path.join(r.lci, f), "utf8");
const lciJson = (r) => JSON.parse(readLci(r, "local-ci.json"));

const NODE_WORKFLOW = `name: CI
on:
  push:
    branches: [main]
  pull_request:
env:
  NODE_ENV: test   # a comment
jobs:
  test:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        node: [20.x, 22.x]
    services:
      postgres:
        image: postgres:16
        env:
          POSTGRES_PASSWORD: postgres
        ports:
          - 5432:5432
        options: >-
          --health-cmd pg_isready
          --health-interval 10s
    env:
      DATABASE_URL: postgresql://postgres:postgres@localhost:5432/app
      API_KEY: \${{ secrets.API_KEY }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node }}
          cache: npm
      - uses: actions/cache@v4
        with: { path: ~/.npm, key: npm }
      - run: npm ci
      - name: Lint
        run: npm run lint
      - name: Unit tests
        run: |
          echo "# not a comment"
          npm test
      - name: Build
        run: npm run build
  deploy:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - run: npx vercel deploy --prod
`;

test("parseYaml: the YAML of CI workflows (nested maps, lists of maps, block and flow scalars, quotes, comments)", async () => {
  const { parseYaml } = await runnerModule();
  const y = parseYaml(NODE_WORKFLOW);
  assert.deepEqual(y.on.push.branches, ["main"]);
  assert.equal(y.on.pull_request, null);
  assert.equal(y.env.NODE_ENV, "test");
  assert.deepEqual(y.jobs.test.strategy.matrix.node, ["20.x", "22.x"]);
  assert.equal(y.jobs.test.services.postgres.options, "--health-cmd pg_isready --health-interval 10s");
  assert.deepEqual(y.jobs.test.services.postgres.ports, ["5432:5432"]);
  assert.equal(y.jobs.test.steps[0].uses, "actions/checkout@v4");
  assert.deepEqual(y.jobs.test.steps[1].with, { "node-version": "${{ matrix.node }}", cache: "npm" });
  assert.deepEqual(y.jobs.test.steps[2].with, { path: "~/.npm", key: "npm" });
  assert.equal(y.jobs.test.steps[5].run, 'echo "# not a comment"\nnpm test\n');
  assert.equal(y.jobs.deploy.needs, "test");
  const q = parseYaml(`a: "x: y # not a comment"\nb: 'it''s'\nc: |-\n  one\n\n  two\nd:\n- p\n- q: 1\n  r: [1, "2, 3", {s: t}]\ne: >\n  folded\n  line\nf: plain\n  continued\n`);
  assert.equal(q.a, "x: y # not a comment");
  assert.equal(q.b, "it's");
  assert.equal(q.c, "one\n\ntwo");
  assert.deepEqual(q.d, ["p", { q: "1", r: ["1", "2, 3", { s: "t" }] }]);
  assert.equal(q.e, "folded line\n");
  assert.equal(q.f, "plain continued");
});

test("init from a workflow: the job that runs the checks, its steps, env, services and image pinned by digest; a secret is a placeholder the runner refuses", () => {
  const r = initRepo({ ".github/workflows/ci.yml": NODE_WORKFLOW, "package.json": JSON.stringify({ scripts: { lint: "eslint .", test: "vitest run", build: "vite build" } }) });
  const res = lci(r, ["init"]);
  assert.equal(res.status, 0, res.out);
  assert.match(res.out, /from \.github\/workflows\/ci\.yml, job "test"/);
  assert.match(res.out, /other jobs {3}ci\.yml:deploy \(choose one with --job\)/);
  assert.match(res.out, /skipped {6}actions\/checkout \(the runner puts the tested commit in \/src\); actions\/cache \(keepDirs/);
  assert.match(res.out, /local CI runs one \(node: 20\.x \(first of 20\.x, 22\.x\)\)/);
  const c = lciJson(r);
  assert.match(c.image, /^node:20-bookworm@sha256:[0-9a-f]{64}$/);
  assert.match(c.servicesImage, /^docker:dind@sha256:[0-9a-f]{64}$/);
  assert.deepEqual(c.modes, { ci: ["services", "install", "lint", "unit-tests", "build"], quick: ["install", "lint"] });
  assert.equal(c.defaultMode, "ci");
  assert.deepEqual(c.testSteps, ["unit-tests"]);
  assert.deepEqual(c.keepDirs, ["node_modules", ".lci-cache"]);
  assert.equal(c.source.workflow, ".github/workflows/ci.yml");
  assert.match(c.source.sha256, /^[0-9a-f]{64}$/);
  const run = readLci(r, "ci-run.sh");
  assert.match(run, /export NODE_ENV='test'\nexport DATABASE_URL='postgresql:\/\/postgres:postgres@localhost:5432\/app'/);
  assert.match(run, /export API_KEY='<secret API_KEY: a dev-only value, never the real one>'/);
  assert.doesNotMatch(run, /API_KEY="\$\{API_KEY\}"/);
  assert.match(run, /s_unit_tests\(\) \{\nset -e\necho "# not a comment"\nnpm test\n\}/);
  assert.match(run, /want install && \{ step install '\.' s_install \|\| exit 1; \}/);
  assert.doesNotMatch(run, /vercel/);
  const svc = readLci(r, "ci-services.sh");
  assert.match(svc, /docker run -d \\\n {2}--name postgres \\\n {2}-p 5432:5432 \\\n {2}-e POSTGRES_PASSWORD='postgres' \\\n {2}--health-cmd pg_isready --health-interval 10s \\\n {2}postgres:16@sha256:[0-9a-f]{64} \|\| exit 1/);
  assert.match(svc, /for c in postgres; do healthy "\$c" \|\| exit 1; done/);
  // The runner refuses a value that is still a placeholder, before it takes a turn or touches Docker.
  git(r.dir, "add", "-A");
  git(r.dir, "commit", "-qm", "local ci");
  const cfg = { ...c, resultsDir: r.results };
  fs.writeFileSync(path.join(r.lci, "local-ci.json"), JSON.stringify(cfg));
  git(r.dir, "commit", "-qam", "results dir");
  const refused = lci(r, ["--mode", "quick"]);
  assert.equal(refused.status, 1);
  assert.match(refused.out, /FAIL: \.agent-team\/local-ci\/ci-run\.sh still has a value to fill in: export API_KEY=/);
  assert.ok(!calls(r).some((x) => x[0] === "run"));
  fs.writeFileSync(path.join(r.lci, "ci-run.sh"), run.replace(/<secret API_KEY[^>]*>/, "dev-key"));
  git(r.dir, "commit", "-qam", "dev key");
  const ok = lci(r, ["--mode", "quick"], { steps: [["install", 0], ["lint", 0]] });
  assert.equal(ok.status, 0, ok.out);
});

test("init: a job in a container reaches services by name, so they become localhost; deploy steps, uploads and unknown expressions are reported", () => {
  const wf = `on: [push]
jobs:
  checks:
    runs-on: ubuntu-latest
    container: python:3.12-bookworm
    services:
      db:
        image: postgres:16
        ports: ["5432"]
    defaults:
      run:
        working-directory: api
    env:
      DATABASE_URL: postgres://u:p@db:5432/t
      TOKEN: \${{ vars.TOKEN }}
      SHA: \${{ github.sha }}
    steps:
      - uses: actions/checkout@v4
      - run: pip install -r requirements.txt
      - run: ruff check .
      - run: pytest -q
      - uses: codecov/codecov-action@v4
      - name: Publish
        run: ./scripts/release.sh
`;
  const r = initRepo({ ".github/workflows/checks.yaml": wf, "api/requirements.txt": "pytest\n" });
  const res = lci(r, ["init", "--no-pin"]);
  assert.equal(res.status, 0, res.out);
  const c = lciJson(r);
  assert.equal(c.image, "python:3.12-bookworm");
  assert.match(res.out, /image {8}python:3\.12-bookworm {2}\(from the job's container\)/);
  assert.deepEqual(c.modes.ci, ["services", "install", "ruff-check", "pytest-q"]);
  assert.deepEqual(c.testSteps, ["pytest-q"]);
  const run = readLci(r, "ci-run.sh");
  assert.match(run, /export DATABASE_URL='postgres:\/\/u:p@localhost:5432\/t'/);
  assert.match(run, /export TOKEN='<variable TOKEN: its value for a local run>'/);
  assert.match(run, /export SHA='<github\.sha: no local value>'/);
  assert.match(run, /export PIP_CACHE_DIR='\/src\/\.lci-cache\/pip'/, "the container image's language gets its package cache");
  assert.deepEqual(c.keepDirs, [".venv", ".lci-cache"]);
  assert.match(run, /step pytest-q 'api' s_pytest_q/);
  assert.match(readLci(r, "ci-services.sh"), /-p 5432:5432/);
  assert.match(res.out, /codecov\/codecov-action \(uploads to a hosted service\)/);
  assert.match(res.out, /"Publish" \(deploys or publishes: not a check\)/);
  assert.match(res.out, /reaches services by name \(db\); here they are on localhost/);
  assert.match(res.out, /to fill {6}2 placeholder\(s\)/);
});

test("init: setup-go with go-version-file picks the image from go.mod; go test runs with -v so its tests can be counted", async () => {
  const wf = "on: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-go@v5\n        with:\n          go-version-file: go.mod\n      - run: go vet ./...\n      - run: go test -race ./...\n";
  const r = initRepo({ ".github/workflows/go.yml": wf, "go.mod": "module example.com/x\n\ngo 1.22\n" });
  const res = lci(r, ["init", "--no-pin"]);
  assert.equal(res.status, 0, res.out);
  const c = lciJson(r);
  assert.equal(c.image, "golang:1.22-bookworm");
  assert.deepEqual(c.testSteps, ["go-test-race"]);
  assert.match(readLci(r, "ci-run.sh"), /\ngo test -v -race \.\/\.\.\.\n/);
  assert.match(readLci(r, "ci-run.sh"), /export GOMODCACHE='\/src\/\.lci-cache\/go\/mod'/);
  const { testTotals } = await runnerModule();
  const t = testTotals("=== RUN   TestA\n--- PASS: TestA (0.00s)\n    --- PASS: TestA/sub (0.00s)\n--- FAIL: TestB (0.01s)\n--- SKIP: TestC (0.00s)\nFAIL\n");
  assert.deepEqual([t.passed, t.failed, t.skipped], [2, 1, 1]);
});

test("init with no workflow: the stack decides (pnpm with its scripts; uv and pytest); nothing it cannot detect", () => {
  const n = initRepo({ "package.json": JSON.stringify({ engines: { node: ">=18" }, scripts: { lint: "eslint .", typecheck: "tsc --noEmit", test: "jest", build: "tsc" } }), "pnpm-lock.yaml": "", ".nvmrc": "v20.11.0\n" });
  const a = lci(n, ["init", "--no-pin"]);
  assert.equal(a.status, 0, a.out);
  assert.match(a.out, /from the project's stack: Node \(pnpm-lock\.yaml, pnpm\)/);
  const c = lciJson(n);
  assert.equal(c.image, "node:20.11.0-bookworm");
  assert.deepEqual(c.modes, { ci: ["install", "lint", "typecheck", "unit", "build"], quick: ["install", "lint", "typecheck"] });
  assert.deepEqual(c.testSteps, ["unit"]);
  assert.equal(c.source, undefined);
  assert.match(readLci(n, "ci-run.sh"), /corepack enable && pnpm install --frozen-lockfile/);
  assert.ok(!fs.existsSync(path.join(n.lci, "ci-services.sh")));

  const p = initRepo({ "pyproject.toml": "[project]\nname='x'\n[tool.ruff]\n", "uv.lock": "", ".python-version": "3.11\n" });
  assert.equal(lci(p, ["init", "--no-pin"]).status, 0);
  assert.equal(lciJson(p).image, "python:3.11-bookworm");
  assert.match(readLci(p, "ci-run.sh"), /pip install uv && uv sync --frozen[\s\S]*uv run ruff check \.[\s\S]*uv run pytest -q/);
  assert.deepEqual(lciJson(p).keepDirs, [".venv", ".lci-cache"]);

  const none = initRepo({ "README.md": "x\n" });
  const z = lci(none, ["init"]);
  assert.equal(z.status, 1);
  assert.match(z.out, /no workflow job that runs commands and no stack it knows/);
});

test("init never writes over existing files without --force; --dry-run writes nothing; --job chooses the job", () => {
  const r = initRepo({ ".github/workflows/ci.yml": NODE_WORKFLOW });
  const dry = lci(r, ["init", "--dry-run"]);
  assert.equal(dry.status, 0, dry.out);
  assert.match(dry.out, /----- \.agent-team\/local-ci\/ci-run\.sh/);
  assert.match(dry.out, /\(dry run: nothing written\)/);
  assert.ok(!fs.existsSync(path.join(r.lci, "local-ci.json")));
  assert.equal(lci(r, ["init", "--no-pin"]).status, 0);
  fs.appendFileSync(path.join(r.lci, "ci-run.sh"), "# my edit\n");
  const again = lci(r, ["init", "--no-pin"]);
  assert.equal(again.status, 1);
  assert.match(again.out, /already there\. Nothing was changed; use --force/);
  assert.match(readLci(r, "ci-run.sh"), /# my edit/);
  const forced = lci(r, ["init", "--no-pin", "--force", "--job", "ci.yml:deploy"]);
  assert.equal(forced.status, 1, "the deploy job's only step is skipped, so there is nothing to run");
  assert.match(forced.out, /job "deploy" has no step to run locally/);
  assert.match(lci(r, ["init", "--force", "--job", "nope"]).out, /no job "nope" that runs commands \(jobs: ci\.yml:test, ci\.yml:deploy\)/);
  assert.equal(lci(r, ["init", "--no-pin", "--force", "--job", "test"]).status, 0);
  assert.doesNotMatch(readLci(r, "ci-run.sh"), /# my edit/);
});

test("init: the generated ci-run.sh really runs in bash: each step's exit code, the first failing command fails a step, heredocs survive, modes pick steps", { skip: spawnSync("bash", ["-c", "true"]).status !== 0 }, () => {
  const wf = `on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - name: hello
        run: echo hello > hello.txt
      - name: stops
        run: |
          false
          echo after > after.txt
      - name: here
        run: |
          cat > doc.txt <<'EOF'
          line one
            indented
          EOF
      - name: lint
        run: echo lint
      - name: pipes
        shell: bash
        run: false | true
`;
  const r = initRepo({ ".github/workflows/ci.yml": wf });
  assert.equal(lci(r, ["init", "--no-pin"]).status, 0);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "lci-bash-"));
  fs.mkdirSync(path.join(work, "src"));
  fs.mkdirSync(path.join(work, "out"));
  const script = readLci(r, "ci-run.sh").replace("cd /src || exit 9", 'ROOT=$PWD; cd "$ROOT/src" || exit 9').replace(/\/out\//g, "$ROOT/out/");
  fs.writeFileSync(path.join(work, "ci-run.sh"), script);
  const res = spawnSync("bash", ["ci-run.sh", "ci"], { cwd: work, encoding: "utf8" });
  const tsv = fs.readFileSync(path.join(work, "out", "steps.tsv"), "utf8").trim().split("\n").map((l) => l.split("\t").slice(0, 2).join("="));
  assert.deepEqual(tsv, ["hello=0", "stops=1", "here=0", "lint=0", "pipes=1"], res.stdout + res.stderr);
  assert.ok(!fs.existsSync(path.join(work, "src", "after.txt")));
  assert.equal(fs.readFileSync(path.join(work, "src", "doc.txt"), "utf8").replace(/\r/g, ""), "line one\n  indented\n");
  fs.rmSync(path.join(work, "out", "steps.tsv"));
  spawnSync("bash", ["ci-run.sh", "quick"], { cwd: work, encoding: "utf8" });
  assert.deepEqual(fs.readFileSync(path.join(work, "out", "steps.tsv"), "utf8").trim().split("\n").map((l) => l.split("\t")[0]), ["lint"]);
});

test("test totals: cargo, mocha, bun and node --test summaries", async () => {
  const { testTotals } = await runnerModule();
  const pick = (t) => [t.passed, t.failed, t.skipped];
  assert.deepEqual(pick(testTotals("test result: ok. 12 passed; 1 failed; 2 ignored; 0 measured; 0 filtered out; finished in 0.01s")), [12, 1, 2]);
  assert.deepEqual(pick(testTotals("\n  40 passing (2s)\n  3 pending\n  1 failing\n")), [40, 1, 3]);
  assert.deepEqual(pick(testTotals(" 30 pass\n 2 skip\n 0 fail\n Ran 32 tests across 4 files. [1.2s]\n")), [30, 0, 2]);
  assert.deepEqual(pick(testTotals("ℹ tests 191\nℹ pass 190\nℹ fail 0\nℹ skipped 1\n")), [190, 0, 1]);
  assert.deepEqual(pick(testTotals("# pass 5\n# fail 1\n")), [5, 1, 0]);
  assert.deepEqual(pick(testTotals("..s.                [100%]\n3 passed, 1 skipped in 0.04s\n")), [3, 0, 1], "pytest -q has no ===== frame");
});
