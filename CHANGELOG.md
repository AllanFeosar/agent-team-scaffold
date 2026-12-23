# Changelog

Generated projects record the version they were scaffolded from in `.agent-team/scaffold-version`, so a
retrofit (SKILL.md step 8) knows which template generation it is diffing against.

## 1.14.0 — 2026-12-23

### Added
- **Local CI: `init` writes the per-project files from the project's own CI workflow.** `node
  .agent-team/local-ci/local-ci.mjs init` reads `.github/workflows/*.yml` (with a small built-in YAML reader, no
  dependency), picks the job most like "the checks of a push" (`--job` to choose), and writes `local-ci.json`,
  `ci-run.sh` and, when the job has services, `ci-services.sh`:
  - the image from the job's `container:` or its setup actions and versions (version files such as `.nvmrc` and
    `go.mod` are read), each image pinned by digest when Docker is running;
  - every `run:` step in order, with its working directory, env and shell, run with `set -e` like the hosted runner;
    the matrix's first combination; services with their ports, env and health checks (a container job's service
    names become localhost);
  - checkout, cache, artifact and coverage uploads and deploy/publish steps skipped and listed; a secret, variable
    or expression with no local value left as a placeholder;
  - modes `ci` (the whole job, the default) and `quick` (install and static checks), test steps whose summaries
    can be counted, dependency folders and package caches kept between runs.
  With no workflow it sets up the stack's usual checks (Node with npm/pnpm/yarn/bun, Python with uv/poetry/pip and
  pytest, Go, Rust, PHP). It never writes over existing files without `--force`; `--dry-run` prints them.
- **Local CI refuses an unfilled value.** A `ci-run.sh` or `ci-services.sh` line that still holds a secret, variable
  or expression placeholder fails the run before it starts, instead of running with a made-up value.
- **Lint: the workflow changed since local CI was generated from it.** `init` records the workflow file and its hash
  in `local-ci.json` (`source`); `orchestrator.mjs lint` warns when the file changed or is gone. The audit
  suggestion for a project with a hosted workflow now points at `init`.
- **Test totals for more runners:** `go test -v` (each test's result line), cargo, Mocha, Bun and `node --test`.

### Fixed
- **Local CI: `pytest -q` was "no test totals".** Its summary (`2 passed in 0.01s`) has no `=====` frame, so a
  passing pytest step failed the run. Found by running a generated setup on Docker.

## 1.13.1 — 2026-12-23

### Fixed
- **Local CI: `schedule` failed on Windows.** It passed `-DisallowStartIfOnBatteries` and `-StopIfGoingOnBatteries` to
  `New-ScheduledTaskSettingsSet`, which has neither (only `-AllowStartIfOnBatteries` and `-DontStopIfGoingOnBatteries`,
  to turn the defaults off), so no nightly task was ever added. Both behaviours are the defaults; the flags are gone. A
  Windows-only test now runs every statement of the generated task script except the registration, so a wrong cmdlet
  or parameter fails the suite instead of only being printed by `--dry-run`.
- **Local CI: Docker Desktop was only looked for in `%ProgramFiles%\\Docker\\Docker`.** Installed elsewhere (another
  drive), a run that found Docker stopped could not start it and failed after 5 minutes. It is now also found beside the
  docker CLI on PATH (`<install>\\resources\\bin\\docker.exe`, the app two folders up).

## 1.13.0 — 2026-12-23

### Added
- **Local CI (optional, `assets/local-ci/`, SKILL.md step 7b, [references/LOCAL-CI.md](references/LOCAL-CI.md)).** The
  project's CI job, run on the developer's machine in throwaway containers against a COMMITTED tree, so a failure is
  found before the push. Built from a working per-project tool and made generic:
  - `local-ci.mjs` is copied as-is (Node builtins, Windows, macOS and Linux). Everything per project is in
    `local-ci.json` (name, images, the steps each mode must produce, test steps, dependency folders to keep) and
    `ci-run.sh` / `ci-services.sh`, filled from the project's workflow file.
  - It archives the commit (`git archive`), never the working tree, and never changes the checkout. A commit is tested
    with the `ci-run.sh`, `ci-services.sh` and `local-ci.json` IN THAT COMMIT, the way a hosted CI reads its workflow.
  - A tree that passed a mode is not run again (`--force` runs it); a mode that runs every step of another covers it.
    A listed step that did not run fails the run, and so does a test step whose log has no test totals (Vitest/Bun,
    Jest, pytest and gotestsum are read; other runners take a pattern).
  - Only `<name>-lci-*` containers and volumes; the source volume keeps dependency folders so installs are fast. A
    `services` step starts a pinned Docker-in-Docker container running `ci-services.sh`, whose network the steps share.
  - **One queue for every project on the machine**, so heavy runs do not pile up: weighted slots (capacity 2 by
    default; a mode with services weighs 2 and runs alone, other modes weigh 1 and can share), first come first
    served, a memory floor while another run is going, and a separate wait limit so waiting does not eat the run's
    time limit (`--no-wait` exits 2 instead). A run of the same project never overlaps another; a second checkout
    with the same `name` is refused. Modelled on hosted CI concurrency groups, with weights so light work overlaps.
  - Optional `limits` (`--cpus`, `--memory`) on every container, a step killed at the memory cap reported as out of
    memory, and free disk watched during the run, not only at the start. `lint` warns when the memory cap exceeds
    Docker Desktop's WSL machine.
  - Refusal on low disk or when Docker does not start (it starts Docker Desktop on Windows and macOS), a time limit,
    `latest.txt`, `history.csv` and per-step logs outside the checkout.
  - `--nightly` tests `queue.txt` in order and removes each ref that passed; `schedule` adds a Task Scheduler task on
    Windows (logged-on only, may wake the PC, not on battery, 4-hour stop) or prints the crontab line elsewhere.
  - `verify [ref]` exits 0 only if that ref's tree already passed. `githooks-pre-push.template` uses it to refuse a
    push whose tree has not passed, in a second, naming the command to run.
- **Orchestrator:** `.agent-team/local-ci/` is sealed and closed to agents like a gate config (it defines what
  "passed" means). `lint` reports placeholders left in the scripts, unpinned images, a services step without a services
  image and a missing pre-push hook. `status` prints the last local CI result and whether HEAD's tree has passed.
  `audit` suggests local CI when the project has a hosted workflow and no local twin.

## 1.12.0 — 2026-12-23

Measured over 16 days in two projects on 1.11.0 (about 200 subagent runs, 125 commits) and one headless run on a
second provider. 1.10.0's report fix held: false "no report" send-backs fell from 71% and 14% of runs to 7% and 0%.
What remained was noise in the ownership guard, a headless failure nobody could diagnose afterwards, and an
orchestrating session that was still 44-46% of the whole cost because its warning only appeared in a report.

### Added
- **The orchestrating session is told when it is too big, in the session.** A `UserPromptSubmit` hook reads the
  session's current context from the end of its transcript and, once it passes `orchestratorContextLimit` (default
  300k), shows the person a line and asks Claude to bring STATUS.md up to date so a fresh session can take over. Once
  per 100k step; `0` turns it off. Measured: sessions peaked near 1M tokens, re-read on every turn. `lint` warns when
  the hook is not wired; the settings template wires it.
- **A stale seal is said where the person sees it.** The same hook checks the seal and, once per distinct set of
  changed files, says which protected files changed and that `seal` must be run. Until then every subagent's gate
  failed on "protected files changed" and, after three, its circuit breaker stopped checking: 4-5 of every ~100 runs
  went through unchecked, because the gate's "run seal" message reached the subagent, not the person.
- **A scratch folder, `.agent-team/scratch/`.** Every agent may write there, it ignores itself, and nothing in it is
  committed. The working-economy note sends throwaway scripts and probes there. Measured: most remaining ownership
  refusals were an agent's one-off helper (`tmp_check.mjs`, `probe.tmp.py`) in another agent's folder.
- **AGENTS.md template: do not watch a running specialist; dispatch two to four per wave.** Pulling a running agent's
  transcript copies tens of thousands of tokens into the orchestrating session for good; five or more agents at once
  usually means related tasks should be one brief.

### Changed
- **Tool output is never an ownership violation and never committed.** `__pycache__`, `*.pyc`, `.coverage`,
  `.pytest_cache`, `node_modules`, `.next`, `test-results`, `playwright-report` and similar are allowed for every agent
  in the live hook, the shell-write check and the headless check, and excluded from the orchestrator's commits; roster
  `generatedPaths` adds a project's own. Measured: a headless worker's first attempt was rejected for two `.pyc` files
  its own test run created.
- **A failed self-verification keeps the end of its output** (`tail`, last 1500 characters) in its event. A blocked
  headless dispatch used to log only `pass: false`, so once its worktree was gone a real test failure could not be
  told from a missing tool or a stopped container.
- **Escalation says what it did.** A step up the tier ladder that lands on the same model (no `tiers` in providers.json,
  or two tiers on one model) keeps the starting tier, and each `attempt` event records the model it ran
  (`cli-default` when none was passed). Measured: three attempts logged default, high, high all ran one model.
- **`audit` credits a project's own guard.** A risky-action row that names a script under `.claude/hooks/` that exists
  and is wired in settings counts as enforced, even when the orchestrator policy it also names is on warn. It was a
  high-severity false alarm.
- **providers.json template: Gemini verified.** `--skip-trust --approval-mode yolo -p ""` for work and
  `--approval-mode plan` (the CLI's read-only mode) as `adviceArgs`, so Gemini can be a council member or a verifier
  without guessing a safety flag. Notes the empty `-p` (the CLI appends it to stdin), exit 55 in an untrusted folder,
  and API-key auth. The Codex entry's notes are re-verified on a current CLI.

## 1.11.0 — 2026-12-07

Measured against a three-layer way of working with coding agents: a **spec** that carries the user's real goal, a
**verifier** that checks the output against criteria set up front, and an **environment** whose hard rules live in
hooks rather than in instructions an agent can ignore. The scaffold had most of each layer; these close the gaps.

### Added
- **`orchestrator.mjs audit [--all] [--json]`.** The setup as a whole, ranked: the top 5 gaps across the instruction
  files, specs, playbooks and contracts, skills and guardrails, each with the file, the problem and the exact fix; then
  every risky action in AGENTS.md's always / ask first / never table with what enforces it (`hook`, `LOGS ONLY` when the
  named policy is not `enforce`, `NO HOOK`, or a stated reason). Exits 1 when a high-severity gap is open.
- **AGENTS.md template: an always / ask first / never table**, sorted by what a mistake costs. Every ask-first and never
  row names the hook that enforces it, or says `none` and why. A line in an instructions file is a request; a hook is a
  rule the agent cannot get past. The generic rows come filled in (ownership, protected files, the security gate, the
  tamper check, the model policy); the project adds its own.
- **AGENTS.md template: a verification plan for every multi-step dispatch:** checks precise enough to fail, a past
  example as the format to match where one exists, and a check against the running system where the work reaches one.
- **`lint` checks hook wiring.** Every guard here is a Claude Code hook, and a hook that is not in
  `.claude/settings.json` does not run, while the roster and the seal still say it is on. lint now reports a missing
  SubagentStop, Write/Edit, Bash, Agent or SubagentStart hook, a subagent or security gate script nothing runs, an
  enforced policy whose hook is missing, and a stop-hook timeout too short for the second-model check.
- **One approved example shown to every run.** A playbook's `examples/` folder held approved past output, but nothing
  put it in front of the agent. The SubagentStart digest and the headless prompt now carry one, as the format to
  match: the agent's roster `example`, else the first file named `good*`, else the first not named `bad*`, capped at
  `exampleLines` (default 40). The path cannot leave the examples folder.
- **Second-model check in live sessions** (opt-in: an agent's `verifier` with `"live": true`). The headless path has
  had an independent reviewer since the verifier was added; a live session had only the agent's own word. When a run
  changed at least `verifier.minFiles` files (default 3), the SubagentStop hook asks the verifier's provider to review
  the diff since the run started against the task and the Definition of done, and sends the run back once on FAIL.
  It fails open when the reviewer is unavailable. The settings template's SubagentStop timeout is now 360 s for it.
- **Spec template: a Goal and confirmed Key decisions.** `spec.md` now opens with the decision or outcome the work feeds,
  in the user's words and drawn out by interview, since only the user knows it; lists every decision the draft made
  that the user did not state, each `[confirmed]` only after the user agrees; and keeps one spec per outcome the user
  can check. `audit` flags a spec without a Goal or with unconfirmed decisions.
- **Playbook template: an external check.** A job that deploys, migrates, publishes or configures something reads the
  result back from that system (a health endpoint, a deployed version, a row count) instead of trusting its own report;
  if it cannot reach the system, the check goes under UNVERIFIED.

## 1.10.0 — 2026-12-04

Found by measuring two live projects on 1.9.1 (about 650 subagent runs and 2,300 logged events) and reading the
transcripts behind every refusal: which were real misses and which the gate got wrong. Two local patches those projects
had made to their own copies are taken in.

### Fixed
- **Most reports sent back for a missing proof block had one.** Of 48 send-backs whose transcripts survive, 21 were
  reports written as `- PASS: <check>` (a colon, not a dash), and 9 came from runs that had already delivered a full
  report and then spoke again: a background job finished and woke the run, or the coordinator asked a follow-up ("reply
  'no change'"), and the hook judged only that last line. In one case the coordinator's report was lost and the
  follow-up was refused too. The check now accepts `PASS:`/`FAIL:`, `**PASS** —` and a `Not verified` list, and passes a
  run whose transcript already holds a delivered report (text or hand-back). Measured on the same runs, report
  compliance in `usage` goes from 60–82% to 88–100%: the agents were mostly complying.
- **Hook state was one shared file, and parallel runs lost each other's updates.** Every shell call of every running
  subagent rewrote it, so a hook that read before another wrote put the old content back, and a read during a write
  wiped every record. A lost start record silently skips that run's tamper check. Each record is now its own file
  (`run-<id>`, `loops-<id>`, `model-<agent>`), written to a temp file and renamed into place. A new test runs six
  agents' hooks in parallel; it fails on 1.9.1.
- **The loop-breaker refused ordinary work.** It compared the first 160 characters of a command, and commands opening
  with a long `cd "<path>" &&` or a path assignment share those while doing different things. The whole command is now
  compared (hashed past 160 characters), and the logged verb skips leading `cd`/assignment steps.
- **SubagentStop gate (PowerShell): concurrent stops broke its state file** (taken from a project's local fix: 168 of
  1,116 reads failed under contention there). Reads retry briefly and anything but an object is a fresh state; writes go
  through a temp file and a rename. The seal ignores the `.subagent-gate-state.json.<pid>.tmp` file.
- **SubagentStop gate (both): a run was sent back for another run's failure.** Several agents share one working tree,
  so a read-only audit or council advisor stopping after someone else's failing change was told to fix it, and its
  real answer was lost (taken from the same project's local fix, tightened). The gate now fingerprints the uncommitted
  tree (runtime files left out); a run whose stop finds the tree exactly as the last check left it goes through when
  that check passed or was for a different run. The run that failed it is still sent back: stopping again without a
  change does not get past the gate. The sh gate reads the agent id without `jq`.
- `report_missing` and `tamper_suspected` events now carry the `agentId`, so a refusal can be matched to its run.

### Added
- **Shell writes are judged by the ownership rules** (`shellWritePolicy`, default `warn`). The Write/Edit guard never saw
  a file written through the shell, and an agent did write another agent's files that way; a project built its own hook
  for it. The PreToolUse hook now reads the write targets of common shell forms (redirects, `tee`, `cp`/`mv`/`ln`, `rm`,
  `touch`, `mkdir`, `sed -i`, `truncate`, PowerShell `Set-Content`, `Out-File`, `New-Item`, `Copy-Item` and the like),
  follows a `cd` earlier in the same command, drops heredoc bodies, and skips variables and paths outside the
  repository. A hit is logged as `ownership_violation` or `protected_write` with `via: "shell"`; `enforce` refuses it.
  Write/Edit and shell writes now share one rule list, so they cannot drift; both treat `node_modules/` as installed
  output that any agent may change.
- **`usage` reports the orchestrating session's own cost.** It was shown only as output tokens. In both projects it was
  46% of the whole cost (one session ran 10 days and 1,041 turns, its context peaking at 880k tokens), more than any
  agent. `cost.orchestrator` gives its units, share and peak context, and a flag says to start a fresh session past
  `orchestratorContextLimit` (default 300k). The AGENTS.md template gets the matching rule.
- **`turnBudgetByModel`** in roster.json (taken from a project's local patch): the working-economy note's turn budget
  per model, for the model the dispatch asked for, else the agent's declared one.
- **`lint` warns when an agent preloads more than `maxPreloadedSkills` skills** (default 4). Each one in `skills:` is
  loaded in full into every run: measured, 11 to 25 preloaded skills put 46 to 93 KB into a run's opening context.

## 1.9.1 — 2026-11-26

Found measuring a real project's whole run history (about 300 subagent runs over five weeks) against its git log
and audit ledger. Routing worked: cost per commit fell by about 45% from 1.6.0 to 1.9.0. But four of the numbers
`usage` and the hooks reported were wrong, and the gate's own failures were invisible.

### Fixed
- **Reports handed back through a tool were treated as missing their proof block.** A subagent can deliver its report
  through a hand-back tool (a `tool_use` named like `SubagentHandback`) and then say one short line. The SubagentStop
  hook read only `last_assistant_message`, so it sent valid reports back for a second copy, and `usage` showed 0–13% of
  reports carrying the block when the real figure was 69%. Both now accept the last hand-back's text too.
- **`usage --days N` divided the cost by commits the transcripts did not cover.** Claude Code removes old transcripts,
  so a long window held a few days of runs and every commit of the whole window: cost per commit came out at about a
  sixth of the real figure. Commits are now counted from the first run the transcripts hold. When that is later than
  the window asked for, `cost.coverageFrom` is set and a flag says so, pointing at `events.jsonl` for older per-run totals.
- **Empty stops were logged as runs.** A SubagentStop with no agent type and no turns was logged as an `(unknown)` run of
  zero cost (259 of them in one log), which inflated run counts and shrank per-run averages. These are no longer logged.
- **Default price weights updated to current list-price ratios:** a cache read is 0.05 of an input token (was 0.1), the
  light tier 0.05 of the middle tier (was 0.33), the largest tier 4x (was 5x). The top tier stays 2x and output 5x.
  Cache reads are most of a coding agent's tokens, so the old weight about doubled their share of the cost.
  `roster.costWeights` still overrides every value.

### Added
- **`usage` reports whether the gate is still checking.** It flags a seal that no longer matches the sealed files (the
  tamper check then fails on every run until a person re-seals), and runs where a SubagentStop gate check tripped its
  circuit breaker and was let through unchecked, by check name. `--json` carries both as `gate`.

### Not done
- `usage` still reads only transcripts. Rebuilding older periods from `events.jsonl` is left to the reader (the flag
  says where the data is).

## 1.9.0 — 2026-11-16

### Added
- **Two habits for what a person reads**, from a second-hand description of an experienced user's workflow (so unmeasured;
  see REFERENCE.md, "Explaining things to people"). AGENTS.md template: a section "Explaining things to the person" with
  plain words first (two or three short sentences before the detail, unchecked things said simply too) and a picture
  before a thousand words (a diagram, or one self-contained HTML page under `docs/explainers/`).
- A "In plain words" field in the handoff report template (and its Required-fields checklist) and a "Plain summary" line
  in the security audit ledger template, so the person who reviews can read the top of an entry without the detail.

## 1.8.0 — 2026-11-16

Found re-reading a real project's cost ten days after 1.7.0. The audit routing worked (checking fell from 54% to 15% of the
cost), but cost per commit more than doubled: one subagent run spent 348 of its 468 shell calls polling a background job's
output file (about 24% of the whole window's cost in one run), and builders ran on the top tier because the route table
I had written called auth work "deep".

### Added
- **A loop-breaker for subagents.** The PreToolUse hook, given a `Bash|PowerShell` matcher, counts the same shell command
  (digits ignored) per subagent run and refuses it from the `loopThreshold`th time (default 15) with the way out: run the
  job in the foreground with a long timeout, or wait once. `loopPolicy` is `enforce` by default; `warn` only logs a
  `loop_detected` event. `shellCallCap` (opt-in) refuses any shell call past a cap, so a run must stop and report.
- **`usage` flags polling loops**: runs that repeated one command 20+ times, the turns they burned, and the way out.
- The "Working economy" note in each subagent's context now says never to poll a background job.
- AGENTS.md template: a "never poll a background job" rule.

### Fixed
- **The route table treated auth and tenancy work as top-tier "deep" work.** That put implementation, not just design, on
  the most expensive model. The table is now design (the decisions) on the top tier, and build (implementing an accepted
  spec, sensitive areas included) on the middle tier at medium or high effort, with audit depth carrying the extra
  care. Plan with the strong model, build with the middle one.
- The hooks template had no shell matcher, so no hook could see a subagent's shell calls.

## 1.7.0 — 2026-11-06

Routing. Sources: a published routing playbook (vendor documentation, production write-ups and papers, with its own
caveats), and a re-reading of a real project's cost, where checking was about half the spend and effort was set per
agent, never per task.

### Added
- **An effort axis.** A provider with an `effortFlag` (the `claude` CLI documents `--effort <level>`) gets an effort
  with every dispatch: the tier's default from `tierEfforts`, an agent's own `effort`, a queue item's `[effort:x]`, or
  `spawn --effort x`. Providers without the flag behave exactly as before.
- **Effort first, then the model, on a failed check.** The retry ladder is now: same model with one more step of effort,
  then the next tier at its own default effort (light/low, light/medium, default/medium, high/high). A cheap tier gets
  one extra effort step, not five attempts. `escalateEffortFirst: false` restores tier-only steps; `--no-escalate` pins
  both axes for a fair model comparison.
- **`tier "<task>"` suggests an effort too, and learns from this project's own dispatch log.** Each dispatch's end event
  now carries the start tier, the effort of every attempt and short hashes of the task's keywords (the log still never holds prompt text). When two or more similar past tasks
  (a nearest-neighbour match on the words) needed escalating, `tier` raises the start and says why. It never lowers a
  start below what the rules say, and with `autoTier` it stops starting such a task on the cheap tier.
- **`risk` names the route an audit needs**: the middle tier at medium effort for a light audit, the top tier at high effort
  for a full one.
- **`usage` reports cost per commit.** Relative units from assumed price weights (`roster.costWeights`, defaults are
  assumptions to replace with your real ratios): total, per commit, the 90th-percentile run, share by model and agent. It
  warns when the security agent is 40% or more of the cost, and shows the headless escalation rate by start tier.
- AGENTS.md template: a route table (quick, build, deep, re-check, escalate) with tier and effort, the effort-first rule,
  and a rule to review routing against the log.
- `lint` checks effort values, `effortFlag` and `tierEfforts`.

### Not done, and not measured
- Whether the effort ladder or the routing memory saves anything on a real project is unmeasured; Haiku as the cheap rung
  rests on one small pilot (4 of 4 mechanical tasks). The memory only sees headless dispatches (`dispatch_end`), not
  live-session ones. The eval runner still compares tiers, not efforts.

## 1.6.1 — 2026-11-06

### Fixed
Two `usage` flags raised false alarms on a project that was working normally (found re-reading a real project's usage
a day after they were added).
- **"Audit chain" fired on audits of different changes.** Each slice of a build gets its own audit and re-audit, so a
  chain of seven runs was a series of slices, not a fix loop. A chain now counts only when two re-audits come back to
  back (a third round on one change). A run is a re-audit when the head of its dispatch prompt says so; the body is
  ignored because it often mentions earlier rounds in passing, and a run whose dispatch cannot be read still counts, so
  older logs keep the flag.
- **"Audit entries share one shape" kept firing after the batches were done.** It now looks only at ledger entries in
  the `--days` window, or the last 14 days without one.

## 1.6.0 — 2026-11-05

Found by measuring where three days of a real project's subagent tokens went (one project, so a mechanism and not a
rate). Output was 1.5M tokens; cache reads were 249M, 164 times as much. Every turn re-reads the whole conversation, so
a run costs roughly turns times context, and the context grows with each turn. Security audits held 53% of the cache
reads, 91% of turns made a single tool call, and seven runs over 80 turns used 48% of all cache reads. Test-suite output
was only 5% of shell output; reading code (file dumps, greps, diffs) was 86%.

### Added
- **`usage` shows the context cost of runs.** Cache reads against output, how large a run's context is when it starts
  and per turn, turns per run and per agent, each agent's share of cache reads, the share of tool turns that made a
  single call, and the share of cache reads in runs over 80 turns. It flags a project whose turns are almost all single
  calls, and one whose cost sits in a few very long runs.
- **A "Working economy" note in each subagent's starting context** (the SubagentStart hook, three or four lines): put
  independent calls in one turn, read slices not whole files, and stop at a clean point and hand off past a turn budget.
  `economyHint: false` turns it off, `turnBudget` changes the 60, and the A/B switch removes it with the playbook digest.
  Whether agents follow it is something to check with `usage` afterwards.
- AGENTS.md template rule "Fewer, fuller turns".

## 1.5.0 — 2026-11-04

Found by classifying three days of a real project's subagent runs by what each was asked to do (one project, so a
mechanism and not a rate). Security audits took 53% of subagent output; five batches that wrapped about 135 route files
in the same call each got a full top-tier audit (about 390K output tokens and 90 minutes), and their findings were
two Mediums that predated the batches. The audits do find real problems in first-time sensitive code; the waste was
re-auditing a shape whose logic was already reviewed.

### Added
- **`auditPatterns`: repeated same-shape work is audited in full once, then light.** A roster entry
  `{ name, match, coverage }` declares a change shape. `risk` runs a whitespace-insensitive diff (`git diff -w`, so
  re-indentation disappears) and classes a file `pattern` when every remaining non-blank, non-comment line matches
  `match`. The first use is a full audit; once the security agent's ledger records `pattern: <name>` (only that agent can
  write the ledger), later batches are light: confirm the diff is still only the shape, run the `coverage` check, and
  do not hunt older issues in the code those files already held. Any file with another changed line is a normal full audit.
  Checked against the five batch commits that prompted this: a tight pattern qualified 121 of 135 route files, and the
  14 it rejected were the ones where error handling had also changed.
- `lint` validates `auditPatterns` (shape, regex, a `coverage` check, a regex that looks too loose); `usage` flags three
  or more audit entries of one shape and points at the fix.
- **A finding older than the change no longer blocks it** (AGENTS.md template). It goes to the backlog with a fix-before
  date or to the person as a queue item, unless it is Critical or High or exposes one tenant's or user's data to another.
  Without this a change touching many files becomes a review of the whole codebase, and each Medium it turns up starts a
  fix, a re-audit and an audit of the fix.

### Fixed
- `usage --days N` reported the main session's output over all history next to subagent totals for the last N days.

## 1.4.0 — 2026-10-31

Found by reading twelve hours of a real project's transcripts (one project, so the numbers are a mechanism, not a rate).
In that window the work was stalled by session limits for about a third of the time, and the guards added friction of
their own.

### Added
- **`usage` reports session-limit stalls.** Claude Code records "You've hit your session limit" as a synthetic
  `rate_limit` message. `usage` now treats it as a limit, not work, and reports each stall (hits that end at the same
  moment are one stall; counted up to the 5-hour window, since the person may return after the reset), the share of the
  period spent waiting, and for each stretch between stalls the output tokens, top-tier share and commits, so "how far
  does one window go" is a number. It flags a project that keeps hitting the limit with a heavy top-tier share.
- **`usage` flags files that keep being refused.** Repeated ownership blocks on one file are reported with whether the
  file has an owner (give it one, or add it to `sharedPaths`) or belongs to another agent (the task was cut across agents).
- **`lint` checks the ownership map against the tree**: tracked files nobody owns (every guarded agent is blocked from
  them), files two agents own, ownership globs that match no file, and test files that match no `testPaths` (so the
  tamper guard cannot see them).

### Fixed
- **The test-tamper guard counted conditional skips.** `if (!db) return ctx.skip()` is how an integration test says it
  needs a service; counting each such line as a skip marker reported one guard as "17 skip markers" and repeated it at
  five different agents. A skip now counts only when it removes a check: `it.skip("x")`, `xit`, `@Disabled`, `it.todo`,
  `skipIf(true)`, or an unconditional `ctx.skip()`; a skip that depends on a condition does not. This reverses the
  1.3.0 change that made `.skipIf` and `.runIf` markers.
- **In a live session an agent was blamed for another agent's uncommitted change.** The check diffed the shared tree
  against the commit recorded at the agent's start, so a skip or deletion left in the tree by someone else showed up at
  every later agent's stop. It now subtracts the state recorded at start.
- **The live ownership check misjudged files in a linked worktree.** A subagent in `.claude/worktrees/<id>/` can report
  the main root as its working directory, so an owned file read as `.claude/worktrees/<id>/src/...` and was refused. A
  path is now judged against the checkout of this repository that actually contains it.
- **`**/` did not match zero directories.** `**/*.test.*` did not match a root-level `a.test.ts`, so such a file was
  neither guarded by the tamper check nor owned by a `**/` ownership glob. It now follows `.gitignore` semantics.

## 1.3.0 — 2026-10-30

### Added
- **Interactive-path hooks** (`orchestrator.mjs hook <event>`, wired by `assets/settings.hooks.json.template`).
  Everything the orchestrator enforced applied only to headless dispatch; in a live session none of it ran.
  Measured on a real project's transcripts, only about a quarter of specialist runs ever opened their
  PLAYBOOK, about a quarter followed its report format, and 27% of dispatches asked for a costlier model than
  the agent file declares. The hooks put the rules in context and enforce them where they matter:
  - `SubagentStart` injects a capped digest of the playbook (Definition of done, decisions, edge cases) into the
    subagent's context. This is the fix for "the playbook is not working": a rule in a file the agent must go
    and open was mostly skipped, a rule already in its context is followed.
  - `SubagentStop` sends an agent back once if its report lacks the playbook's CHECKS / UNVERIFIED block, and
    records per-agent usage (turns, tokens, models) from its transcript.
  - `PreToolUse(Agent)` logs every dispatch and flags (or, with `modelPolicy: "enforce"`, refuses) an upward
    model override unless the prompt says `[escalate: <reason>]`.
  - `PreToolUse(Write|Edit|…)` inside a subagent refuses writes to sealed files and outside its ownership,
    resolving paths against the checkout the call came from (isolated worktrees included).
  - Policies in `roster.json`: `modelPolicy` (warn), `reportPolicy` / `ownershipPolicy` / `protectedPolicy`
    (enforce), `tamperPolicy` (warn), `playbookDigestLines` (80). Every internal error fails open.

- **`orchestrator.mjs usage [--days N] [--json]`**: per-agent runs, share of dispatches, output tokens, model mix,
  playbook-read rate, report-block rate, and upward model overrides, read from Claude Code's own transcripts
  (counts only, never message content). It answers "is the team effective and efficient?" for work done in a live
  session, where the headless run record is empty, and it flags: agents that do almost no work (candidates for
  `"dormant": true`), agents whose playbook is never opened, unexplained model upgrades, and a top-tier model
  that dominates despite the declared tiers.
- **`"dormant": true`** on a roster agent: it is not routed to (queue items and routing evals) until the flag is
  removed. Lets a roster be sized to the work done so far rather than the work imagined.

- **`orchestrator.mjs risk [base [head]] [--staged] [--json]`**: classifies each sensitive file's diff as
  `mechanical` (pure rename, whitespace, comments), `import-only` (imports re-pointed with identical bindings) or
  `logic` (everything else, including new/deleted files and added or removed bindings), and recommends audit
  depth: none / light / full. A real audit ledger showed import-only slices audited at full depth and finding
  nothing. Advisory: the gate still requires a ledger entry for every sensitive path, and anything the classifier
  is unsure about is `logic`.

- **`assets/checks.sh.template`**: the mechanical half of a Definition of done as a script of named checks that
  print the playbook's `PASS|FAIL — check — evidence` lines; call it from `selfVerification` and the gate enforces it
  instead of trusting a sentence in a report.
- **New `lint` rules**: a playbook whose Definition of done is mostly "agent-reported" (move what can be a command
  into `files/checks.sh`), a `files/checks.sh` that `selfVerification` never runs, evals configured but never run (and
  no `--baseline` run, so the playbook's effect is unmeasured), and corrections logged in two places (a project
  lessons file and empty per-agent `notes.md`). New roster key `lessonsFile` makes one file the single correction log.

- **Models**: a `max` tier mapped to `fable` (opt-in only: it draws on a separate credit pool and fails on an account
  without credits), `fable` ranked above `opus` so an unexplained upgrade to it is caught by the dispatch hook, the
  agent template documents `effort` (an agent with none inherits the session's, usually high), and `lint` checks each
  agent's `model` and `effort` values and warns on fable or xhigh/max as an agent default.

- **`stamp write|check|show [label]`**: remembers that a check passed for THIS exact tree (HEAD + uncommitted diff +
  new files), so the next role reuses it instead of rerunning. In a real project the same ~1,000-test suite ran three
  times per change (the agent, the person, the auditor). Write the stamp as the last step of `selfVerification`;
  `check` exits 0 only if the tree is unchanged (`--max-age-min N` adds an age limit).
- **`plan [--json]`**: groups open queue items into batches that can run side by side in separate worktrees.
  Items conflict if they go to the same agent, to agents whose ownership overlaps, or are tagged `[after:N]`; an
  unroutable item is never parallelised. `roster.maxParallel` caps a batch (default 3).
- **`usage` now measures time**: active minutes per agent and for the team, peak concurrency, and the share of busy
  time that overlapped. A gap of more than 20 minutes between a run's messages counts as idle, because first-to-last
  overstates a run that was resumed hours later. It flags work that ran almost entirely one agent at a time.

- **Lean profile and audit policy** (from a real project's measurements plus online research; evidence and sources in
  REFERENCE.md): start with 2–4 agents; an audit policy with a written threat model, re-audits that verify the fix only,
  at most two rounds, severity deciding what blocks (Low/Info to a backlog), depth by `risk`, audit at the merge not at
  every commit, and roadmap before hardening; short dispatch briefs and reports; templates for the threat model, the
  security backlog and the brief/report. `usage` flags a chain of three or more back-to-back audit runs. `lint` notes a
  roster of more than five agents.

- **Using the cheap model as the cheap model.** In a real project the small model produced 0.4% of subagent output:
  a tier only applied if a person tagged the item or set the agent's tier, and nothing recognised mechanical work.
  `orchestrator.mjs tier "<task>"` suggests a starting tier (light only for clearly mechanical work, never near
  auth/tenancy/secrets/migrations/schema/audit, never up); `plan` marks items a cheap model could start; an agent with
  `"autoTier": true` starts such queue items on light in `run-phase` (a failed check still escalates). `spawn` gained
  `--tier` and `--no-escalate`, and the eval runner `--tiers light,default`, which runs every task on each tier with
  escalation off and reports pass rate, time and output tokens per tier. A first pilot is in REFERENCE.md.

### Fixed (found in the 1.3.0 review)
- **A worker could approve its own security-sensitive change (ATS-H1).** The ownership guard allowed
  `.claude/contracts/**` to every agent and the security gate only checks that added ledger lines name each sensitive
  path, so a worker could append its own audit line and pass. When the roster names a `securityAgent`, only that agent
  may change `.claude/contracts/security-audit-log.md`; the headless ownership check and the live `PreToolUse` hook
  both refuse anyone else, and `ownershipGuard: false` does not lift it.
- **The shell security gate had fallen behind the PowerShell one.** `security-gate.sh` did not understand `!` lines
  (a test file that is itself a security control), did not enforce the append-only ledger, did not tolerate an invalid
  pattern that exists only in the previous list, and did not print the "checked N changed file(s)" line CI uses to tell a
  real check from a gate that ignores its arguments. It now matches the PowerShell script (its pretooluse command
  parsing is still simpler; the header says so).
- Test-tamper guard: `.skipIf`, `.runIf` and `.todo` are now skip/disable markers (ATS-L1).
- A tier's model id in `providers.json` is checked against `[A-Za-z0-9._:/-]` at dispatch and by `lint`, as the
  council path already did; the command runs through a shell.

### Tests and CI
- `tests/eval-runner.test.mjs`: the eval runner (graders, `--yes` and clean-tree refusals, `--tiers` with escalation off,
  route evals, `compare`) had no behavioural test, only a syntax check.
- `tests/security-gate.test.mjs`: the same scenarios run against `security-gate.sh` and `security-gate.ps1` (PowerShell
  on Windows, `pwsh` elsewhere), so the two cannot drift apart again; the shell tests were shown to fail against the old script.
- CI parses every `assets/*.json.template` (the hooks template was missing from the list) and `bash -n`-checks the shell templates.

### Fixed (found while building the above)
- A hook command written as one string with `$CLAUDE_PROJECT_DIR` was not expanded and no hook fired; the template
  uses the `args` form with `${CLAUDE_PROJECT_DIR}`.
- Hook stdin is read as a stream: `readFileSync(0)` returned an empty payload on a Windows pipe from some shells,
  which made every guard allow everything.
- Token accounting counts an assistant message once, at its maximum usage. A message is logged on one line per
  content block and its usage grows while streaming, so summing every line overstates and keeping the first line
  understates.

### Changed
- **This repo is now generic.** References to the project the 1.2.0 hardening came from (its name, paths,
  audit IDs and domain vocabulary) were removed from the changelog, docs, templates, comments and tests;
  evidence is now described as "a live run" or "a consuming project". New `AGENTS.md`/`CLAUDE.md` state the
  rule for any session that opens this repo, and `tests/no-project-references.test.mjs` fails CI if a
  consumer's identifiers come back (add names to a local, gitignored `.private-terms` to extend it).
  The security-gate templates' example test-file pattern is now neutral.

### Fixed
- **The integrity seal flagged the SubagentStop gate's own state file.** `.claude/hooks/` is sealed, but the gate
  rewrites `.subagent-gate-state.json` (PowerShell) or `.subagent-gate-state/` (sh) there while it runs, so
  every sealed project reported tampering after the gate's first run. Those exact paths are now excluded by
  default (a consuming project had worked around it with a per-project `integrityExclude`). Look-alike
  names and any other new file in `.claude/hooks/` are still flagged.

### Known issues (found by a security audit of the orchestrator, 2026-10-22; H1 and most of L1 are fixed above)
- **ATS-M1:** child processes inherit the full environment, and `adviseOnce` runs in the project root, so a
  read-only Codex call can still read and send any file it can reach. Fix: allowlisted env for children; run
  advice calls from an empty temp directory.
- **ATS-M2:** `finishMerge` runs `git reset --hard` in the main tree on a failed integration check, trusting a
  clean-tree test taken up to the whole run earlier. Fix: re-check status right before merging and reverting,
  and revert the merge commit instead of resetting.
- **ATS-M3:** `integrity.json` is gitignored, so deleting it silently returns a project to "not sealed";
  `AGENT_TEAM_ALLOW_NONINTERACTIVE_SEAL` lets a non-interactive process seal. Fix: keep the manifest next to the
  key outside the repo or fail when a key exists without a manifest; gate the env override behind the test runner.
  The SubagentStop tamper check runs the working-tree orchestrator from a relative path and shares the 3-strike
  breaker; it should run the HEAD copy from the project dir and not fail open.
- **ATS-L1 (partly fixed):** `[allow-test-changes]` in an unsealed queue line turns the tamper guard off.
- **ATS-L2:** events.jsonl stores up to 200 characters of reviewer output and blocked reasons, and
  `markItemBlocked` writes raw output into the tracked STATUS.md.
- **ATS-L3:** providers spawn with `shell: true`, so on Windows a `codex.cmd` in the cwd can shadow the real CLI
  unless `NoDefaultCurrentDirectoryInExePath` is set. Fix: absolute command paths or set the variable in the spawn env.
- **ATS-L4:** the gate tells the next subagent to revert protected-file changes even when they are an approved
  edit awaiting re-seal; it should say report.
- **ATS-L5:** the range gate runs the worker's own copy of the gate script, and a reviewer with no verdict lets the
  merge proceed.

## 1.2.0

Hardening of the Claude-mode path, driven by running the scaffold in a real project, on top of 1.1.0.

### Added
- **One security gate script, three entry points**: the Claude Code `PreToolUse` hook, the git
  `pre-commit` hook (`assets/githooks-pre-commit.template`, for Codex, Gemini CLI and people), and
  `range <base> <head>` mode, which `orchestrator.mjs` runs on a worker's branch before merging and CI
  runs on pull requests. The orchestrator no longer has its own ledger check, so the headless and
  interactive rules can't drift.
- **`reference-transaction` hook template**: runs the gate in range mode on every local branch update,
  so merges, cherry-picks, rebases, force-moved and new branches are checked too.
- Gate hardening: the path list is read from git (before and after the change, never the working
  tree) and classified with the union of both; the ledger is append-only and only added lines count;
  `!` lines gate a test file that is itself a control; hidden commit forms (`-a`, paths, hook skips,
  `core.hooksPath`, config and alias tricks, plumbing) are refused; a pass prints a summary line.
- **Model tiers per task**: `tier` per agent and `[tier:x]` per queue item, mapped to each provider's
  model through `providers.json` `tiers` + `modelFlag`; a failed check escalates one tier
  (`escalateOnFail: false` turns it off); each dispatch ends with a `dispatch_end` event in
  `events.jsonl` recording the tiers tried.
- AGENTS.md / agent.md rules from live failures: reports are evidence, not proof; a skipped test is
  not a pass (including skips caused by a task runner dropping an env var); parallel agents get
  isolated databases and worktrees and never run tree-wide git commands; a worktree's base commit is
  named and checked; every report ends with "Decisions and assumptions"; the last message is the
  whole report, also after a resume.

### Fixed
- A ledger path followed by a sentence-ending full stop now counts (`a/b.ts.` names `a/b.ts`;
  `a/b.ts.bak` and `a/b.tsx` still don't).
- Merging 1.1.0: `globToRegex` is kept for the ownership and test-tamper guards.

## 1.1.0

### Added
- **Playbooks** (SKILL.md step 3b): per-agent `PLAYBOOK.md`, toolbox (`files/`, `examples/`) and
  correction log (`notes.md`), built by a full interview or by AI-recommended drafting; every line
  tagged `[confirmed]` / `[AI-recommended]` / `[UNCONFIRMED]`. Definition of done with evidence checks.
- **Correction loop** in the AGENTS.md template: diagnose the failing layer, smallest durable fix, log it.
- **`llm-council`** (step 10): conflict resolver that ends in options for the user; Claude subagents
  plus read-only Codex/Gemini members through `orchestrator.mjs ask`.
- **Integrity seal**: signed hashes of the gate config, hooks, agent files and playbooks, checked before
  and after every dispatch and by the SubagentStop gate; `seal` requires a TTY.
- **Test-tamper and feature-list guards**: deleted tests, added skips and net-removed assertions are
  rejected before self-verification runs.
- **Independent verifier**, **mergePolicy**, **integrationCheck** (with rollback), **maxBudgetUsd**,
  **STOP kill switch**, **events.jsonl run record**, and `lint`.
- **Eval harness** (step 11): offline routing evals, real dispatch evals with pass@k / pass^k and a
  with/without-playbook baseline.
- Templates: allowlist, features.json, init.sh, spec-first, settings deny rules.
- A behavioural test suite (`node --test "tests/*.test.mjs"`) driven by a fake provider, and CI.

- **Ownership guard**: files changed outside an agent's `ownership` (plus `sharedPaths`, and contracts) send the
  worker back before verification. Previously the roster's partition was not enforced at dispatch time.
- **Routing**: an untagged queue item matching more than one agent is now BLOCKED (it used to go to the first
  agent in roster order); hyphens/underscores and spaces match each other.

- **Security gate, single source of truth** (first made in a project's own copy of this skill, then upstreamed):
  `.claude/security-sensitive-paths.txt` is the only list of sensitive paths; the hook templates read it,
  block when it is missing, and block when a required pattern no longer matches any tracked file (so a
  refactor that moves files can't leave them silently ungated). `assets/security-sensitive-paths.template.txt`
  is the starting point. The orchestrator now reads the same file (falling back to the roster globs), and
  `lint` flags placeholder or invalid lines.
- Model guidance for agents that choose dependency versions (start at sonnet, two architecture rules).

### Fixed
- In shared-workspace mode (no worktree) the orchestrator's own `events.jsonl` / `integrity.json` / `STOP` counted as
  an out-of-ownership change, and could be swept into the worker's commit. They are now excluded from both.
- Found by the first GitHub Actions run (both jobs were red): **STOP / timeouts did not kill the worker on
  Linux/macOS** (only the shell wrapper died; the CLI kept running) — workers are now spawned as their own
  process group and the group is killed. **The seal key was looked up by the raw working-directory string**, so
  a project sealed from a Windows 8.3 short path (`C:\Users\RUNNER~1\…`) and checked from the long path found no
  key; the lookup now uses the canonical path. `.gitattributes` keeps scripts and templates LF.
- The merge-boundary security check missed a new file inside a new directory: `git status --porcelain`
  reports it as `?? src/`, which never matched `src/auth/…`. It now uses `--untracked-files=all`.
- The orchestrator never committed a worker's edits in its worktree, so `git merge` carried nothing and
  the work was discarded with the worktree. It now commits on pass.
- An integration-check failure with empty output was reported as success.
- Lint flagged a legitimate command containing `> /dev/null` as a template placeholder.
- A worktree that could not be created (e.g. Windows path-length limit) crashed with a stack trace and no queue
  update; it is now reported with the fix and cleaned up.
- The verifier ignored a verdict wrapped in markdown (`**VERDICT: PASS**`).

### Known open
- Headless workers still run with each CLI's permission-bypass flag (no deny rules, sandbox mode or
  network scoping). Tracked, deliberately not changed in this release.
- Gemini CLI has no verified read-only `adviceArgs`; Codex's was confirmed against `--help` but a live
  call on codex-cli 0.139.0 failed on a model-version error.

## 1.0.0
Initial public shape: roster proposal, contracts, handoff reports, AGENTS.md routing, provider-agnostic
orchestrator with self-verification and security gates, quota checks.
