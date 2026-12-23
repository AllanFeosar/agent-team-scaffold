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

## Fitting it to a project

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

Exit codes: 0 pass (or already passed), 1 fail or refused, 2 another run holds the lock. A tree that passed a mode is
not run again; a mode that runs every step of another (full runs every quick step) counts for it. It refuses to start
with less than `minFreeGb` free (results folder and Docker's disk) or when Docker does not start within 5 minutes
(it starts Docker Desktop on Windows and macOS; on Linux the daemon is a service it does not start).

`schedule` adds a nightly run: on Windows a Task Scheduler task that runs only while the user is logged on, may wake the
PC, does not start on battery and stops after 4 hours (`timeLimitMinutes` defaults to 230 so results are still
written); elsewhere it prints the crontab line to add. The nightly run tests `queue.txt` in order, removes each ref that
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
