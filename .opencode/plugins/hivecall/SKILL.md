---
name: hivecall
version: 1.4.9
description: Autonomous ledger run until each item is done or parked. Start only when the user explicitly invokes hivecall, /hivecall or @hivecall, or when the active solo run card records an approved kickoff. Never infer authorization from words like swarm, parallel or many tasks.
---

# Hivecall

Work through a ledger of many tasks autonomously: thin end-to-end slices, parallel lanes, evidence-based ticks, and a plan that adapts. Run by the `orchestrator` agent, or in solo mode by the session named in `worker:`. Other subagents never run this skill.

The bundled OpenCode plugin enforces `skill-gate`, `brief-check`, `no-resume`, `reanchor`, `tick-gate`, `no-early-done`, `third-fix`, `replan`, `round-cap`, `no-redo`, `qa-commit`, `qa-dirty`, `right-agent`, `review-receipt`, `plan-scope`, `review-item`, `watchdog-on`, and `review-after-qa`. `right-agent` blocks review or qa briefs spawned as another agent. `replan`, `round-cap`, `no-redo`, `qa-commit`, and `qa-dirty` carry HOW-TO-WORK.md's Hill climb and Reflect, then adapt rules: `replan` holds Round 2 and Round 3 until a receipt-backed `RE-PLAN` with a new angle is given, `round-cap` hard-stops Round 4 (park and send a 🚦 escalation; an owner reply unlocks one bounded round), `no-redo` and `qa-commit` pause one move and clear with `WHY:`, and `qa-dirty` only warns. These rule ids and their messages live in `rules.json`; hooks arm when this skill loads or a run card is active, and stay inert otherwise. `brief-check` matches the existing eval's talk-back phrase check. `no-resume` needs an explicit helper `sessionID` and a success event observed by this plugin; `no-early-done` gates closing the run card (any `## Final report` heading or setting `status: closed`; a fresh card has none), not a final chat reply, while a counted item is open or ticked without approval and receipt; only `status: parked` is exempt. Keep a stable `slice=<id>` marker in reviewer and fix briefs so `third-fix` can count revisions for the same slice. `tick-gate` never edits the ledger: after every call it judges the ledger as it stands, and a tick without approval and receipt is logged once as `tick-unearned`, told to you, and does not count until earned. It accepts approval only for the exact ids the reviewer was asked about (its `PROMISE:` rows, else the `slice=` id) and needs a receipt row per ticked id. Gates read the brief the helper really gets: inline `--prompt`, heredocs, and `--prompt-file`/`--message-file` contents. Reviewer approvals come from the helper's own final result (the subagent result, or its completion message when started with `background: true`; a BB `completed` notice; or a plain `bb thread output <id>` read), and count only when that helper is verified as the reviewer agent (native `subagent` agent=reviewer, or a BB thread pinned with `stampAgent`); brief text alone never makes a helper a reviewer. For other roles the plugin only warns when a helper's real agent differs from the role its brief names. It logs one allowed/blocked line per spawn and tick to `.hivecall/events.jsonl`, and copies that file, the run card and the ledger to `~/.hivecall/runs/<repo>/<started>-<thread>/` every 10 minutes while the run is live and once on close, so the weekly retro still has them after the worktree is archived. The Python watchdog and PROMISE parser remain usable through a replaceable BB adapter.

## Start conditions

Start only when all are true:

- The user explicitly invoked hivecall in this conversation, or the active solo run card has a `kickoff:` line naming who approved the outcome and when.
- A goal or task description is supplied: free-form text, a spec file, or an ISA.html ledger. Raw bug reports use discovery.
- On a clear-task route, the owner approved the goal contract and answered both kickoff questions; on discovery, the owner's answers authorize the run and judges approve/revise a plan when one is needed. A solo run card with that `kickoff:` line satisfies this start condition without owner kickoff questions. This replaces the orchestrator's IMPLEMENTATION GATE for this run only. (See Kickoff.)

If the goal is missing, ask for it and stop.

## Kickoff

Read [HOW-TO-WORK.md](HOW-TO-WORK.md) first: the owner's constants for every run. Read [watchdog/lessons.md](watchdog/lessons.md) before the first delegation, not only when resuming. After any context compaction or compression, and on a watchdog `REANCHOR` message, re-read HOW-TO-WORK.md and the run card (Owner rules, Proven recipes, Answers) and reload the `subagent-delegation` skill before the next delegation. Then follow [references/kickoff.md](references/kickoff.md):

1. Apply the four judgment gates per item: **Clarity** (kickoff falsifiability), **Understanding** (discovery as needed), **Readiness** (judge a real plan if needed), and **Verification** (tick-gate and independent proof). Mixed lists may use clear and discovery routes together; size each gate to the evidence, not a fixed sequence. Planless discovery still needs a fresh qa `REPRODUCED` (or `PASS` on the item's check) for a reproduction/cause or a fresh reviewer `SELECTED` on a cited non-bug finding (judge-proposal even for one option); cited research alone never ticks.
2. On a clear-task route, show both and ask "Open a PR at the end? (yes / no)"; wait for contract approval. On discovery, that answer authorizes the run; judges approve or revise a plan when needed. In solo mode, the run card's `kickoff:` line satisfies kickoff without these owner questions.
3. Use the supplied ISA.html as the ledger, or create `.hivecall/checklist.html` from the template, with the approved contract or the Discovery items on it.
4. Write the run card `.hivecall/run.md` with `status: running`, including the Plan map: one line per open item with what it needs and the files it touches. Name its slowest chain of needs. Size every task to fit in 15 minutes. A task is one outcome, one set of files, one proof check; a slice can hold several tasks.
5. Set up the watchdog (always on; never ask) per [README.md](README.md#watchdog): name it `🐝 <orchestrator thread title>`, capture the automation id, write `watchdog: on, automation <id>` in the run card, pass `AUTOMATION_ID`, then start it live.

When resuming in a fresh thread, read HOW-TO-WORK.md, the run card and ledger first, then [watchdog/lessons.md](watchdog/lessons.md). Verify a handoff against git and the ledger before trusting it.

## Ledger rules

- The ledger is the only progress record. The run card holds lifecycle status only (running, waiting-owner, waiting-usage, closed). Create no other status file.
- Only the orchestrator ticks items, and only on independent proof with a receipt for that item on the exact candidate. For build items, select the checker by what changed: prose-only edits (wording, rules, guidance) use a fresh reviewer only; runnable changes (code, a script, a command or example someone will run, or a done case that asks for a live test) use fresh QA, plus a reviewer when code or behavior changes. Fix rounds use only the checker or checkers that match the new change; when unsure, use both. A reviewer tick needs `APPROVE_CODE`; a QA tick needs `PASS`. For discovery items, use the fresh scoped verdict and receipt in [discovery.md](references/discovery.md). For a comparison claim, the expected side must come from the owner's spec or original source, not the same transformation that produces the candidate; two paths sharing a mistake are not independent proof. A builder's own claim, passing tests, a compile, a mock, or a summary is not proof. A builder marking its own work verified is self-verification, not proof.
- Never edit an item's text, check or threshold. Update the progress count with each tick.
- On either discovery route, append implementation items in the same ledger edit that ticks the last discovery item; append later additions or replacements only after orchestrator vetting; never edit existing items. Follow the approval and superseding record in [kickoff.md](references/kickoff.md). Each runnable build item still needs a falsifiable check and real-entry-point E2E smoke before build.
- Keep the plan (critical path, lanes) in chat; only the Plan map lines go in the run card. Do not write the plan to the ledger.
- The Plan map is living: when evidence changes what an item needs or touches (a hidden dependency, a split, a new item), update its line in the same turn and re-name the slowest chain.

## Loop

Repeat until every item is done or parked:

1. **Pick** the steepest step: the cheapest move that can raise the score (HOW-TO-WORK.md), and among free items (needs met, no file overlap with work in flight) the one that unblocks the most others, smallest first. Fix a passed item that broke before new work. Slice 1-5 related items a user could run end to end. Run lanes in parallel only when they touch different files and state. Count pending launches as assigned, leave capacity for reviewer/QA, and respect machine limits (HOW-TO-WORK.md); if capacity is full, wait for a result rather than duplicating work.
2. **Delegate** each task to its own helper; a slice only groups tasks for its end-to-end proof. Load the `subagent-delegation` skill before the first delegation and follow it for every brief. Every helper is fresh and runs as the agent its role needs, started by one of the two routes in Starting helpers; never resume or queue work to a finished helper. To continue its work, start a fresh helper with a Delta (done, remaining, continue in). Every brief carries its TALK-BACK block through `bb thread tell` to your thread, so workers' BUG / BLOCKED / QUESTION lines appear in the timeline; quote them to the owner word for word. `build` or `general` implements. Apply the checker rule in Ledger rules. For code or behavior changes, require fresh reviewer approval before commit. Commit the candidate after any required reviewer approval; when QA is selected, QA tests that commit and its `PASS` names the commit id. The builder runs the run card's pre-review checklist and attaches any applicable command output first. When a reviewer finding repeats (the same kind of problem in a second review), add one line for it to the pre-review checklist before the next build brief. After a `REVISE_CODE` fix, send a delta review (the fix diff plus the earlier findings only); use the checker rule for any other fix round. After a second `REVISE_CODE` on the same slice, split it or change the angle; never send a third fix. Every brief says: do not spawn further subagents unless allowed. Every brief also carries a `PROMISE:` line and a result filename (see README.md, Watchdog).
   **Verdicts are recorded, never read from prose.** A native `reviewer` or `qa` records its verdict per item with the `hivecall_verdict` tool (the plugin adds this instruction to its brief); a BB reviewer or qa thread must end its result with one exact line per item, `VERDICT ISC-2 APPROVE_CODE`, and its brief must say so. Reviewer verdicts: `APPROVE_CODE`, `REVISE_CODE`, `APPROVE_PLAN`, `SELECTED`, `REVISE_PLAN`, `ASK_USER`; qa verdicts: `PASS`, `FAIL`, `BLOCKED`, `REPRODUCED`, `NOT_REPRODUCED`. Only items in the brief's PROMISE rows can get a verdict. A helper that finishes with none approved nothing; you are told at once, so ask it or a fresh one to record it.
   Before sending a brief, check its final text: the TALK-BACK block is present, and `watchdog/watch.py`'s `parse_promise` returns `valid: true` for its `PROMISE:` line. Use only the five kinds in README.md (`screen`, `timed`, `build`, `code`, `helper`); a reviewer or researcher is a `helper`, not `review` or `verdict`. Fix a missing or invalid line before launching the agent.
3. **Answer watchdog alerts.** For each alert with an id, write one line under the run card's Answers within 10 minutes: `ANSWER <id>: <action> — <thread id, ledger line, or park line>`. The action must be something the watchdog can see; "noted" is not an action. On a stale-helper alert, decide: restart it fresh with a Delta, let it run (say why), or ask it to land its smallest provable part now. Don't split a running helper; split only when planning.
4. **Tick** items proven by independent evidence on the committed candidate. Write every ledger change with the `hivecall_ledger` tool (`tick`, `fail`, `park`, `add`) and every run-card status or section line with `hivecall_card`, never a hand-written script: the tool refuses a tick that would not count and says why, and records you as its author. Hand edits still work but are only judged afterwards, and a change made while helpers also have calls running is blamed on "unknown". Never push without the kickoff's explicit PR authority. For a worktree lane, merge it first (below). Stop the helper's BB thread once its result is in.
5. **Guard old passes.** After each merge, rerun the run's regression journeys. If a passed item breaks, revert that merge first and fix on the side (HOW-TO-WORK.md).
6. **Log lessons.** After any surprise, failure, or false alarm, add one line to the run card's Lessons section.
7. **Re-check** (below).

## Starting helpers

Pick the agent by role: `build` (or `general`) implements, `reviewer` runs `code-quality-gate` and judges, `qa` runs `verification-gate` and repro. A line such as `agent: reviewer` inside the brief does not choose the agent; only the route below does.

Use exactly one route per task. A native helper's launch response is not a failed spawn; wait for its result, never start a duplicate BB thread. For a correction to the same task, confirm the helper is still active and yours, then send one tell: steer if its current work is wrong, queue otherwise. That known unfinished helper keeps its existing brief; no repeated TALK-BACK/PROMISE headers are needed. A new assignment needs a fresh helper and full brief. Unknown or another parent's targets get no exemption; finished helpers cannot be resumed, even with a full brief. A queued correction is not proof it was applied: use the helper's result to judge that.

BB mirrors of native helpers are matched through read-only metadata in the default local BB data directory, and only to a unique own helper already observed by the plugin. If that binding cannot be verified, the normal full-brief checks remain; do not assume an unknown thread is active or yours.

- **Route A, the subagent tool (default).** Call the native `subagent` tool with `agent` set to the role (`agent=reviewer`, `agent=qa`, `agent=build`). BB shows these helpers as child threads of yours.
- **Route B, a BB thread (worktree lanes, or when a helper needs its own BB thread).** `bb thread spawn` has no agent flag, so pin the agent through the OpenCode BB plugin and always pass the provider and model:

  ```bash
  printf '%s' '{"projectId":"<project-id>","agent":"reviewer","queued":false}' | bb plugin rpc call --input-file /dev/stdin opencode stampAgent
  bb thread spawn --parent-self --project <project-id> --provider opencode --model <model> --visibility visible --title "<Name> (reviewer): <slice>" --prompt-file <brief.md> --json
  printf '%s' '{"threadId":"<new-thread-id>","agent":"reviewer","queued":false}' | bb plugin rpc call --input-file /dev/stdin opencode stampAgent
  ```

  The project stamp, sent immediately before the spawn, arms the agent for the new thread's first turn; the thread stamp, sent right after the spawn returns its id, pins it for later turns. The project stamp is sticky: it stays until replaced, so re-stamp the project with the next helper's role immediately before every Route B spawn, even when the role is unchanged, and start Route B helpers one at a time. The plugin counts a pin only when it is sent exactly as above, as its own command (nothing chained before or after it), prints `{"ok": true}`, and names the role the brief's `agent: <role>` line names; so keep that line in every Route B brief and pass `--project`. A project stamp counts only for the spawn that comes right after it. Without `--provider opencode --model <model>`, BB may use another provider or a model with no credits.

- **Route C, Antigravity (only when the run card's `models:` line names `acp-agy-<role>/...`).** Spawn a BB thread with `--provider acp-agy-<role> --model <model> --permission-mode full --visibility visible`. No agent pin, so its `VERDICT` lines do not count; use it for evidence. Direct `agy`/`gemini` in bash is denied by the kit's `opencode.jsonc`.

## Worktree lanes (optional)

Use when parallel lanes would otherwise share a checkout. One lane = one visible BB child thread with its own worktree, branched from the orchestrator's branch: Route B (Starting helpers) plus `--new-environment worktree`.

- Group work so no two live lanes touch the same files. Lanes share the run's machine limits (HOW-TO-WORK.md defaults or run card overrides); when a lane needs a test device, it takes a free one within that limit.
- Lanes never edit the ledger. They write evidence and result rows to the orchestrator's `VERIFY_DIR`; only the orchestrator ticks.
- Limit live lanes to what disk allows (a worktree with dependencies and builds can need several GB).
- **Merge after the selected check(s) pass:** when QA is selected, first commit the lane's candidate (QA's PASS line names that commit); after all selected checks pass, in the orchestrator's checkout run `git merge --no-ff <lane-branch>`, rebuild and rerun the ledger's regression smoke checks on the merged build; tick; remove the worktree (`git worktree remove`) and stop the lane thread. A merge conflict or smoke failure reopens the item; never tick from the lane's build alone.

## Re-check after every result

Ask three things: did this unblock or break another item, did the critical path move, can a new lane start?

- No to all: continue silently.
- Yes to any: update the plan in chat, send one line ("re-planned: X because Y"), and continue.

Re-plan on new evidence, not on activity.

## Park, don't loop

- For every find-out item, a negative result (NOT_REPRODUCED, BLOCKED, no cause or source found) never earns a tick or proves absence, and cannot alone justify replacement. Give one fresh helper what was tried and retry with one changed angle (entry point, setup, data or steps). If still negative, park and ask one 🚦 question listing what was tried and what is needed; continue other work.

- A FAIL, a BLOCKED, and a restarted helper each count as an attempt. Up to three attempts, each meaningfully different from the last, for example a new hypothesis or method, then a stronger model or research. Use judgment on what counts as different; never rerun the same idea. Debug in tight, time-boxed log loops (HOW-TO-WORK.md, Defaults). If the cause is unclear, the correction brief names `bugging-out` and carries the failed evidence; the builder picks the next playbook, not a repeat.
- Attempt 2 must use a new angle and check the run card's Proven recipes first. A BLOCKED report names the cheapest other probe it tried.
- After the third failure, park the item with its exact unlock condition and move to other work. When a QA pass finds a working setup (a fixture, a way to open a screen), add it to Proven recipes and link it in later briefs.
- Owner-only items (physical device, human access) are parked from the start. In an unattended run, a question for the owner is written in the run card and its item parked; the run continues.
- Parked items do not stop the run. For an HTML ledger, keep the item unchecked, add `data-status="parked"` to its input, and append a BLOCKED result with reason and unlock; see the exact example in [kickoff.md](references/kickoff.md). Save the ledger in a completed tool call before a separate close/final-report call; the close gate reads the ledger before that call executes.

## Stop and ask only for

The hard blockers in HOW-TO-WORK.md, sent as one `🚦` line: missing authority or access, a contradictory ledger, a destructive or remote action, disk full after allowed cleanup, or model credits out with no backup. Everything else is decided from the specs and recorded. Never push without the kickoff's explicit PR authority. Never fabricate evidence. While waiting on the user, write the report so far under `## Progress report` (not `## Final report`, which the `no-early-done` gate blocks while items are open) into the run card and set it to `waiting-owner`; after a usage limit, `waiting-usage`. Set it back to `running` when work resumes.

## End

When every counted item is ticked or parked: compare the surviving goal contract and its E2E smoke with the receipts, not just the tick count. A parked item leaves the goal unproven: start the final report with `Goal met: no - parked: <every parked id>` and name each unlock (the plugin holds the close until that line names every parked id); `status: closed` means the run stopped, not that the goal succeeded. If PR authority was yes, confirm cited verification evidence files exist, then finish with `create-pr` (push the branch and open a PR; never merge); otherwise use local commits only. Then write `## Final report` into the run card, set it to `status: closed`, and send the final report (confirmed with evidence, parked with unlock, owner-only items, uncertain). The watchdog pauses after closure and deletes its automation on the check after a successful pause; it retries a failed pause. Ledger completion before the card is closed only pauses the watchdog and sends `WATCH DONE`. On `WATCH DONE`, complete only an already-authorized `create-pr` closeout; otherwise report and stop. On `🚦 WATCH STALLED`, report and stop without new work.

## Solo mode

A run whose outcome is already approved may use `mode: solo` and a `worker: thread ..., session ...` line instead of an orchestrator. The named worker uses the ledger and card tools; independent helpers record the verdicts required by each item's `data-check`. Missing `data-check` requires both reviewer and qa. A command check needs an exit 0 receipt and an existing output file. Do not lower or remove a check. An optional `rules:` JSON file supplies tool blocks and pacing. If `models:` is set, include `model reason:` and use the named model for that role.

The plugin does not prevent direct shell edits to the checklist. It refuses a tick or close when a previously seen check was lowered or removed. After two recorded REVISE_CODE or FAIL verdicts on an item, the next reviewer brief needs a valid RE-PLAN or the item must be parked.

## Workflow skills

`subagent-delegation` (briefs), `create-ticket` (raw intake), `reproduce-bug` via `qa`, `gather-context` (local code and official-doc research), `bugging-out` (unclear cause), `judge-proposal` and `judge-plan` via fresh `reviewer`, `.agents/commands/workflow/01-plan/02-create-issue.md`, `code-quality-gate` with `reviewer` whenever a reviewer is selected, `verification-gate` with `qa` when the checker rule selects it, `create-pr` (only with kickoff authority), and `git-commits` (local commits without PR authority). Platform skills as the project needs them, e.g. `xcodebuildmcp-cli` and `argent` for iOS, `agent-browser` for web.

## Status footer

End every reply to the user with a one-to-two-line summary and the one-row status table from [references/kickoff.md](references/kickoff.md) section 5 (Done · In progress · Not started · Stuck · Owner-only). The user may be away for hours; the footer must show the current state at a glance.

## Good

- The app is runnable after every tick.
- Done means a run proved it.
- Plan changes come from evidence.
- The run scales: under 5 items, keep the plan in your head; past that, the ledger is the plan.

## Anti-patterns

- Foundation or shared abstraction before two real journeys need it.
- Ticking from a builder's self-report or green tests.
- Repeating a failed approach.
- Parallel tasks that share files or depend on each other.
- Delegating a task that spans several slices, or one that won't fit in 15 minutes.
- Resuming a finished helper instead of starting a fresh visible one with a Delta.
- Naming a helper's role only in its brief text; the route picks the agent, not the brief.
- Logging an alert as "expected" without an action the watchdog can see.
- Re-planning on every tool call.
- Asking for approval between slices once the run is approved.
- Fanning out a skill's own subagents inside every lane. Size expensive skills first.
