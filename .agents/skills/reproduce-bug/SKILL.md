---
name: reproduce-bug
description: Lightweight SOP for reproducing bugs and proving whether a reported issue can be triggered. Use when Claude needs to reproduce a bug, validate a bug report, capture a repro video or screenshot, and return a clear REPRODUCED/NOT_REPRODUCED/BLOCKED result. Use agent-browser directly for browser-based reproduction.
---

<!--
Repro principles:
- The repro flow IS the user journey: go through the real reported entry point. A passing unit test or mocked path never confirms a live user-flow bug by itself.
- Keep the repro rerunnable as the faithful before/after smoke; after a fix, the same entry point should flip expected/actual without rework.
- Capture the receipt — what the user actually sees going wrong (or right), preserved as a screenshot, recording, or output file.
- Report honestly: REPRODUCED, NOT_REPRODUCED, or BLOCKED. Observations and hypotheses stay separate; never dress a hypothesis up as a finding.
-->

# Reproduce Bug

Use this skill when the goal is to reproduce a reported bug quickly and with low friction.

Keep the scope narrow:

- Prove whether the reported bug can be reproduced.
- Capture the lightest evidence that makes the result clear.
- Return a clear result with repro steps and artifact paths.

Do not use this skill for broad QA, new bug discovery, or root-cause analysis.

## Preflight

Before starting any browser-based reproduction:

- Load `agent-browser` and use only the commands needed for the reported path. Do not load the broad `dogfood` workflow for a focused reproduction.
- If browser reproduction is needed but `agent-browser` is not ready, do not loop on failing browser steps. Return `BLOCKED` with the missing setup or prerequisite.

## Inputs

Collect only the context needed to attempt reproduction:

- bug summary
- expected behavior
- actual behavior
- conditions under which it occurs (environment, data, timing, account), if known
- starting URL, screen, command, or environment
- known repro steps, if any
- account, auth, test data, or feature flag prerequisites
- caller-supplied `ISSUE_DIR` for pipeline calls, or an authorized evidence directory for standalone calls; standalone reproduction does not require pipeline intake or a plan

If the bug report is vague, reduce it to one testable repro target before proceeding.

Treat the original report and its attached media as the authority on the symptom (what was seen and when), not as proof of the cause. This skill does not own root cause: cause statements in the report are hypotheses for the owner, never findings to accept. Reuse the report's existing details and media; do not re-interview the reporter for what the report already contains.

## Modes

Choose exactly one primary mode:

1. `browser-interactive`
   - Use when the bug requires clicks, typing, navigation, async state changes, or a multi-step user journey.
2. `browser-static`
   - Use when the bug is visible on load and a screenshot is enough to prove it.
3. `non-browser`
   - Use when the bug is reproduced more directly through a command, API call, file output, log, or data check.
   - iOS and Android user journeys count here: load the `argent` skill and replay the reported entry point as a flow on a simulator, emulator, or connected device, through the Argent recorder with `project_root` set to the evidence directory defined below, so the reproduction run is also the saved flow at `.argent/e2e/<safe-name>.yaml` there (safe name: letters, numbers, `_`, `-`). `verification-gate` replays that exact file on the candidate.
   - The flow must assert the initial screen state and the expected behavior (not just that the actions ran) — the reproduction contract in the `argent` skill. Establish that the installed app matches the exact candidate before replay; missing/stale app means build/install first (iOS: `xcodebuildmcp-cli`; Android: the plan-named build/install command), or `BLOCKED` if provenance cannot be established.
   - The flow result plus `--json` report is the observable proof; mechanical proof (build, logs) stays with `xcodebuildmcp-cli` on iOS and the plan-named build command on Android.

Prefer the smallest repro path that still proves the bug clearly.
## Workflow

0. Check existing evidence first.
   - Before running anything, look at logs, recordings, and reports that already exist. If they show the failing state at the reported entry point, that can be the reproduction: cite it, mark it as reused, and skip a new run.
   - Existing evidence counts only if it matches the reported entry point and conditions. Otherwise treat it as a lead for the trigger, not as proof.
   - Before writing steps from scratch, look for the repo's saved tests and test scripts (for example `.argent/e2e/`, `docs/testing.md`, `.maestro/`, e2e scripts in `package.json`) and reuse one that covers this flow, checking it still matches the candidate; if the repo has none, carry on as normal.

1. Define the repro target.
   - State the exact behavior you are trying to trigger.
   - State the falsifier: the observation that distinguishes the reported bug
     from expected behavior.
   - Keep it to one bug at a time.

2. Map the shortest repro flow.
   - Start from the first meaningful action.
   - End at the exact failing state or at proof that the bug did not occur.
   - Avoid extra setup steps unless they are required to trigger the issue.
   - Find the trigger, not the wait. If the report says it takes hours, many runs, or lots of data, ask what condition actually causes it (a restart, reload, input, state change) and reproduce that condition directly. Time and volume are usually only ways of reaching it. Use logs or existing evidence to name the trigger as an observation; if you cannot show the shortcut reaches the same failing state, say it is a proxy and report `BLOCKED` or `NOT_REPRODUCED` with that coverage rather than waiting it out.
   - Keep the flow rerunnable as the cheapest faithful before/after check: after a fix, the same entry point should flip the expected/actual contrast without rework.
   - Record that exact command or flow as the reusable smoke check for verification; do not make verification rediscover or broaden it.

3. Run the smallest faithful reproduction.

   - When a caller delegates reproduction, use exact `subagent_type: qa`; the
     caller owns dispatch and the `qa` agent configuration owns its model. This
     skill does not choose a cheaper model or silently substitute another
     agent.
   - Reproduce through the reported entry point: the screen, command, or flow the reporter actually used. A unit test, a different code path, or a mocked dependency can support a finding but never confirms a real user-flow bug by itself.
   - Require user-visible proof for a user-visible report. Add mechanical proof only when the visible state is ambiguous or the mechanical observation is part of the report.
   - When the requester explicitly asks for a screenshot (or other specific artifact), capture it or return `BLOCKED` naming the missing prerequisite; do not substitute a different artifact silently.
   - Estimate the cost of the run before starting it. If it would take more than a few minutes or needs special setup, first look for a direct trigger (see step 2). If none exists, tell the user the cost and what you would need instead of grinding through it.
   - Clearly mark controlled evidence (staging data, seeded fixtures, scripted runs); it supports diagnosis but never proves live user behavior on its own.
   - If the product flow itself performs model-backed work, preserve the model
     selected by the task, target, or user rather than optimizing it here.
     Record the visible provider/model, reasoning level when available, and
     number of submitted product turns; use `unknown` for details the product
     does not expose.
   - Record observations separately from hypotheses. "The save button produced no network call" is an observation; "the handler is not wired" is a hypothesis. Report only what was observed; leave cause claims to the fix stage.
   - Instrument only enough to locate the first observed divergence. Prefer
     existing evidence and logs, then existing debug flags or tool-level
     inspectors. This skill must not edit application code to add logging. If
     source instrumentation is the smallest useful next probe, return that
     need to the diagnosis or implementation owner.
   - For async flows that appear stuck, use a short observation window, then
     inspect authoritative run state, logs, network activity, or persisted
     records instead of extending blind waits. Report a UI/backend mismatch as
     the observed boundary; do not collapse it into success or failure without
     user-observable proof.
   - Use `agent-browser` directly for browser setup, navigation, and evidence capture. Use `snapshot -i --delta` for repeated checks; take a `--full` snapshot for the final proof state.
   - Capture `📸` when a single static proof state is enough.
   - Capture `🎥` only when timing or the action sequence is part of the symptom; an interaction used to reach a static broken state does not by itself require video.

   - For `non-browser`, run the shortest direct repro path available.
   - Prefer concrete proof: failing output, wrong response, missing file, broken state, or other observable result.

4. Spend evidence only while it changes the decision.

   - For a deterministic report, default to one faithful attempt and, only if
     its result is ambiguous, one smallest discriminating probe. If the result
     still cannot be distinguished, return `BLOCKED` with the exact evidence
     limitation instead of inventing more probes.
   - After every attempt or probe, evaluate the result before capturing
     anything else. Once evidence supports a result, return the structured
     report immediately, before optional evidence, alternate captures, or
     cleanup.
   - Principle: optimize for the first trustworthy result. Exceed the default
     budget only when repetition is itself the named probe, such as an
     intermittent or timing-dependent report, with a stopping condition set
     before repeating.
   - Heuristic: continue only when a specific question remains and the next
     probe adds a new signal that could change the result at proportionate cost
     and risk.
   - Before another probe, be able to state the unresolved question, the new
     signal, and how that signal changes the decision. If any part is missing,
     stop with the result the current evidence supports.
   - Do not repeat an unchanged blocked or failed setup. Repetition is useful
     when repetition is itself the probe, such as a race, timing failure, or
     intermittent report; state the observation window and stopping condition.
   - Example: one failing dark-mode toggle can prove a deterministic bug. A
     reported race can justify repeated runs across its relevant timing window.
     Repeating the same unavailable login adds no information.

5. Decide the result and exit.

   - `REPRODUCED`: the reported bug was triggered and proven.
   - `NOT_REPRODUCED`: the reported bug did not occur within the stated
     conditions and evidence budget; report that coverage without claiming the
     bug cannot occur.
   - `BLOCKED`: required auth, data, environment, or tooling is missing, or the
     available evidence cannot distinguish the reported failure from expected
     behavior within the declared budget.
   - Recognize a hard blocker by this test, not by a fixed list: the next probe
     cannot produce a new signal until something you lack is supplied (access,
     data, a build, a device, authority to change shared state, or the user's
     intent), and retrying would not change that. Stop at the first one. Report
     what is missing, who can supply it, and the smallest unlock; do not work
     around it, and do not spend more probes first.
   - Exit when the evidence supports a result, no discriminating probe remains,
     a prerequisite is blocked, or further work is disproportionate to the
     unresolved question.

6. Report the result.

## Evidence Rules

- Match the evidence to the bug.
- Require cheap user-observable proof for a user-visible report. Add mechanical proof only to resolve ambiguity or when it is part of the reported failure.
- Use screenshots for static visible issues.
- Use a single full-sequence video only when timing or the action sequence is part of the symptom.
- Never capture secrets, tokens, private user data, or unnecessary personal information.
- Use `{ISSUE_DIR}/reproduction/` for pipeline evidence, preserving the supplied task directory including its date; for standalone calls, use the authorized evidence directory directly. Keep media in `screenshots/` and `videos/` subfolders.
- For iOS and Android flow reproduction, retain `.argent/e2e/<safe-name>.yaml` in that same directory as durable evidence and return its exact path for replay.
- Always include artifact paths when evidence exists.

## Output

Use this exact structure:

```md
## Reproduction Result

- Mode: `browser-interactive|browser-static|non-browser`
- Bug: [short bug summary]
- Repro target: [exact behavior tested]
- Falsifier: [observation that distinguishes the bug from expected behavior]
- Result: `REPRODUCED|NOT_REPRODUCED|BLOCKED`
- Reusable smoke: [exact command or flow to rerun after a fix, or "Unavailable — [reason]"; if it shortcuts a long-running report, name the trigger it creates]
- Checks run: [concise list of probes and any observation window]
- Model-backed product operations: [provider/model, reasoning level, and submitted turn count when applicable; `n/a` when none; `unknown` for unexposed details]

### Repro Steps

- [short numbered or ordered steps]

### Evidence

- [artifact path or "No artifacts"]

### Notes

- Observed boundary: [where expected and actual behavior first diverged, or "Unknown"]
- Why another probe was or was not warranted: [unresolved question and new signal, or "Result already decisive"]
- [key proof point or blocker; observations only, kept separate from any cause hypothesis]

### Next Action

- [fix bug / refine bug report / unblock environment / one diagnostic question to owner if cause is unclear]
```

## Examples

- `browser-interactive`: Open settings -> toggle notifications -> save -> page resets and loses the new state.
- `browser-static`: Open pricing page -> CTA text is clipped on mobile.
- `non-browser`: Run import command -> command exits successfully but no output file is created.
- `non-browser` (iOS flow): Launch app -> open settings -> toggle notifications -> save -> toggle reverts instead of persisting.
