# Local CI

Runs the project's CI job on the developer's machine, in throwaway containers, against a **committed** tree, so a
failure is found before the push instead of after it. Optional: offer it (SKILL.md step 7b) when the project has a
hosted CI workflow. `orchestrator.mjs audit` suggests it when it finds `.github/workflows/*.yml` and no local CI.

## What goes where

| File (in the project) | From | Per project? |
|---|---|---|
| `.agent-team/local-ci/local-ci.mjs` | [assets/local-ci/local-ci.mjs.template](../assets/local-ci/local-ci.mjs.template) | No: copied as-is, like `orchestrator.mjs` |
| `.agent-team/local-ci/local-ci.json` | [assets/local-ci/local-ci.json.template](../assets/local-ci/local-ci.json.template) | Yes: name, images, the steps each mode must produce |
| `.agent-team/local-ci/ci-run.sh` | [assets/local-ci/ci-run.sh.template](../assets/local-ci/ci-run.sh.template) | Yes: the workflow job's steps and env |
| `.agent-team/local-ci/ci-services.sh` | [assets/local-ci/ci-services.sh.template](../assets/local-ci/ci-services.sh.template) | Yes, and only if a mode has a `services` step |
| `.githooks/pre-push` | [assets/local-ci/githooks-pre-push.template](../assets/local-ci/githooks-pre-push.template) | No: refuses a push whose tree has not passed |

All four `.agent-team/local-ci/` files are **sealed** (`orchestrator.mjs seal`): they define what "passed" means, so an
agent must not be able to change them, the same as a gate config. After a person edits them, re-seal.

Results live outside the checkout (default `~/.agent-team/local-ci/<name>/`): `latest.txt` (this run, step by step),
`history.csv` (one row per run), `queue.txt` (refs for the nightly run) and `runs/<time>-<tree>-<mode>/` (one log per
step). Nothing the runner does dirties the working tree.

## Setting it up: `init`

```
node .agent-team/local-ci/local-ci.mjs init [--job [file:]job] [--force] [--dry-run] [--no-pin]
```

`init` writes `local-ci.json`, `ci-run.sh` and (when the job has services) `ci-services.sh` by translating the project's
own workflow, the source of truth, rather than guessing:

- **Which job.** Of the jobs in `.github/workflows/*.yml` that run commands, the one most like "the checks of a push":
  triggered by push or pull_request, running tests, not deploying, not Windows/macOS-only. The report names the others;
  `--job` picks one (`--job ci.yml:test`).
- **Image.** The job's `container:`, else the setup actions (setup-node, setup-python, setup-go, setup-java, setup-ruby,
  setup-php, rust-toolchain, setup-bun) and their versions (`node-version: 20.x` → `node:20-bookworm`; a version file
  such as `go.mod` or `.nvmrc` is read). A second language becomes a setup step to fill in. With Docker running, every
  image is pulled once and **pinned by digest**; `--no-pin` skips that.
- **Steps.** Every `run:` step, in order, with its `working-directory`, step env and `shell: bash` (pipefail), as a
  bash function run with `set -e`, like the hosted runner. The first install step stops the run if it fails. The
  matrix runs one combination (the first of each list) and the report says so.
- **Services.** `services:` become `docker run` lines in `ci-services.sh` with their ports, env and health checks;
  `servicesImage` is `docker:dind`. A job in a container reaches services by name; here they are on localhost, and
  the env is rewritten to match.
- **Env and expressions.** The workflow, job and step env come along. `${{ matrix.x }}` takes the chosen value;
  `${{ secrets.X }}` and `${{ vars.X }}` become `$X` plus an `export X='<secret X: ...>'` placeholder (the file is
  committed: a dev-only value, never the real one); any other expression with no local meaning becomes a placeholder.
  The runner refuses to start while a value placeholder is left, and `lint` reports every placeholder.
- **Skipped, and reported.** `actions/checkout` (the runner puts the commit in /src), caches (`keepDirs` and
  `/src/.lci-cache` do that), artifact uploads, coverage uploads, and anything that deploys or publishes. Another
  `uses:` action is skipped with a note to redo what it does in `ci-run.sh` if the checks need it.
- **Modes and tests.** `ci` is the whole job (with `services` first when it has services) and the default; `quick` is
  the install and static checks, when there are any. `testSteps` gets each test step whose runner's summary the runner
  can count (pytest, Jest, Vitest, Mocha, Bun, `node --test`, `go test`, which runs with `-v` for this, gotestsum,
  cargo). A test step with an unknown runner is named in the report: add it with a `testTotals` pattern.
- **No workflow.** The stack decides: package.json scripts with the lockfile's package manager, pyproject /
  requirements with uv, poetry or pip and pytest, go.mod, Cargo.toml, composer.json.

It never writes over existing files without `--force`; `--dry-run` prints the files instead. `local-ci.json` records the
workflow file and its hash (`source`); `lint` warns when the workflow has changed since, so the two do not drift
apart unnoticed. What init writes is a first draft, made the same way every time: read it, fill the placeholders, run
it, and compare with a hosted run of the same commit. Then seal.

What it does not try to do: emulate GitHub Actions. Tools that do (`act`) run every action in a runner image of many
GB and still differ from the hosted VM; translating only the `run:` steps keeps the local job small, readable and
editable, and the actions it cannot translate are listed instead of guessed.

## Fitting it to a project by hand

Read the project's CI workflow first; the local copy must run the same job, not a guess at it.

1. **`local-ci.json`.** `name` is a short lowercase id (every container and volume is `<name>-lci-*`). `image` is the
   image the workflow's job runs in, pinned by digest. `modes` lists the step names each mode must report: usually
   `quick` (install, static checks, unit tests: minutes) and `full` (`@quick` plus services, migrations, integration
   tests, build). `testSteps` names the steps whose log must show test totals. `keepDirs` names dependency folders kept
   between runs (`node_modules`, `.venv`, `vendor`) so installs are fast.
2. **`ci-run.sh`.** One `step <name> <dir> <command>` per workflow step, same order, same env (dev-only placeholder
   values, never a real secret: the file is committed). The install step ends with `|| exit 1`; everything else keeps
   going so one run reports every failure.
3. **`ci-services.sh`** (only for a `services` step). Start what the workflow's `services:` or compose setup starts,
   each image pinned by digest, publishing ports on the Docker-in-Docker container; the steps container shares its
   network, so services are on `localhost` exactly as in the hosted job. Set `servicesImage` to a pinned `docker:dind`.
4. **Check it.** `node .agent-team/orchestrator.mjs lint` reports placeholders left in either script, unpinned images,
   a services step without a services image, and a missing pre-push hook. Then run
   `node .agent-team/local-ci/local-ci.mjs` and compare the step list and test totals with a hosted run of the same
   commit. A step that passes here and fails there (or the reverse) means the two have drifted.
5. **Seal.** `node .agent-team/orchestrator.mjs seal` in a terminal.

When the workflow changes (a step, an env var, an image), change `ci-run.sh` / `ci-services.sh` in the same commit.
Each commit is tested with the copies of these files in that commit, so old commits keep their old steps.

## Running it

```
node .agent-team/local-ci/local-ci.mjs                       # default mode on HEAD
node .agent-team/local-ci/local-ci.mjs --mode full           # another mode
node .agent-team/local-ci/local-ci.mjs --ref my-branch       # another commit or tree id
node .agent-team/local-ci/local-ci.mjs --force               # run again even though this tree passed
node .agent-team/local-ci/local-ci.mjs verify [ref]          # exit 0 if that tree already passed (no run)
node .agent-team/local-ci/local-ci.mjs status                # last result and recent history
node .agent-team/local-ci/local-ci.mjs schedule [--time 01:00] [--mode full] [--remove] [--dry-run]
```

Exit codes: 0 pass (or already passed), 1 fail or refused, 2 busy and `--no-wait` was given. A tree that passed a mode
is not run again; a mode that runs every step of another (full runs every quick step) counts for it. It refuses to start
with less than `minFreeGb` free (results folder and Docker's disk) or when Docker does not start within 5 minutes
(it starts Docker Desktop on Windows and macOS; on Linux the daemon is a service it does not start).

## Several projects on one machine

Every project's runs on the machine share **one queue** (`~/.agent-team/local-ci/.machine/`), so heavy runs do not pile
up and slow each other into their time limits. It follows what hosted CI systems do (GitLab resource groups, GitHub
Actions concurrency groups, Buildkite concurrency limits: a limit per kind of job, and a first-come-first-served queue in
front of it), with weights so light work still overlaps:

- **Weighted slots.** The machine has a capacity (default 2). Each run takes its mode's weight (`weights` in
  local-ci.json; default 2 for a mode with a `services` step, else 1). Two quick runs share the machine; a full run
  waits until it can run alone, and nothing joins it while it runs.
- **First come, first served.** A run never jumps an older waiting run, so a stream of quick runs cannot starve a full
  one. A run of the same project never overlaps another.
- **Memory floor.** While another local CI run is going, a run waits while free RAM is under `memoryFloorGb` (default
  4). CPU contention only slows jobs, so it is not a reason to wait; running out of memory fails them, so it is.
- **Waiting is not running.** The time limit starts when the run is admitted; the wait has its own limit
  (`maxWaitMinutes`, default 120), after which the run fails as "machine busy" (a nightly ref stays queued). `--no-wait`
  returns exit 2 at once instead, for scripts that must not block. `status` shows what runs and what waits.
- **Hard caps.** `limits` in local-ci.json (`cpus`, `memory`) are passed to every container as `--cpus` / `--memory`,
  so a run cannot freeze the PC even alone; a step killed at the memory cap is reported as out of memory. On Windows,
  Docker Desktop runs every container in one WSL machine: keep the cap under its `memory=` in `.wslconfig` (`lint`
  warns when it is not).
- **Disk watched during the run.** Free space is checked every minute, not only at the start; below `minFreeGb` the run
  is stopped (its containers removed) and reported, instead of filling the disk.
- **One name, one checkout.** A second checkout using the same `name` is refused, since it would share containers,
  volumes and results.

Machine settings go in `~/.agent-team/local-ci/machine.json`: `{ "capacity": 2, "memoryFloorGb": 4, "maxWaitMinutes": 120 }`.
Raise `capacity` on a big machine; set it to 1 to run every job alone.

`schedule` adds a nightly run: on Windows a Task Scheduler task that runs only while the user is logged on, may wake the
PC, does not start on battery, and is stopped after the time limit plus the longest wait for a turn (so a night when
another project runs first still finishes); elsewhere it prints the crontab line to add. Two projects scheduled for the
same minute do not collide: one runs, the other waits its turn. The nightly run tests `queue.txt` in order, removes each ref that
passes and keeps the ones that fail; with an empty queue it tests HEAD.

## How it fits the agent system

- **Push only what passed.** Install the pre-push hook (`git config core.hooksPath .githooks`, the folder the security
  gate's pre-commit hook uses) and add this row to AGENTS.md's always / ask first / never table:
  `| Push a commit whose tree has not passed local CI | never | pre-push hook (local-ci.mjs verify) |`.
  The hook runs nothing itself; it checks `history.csv` for the tree and prints the command to run.
- **Who runs it.** The orchestrating session, after a phase's commits and before a push, runs the quick mode once
  (`--ref HEAD`), not each specialist after each change: their own `selfVerification` is the fast per-layer check, and
  local CI is the whole job, once. A failure goes to the agent that owns the failing step's files with the log path.
- **Headless runs.** roster `integrationCheck` can be the quick mode (`node .agent-team/local-ci/local-ci.mjs --ref
  HEAD`): it runs after every merge, and a failure rolls the merge back. It takes as long as the job, so use it only
  when merges are infrequent; the pre-push hook is the cheaper default.
- **`status`.** `orchestrator.mjs status` prints the last local CI result and whether HEAD's tree has passed.
- **Agents never edit it.** The four files are sealed and listed in no agent's ownership. An agent that finds a step
  wrong reports it; a person changes the script and re-seals.

## What it does not do

- It does not test uncommitted work. Commit first (a work-in-progress commit is fine; the tree id is what is recorded).
- It is not the hosted CI: secrets, OS matrices, caches and deploy steps stay there. Keep the local job to what the
  hosted job checks, and let the hosted run stay the record.
- It runs one job. A workflow with several jobs gets the one that fails most often first; add modes for the others.
