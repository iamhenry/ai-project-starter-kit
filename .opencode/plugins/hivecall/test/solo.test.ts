import { afterEach, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanups, host } from "./host"

afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup() })

test("solo worker ticks only after a scoped reviewer verdict", async () => {
  const h = await host({ card: true })
  h.session.id = "ses_worker"
  writeFileSync(resolve(h.root, ".hivecall/run.md"), "mode: solo\nstatus: running\nworker: thread thr_worker, session ses_worker\nkickoff: owner, outcome approved today\n")
  writeFileSync(resolve(h.root, ".hivecall/checklist.html"), '<section id="criteria"><ul><li id="ISC-001" data-check="reviewer"><input type="checkbox" disabled> check</li></ul></section><section id="verification"><ul></ul></section>')
  const tick = { action: "tick", id: "ISC-001", observed: "verified", evidence: ".hivecall/proof.txt" }
  expect(await h.tool("hivecall_ledger", tick)).toContain("reviewer verdict required")
  await h.call("skill", { id: "subagent-delegation" })
  await h.helper({ id: "rev", agent: "reviewer", parent: "ses_worker", prompt: "PROMISE: kind=helper rows=ISC-001 result=.hivecall/proof.txt lane=-\nTALK-BACK: report BUG only.", verdicts: "ISC-001 APPROVE_CODE" })
  expect(await h.tool("hivecall_ledger", tick)).toContain("written")
  console.log("solo arms without orchestrator: yes; worker verdict required and accepted: yes")
})

test("solo custom rules refuse blocked and concurrent calls", async () => {
  const h = await host({ card: true })
  h.session.id = "ses_worker"
  writeFileSync(resolve(h.root, ".hivecall/run.md"), "mode: solo\nstatus: running\nworker: thread thr_worker, session ses_worker\nrules: rules.json\n")
  writeFileSync(resolve(h.root, "rules.json"), JSON.stringify({ block: [{ tool: "bash", pattern: "opencode\\.db", why: "database blocked" }], pace: [{ tool_prefix: "astro_", max_concurrent: 1, min_gap_s: 0, why: "one Astro call" }] }))
  expect(await h.call("shell", { command: "cat opencode.db" })).toContain("database blocked")
  h.before({ sessionID: "ses_worker", id: "first", tool: "astro_search", input: {} })
  expect(() => h.before({ sessionID: "ses_worker", id: "second", tool: "astro_search", input: {} })).toThrow("one Astro call")
  h.after({ sessionID: "ses_worker", id: "first", tool: "astro_search", status: "completed", result: { content: [] } })
  console.log("rules block with why: yes; max_concurrent 1: yes")
})

test("solo check types cannot be lowered and commands need an exit-zero receipt", async () => {
  const h = await host({ card: true })
  h.session.id = "ses_worker"
  const card = resolve(h.root, ".hivecall/run.md"), ledger = resolve(h.root, ".hivecall/checklist.html")
  writeFileSync(card, "mode: solo\nstatus: running\nworker: thread thr_worker, session ses_worker\n")
  const html = (attr: string) => `<section id="criteria"><ul><li id="ISC-001" ${attr}><input type="checkbox" disabled> check</li></ul></section><section id="verification"><ul></ul></section>`
  writeFileSync(ledger, html('data-check="reviewer+qa"'))
  await h.call("shell", { command: "true" })
  writeFileSync(ledger, html('data-check="reviewer"'))
  expect(await h.tool("hivecall_ledger", { action: "tick", id: "ISC-001", observed: "done", evidence: ".hivecall/proof.txt" })).toContain("downgrade")
  writeFileSync(ledger, html(""))
  expect(await h.tool("hivecall_ledger", { action: "tick", id: "ISC-001", observed: "done", evidence: ".hivecall/proof.txt" })).toContain("removal")
  writeFileSync(ledger, html('data-check="command"').replaceAll("ISC-001", "ISC-002"))
  const tick = { action: "tick", id: "ISC-002", evidence: ".hivecall/proof.txt" }
  expect(await h.tool("hivecall_ledger", { ...tick, observed: "exit 1" })).toContain("exit 0")
  expect(await h.tool("hivecall_ledger", { ...tick, observed: "exit 0" })).toContain("written")
  console.log("lowered or removed data-check refused: yes; command needs exit 0: yes")
})

test("missing data-check requires both roles", async () => {
  const h = await host({ card: true })
  h.session.id = "ses_worker"
  writeFileSync(resolve(h.root, ".hivecall/run.md"), "mode: solo\nstatus: running\nworker: thread thr_worker, session ses_worker\n")
  writeFileSync(resolve(h.root, ".hivecall/checklist.html"), '<section id="criteria"><ul><li id="ISC-001"><input type="checkbox" disabled> check</li></ul></section><section id="verification"><ul></ul></section>')
  const result = await h.tool("hivecall_ledger", { action: "tick", id: "ISC-001", observed: "done", evidence: ".hivecall/proof.txt" })
  expect(result).toContain("reviewer verdict required")
  expect(result).toContain("qa verdict")
  await h.call("skill", { id: "subagent-delegation" })
  const prompt = "PROMISE: kind=helper rows=ISC-001 result=.hivecall/proof.txt lane=-\nTALK-BACK: report BUG only."
  await h.helper({ id: "rev", agent: "reviewer", parent: "ses_worker", prompt, verdicts: "ISC-001 APPROVE_CODE" })
  await h.helper({ id: "qa", agent: "qa", parent: "ses_worker", prompt, verdicts: "ISC-001 PASS" })
  expect(await h.tool("hivecall_ledger", { action: "tick", id: "ISC-001", observed: "done", evidence: ".hivecall/proof.txt" })).toContain("written")
  console.log("missing data-check requires reviewer and qa: yes")
})

test("QA file evidence works in a real git repo only in solo mode", async () => {
  const h = await host({ card: true })
  execFileSync("git", ["init", "-q", h.root])
  h.session.id = "ses_worker"
  const card = resolve(h.root, ".hivecall/run.md")
  writeFileSync(card, "mode: solo\nstatus: running\nworker: thread thr_worker, session ses_worker\n")
  writeFileSync(resolve(h.root, ".hivecall/checklist.html"), '<section id="criteria"><ul><li id="ISC-001" data-check="qa"><input type="checkbox" disabled> absolute</li><li id="ISC-002" data-check="qa"><input type="checkbox" disabled> bare</li></ul></section><section id="verification"><ul></ul></section>')
  writeFileSync(resolve(h.root, "proof.txt"), "proof")
  await h.call("skill", { id: "subagent-delegation" })
  for (const [id, file] of [["ISC-001", resolve(h.root, ".hivecall/proof.txt")], ["ISC-002", "proof.txt"]]) {
    const prompt = `PROMISE: kind=helper rows=${id} result=out lane=-\nTALK-BACK: report BUG only.\nQA evidence: ${file}`
    await h.helper({ id, agent: "qa", parent: "ses_worker", prompt, verdicts: `${id} PASS` })
    expect(await h.tool("hivecall_ledger", { action: "tick", id, observed: "done", evidence: file })).toContain("written")
  }
  writeFileSync(card, "status: running\n")
  const event = { sessionID: "ses_worker", id: "orchestrator-qa", tool: "subagent", input: { agent: "qa", description: "qa", prompt: "PROMISE: kind=helper rows=ISC-003 result=out lane=-\nTALK-BACK: report BUG only.\nQA evidence: proof.txt" } }
  expect(() => h.before(event)).toThrow(/commit/i)
})

test("a verdict from the wrong configured model does not count", async () => {
  const h = await host({ card: true })
  h.session.id = "ses_worker"
  writeFileSync(resolve(h.root, ".hivecall/run.md"), "mode: solo\nstatus: running\nworker: thread thr_worker, session ses_worker\nmodels: reviewer -> example/right\nmodel reason: independent review\n")
  writeFileSync(resolve(h.root, ".hivecall/checklist.html"), '<section id="criteria"><ul><li id="ISC-001" data-check="reviewer"><input type="checkbox" disabled> check</li></ul></section><section id="verification"><ul></ul></section>')
  await h.call("skill", { id: "subagent-delegation" })
  const spawn = { sessionID: "ses_worker", id: "wrong", tool: "subagent", input: { agent: "reviewer", model: "example/wrong", description: "review", prompt: "PROMISE: kind=helper rows=ISC-001 result=.hivecall/proof.txt lane=-\nTALK-BACK: report BUG only." } }
  try { h.before(spawn) } catch {}
  h.before(spawn)
  await h.send("session.created", { sessionID: "ses_reviewer", parentID: "ses_worker", agent: "reviewer" })
  expect(await h.verdict("ses_reviewer", "ISC-001 APPROVE_CODE")).toContain("must use example/right")
  expect(await h.tool("hivecall_ledger", { action: "tick", id: "ISC-001", observed: "done", evidence: ".hivecall/proof.txt" })).toContain("reviewer verdict required")
  console.log("model mismatch not counted: yes")
})

test("orchestrator mode still refuses a tick without approval", async () => {
  const h = await host({ card: true })
  writeFileSync(resolve(h.root, ".hivecall/checklist.html"), '<section id="criteria"><ul><li id="ISC-001"><input type="checkbox" disabled> check</li></ul></section><section id="verification"><ul></ul></section>')
  expect(await h.tool("hivecall_ledger", { action: "tick", id: "ISC-001", observed: "done", evidence: ".hivecall/proof.txt", commit: "abcdef1", verifier: "test" })).toContain("no verified approval")
  console.log("orchestrator gate unchanged: yes")
})

test("solo mode enforces the same 3-round RE-PLAN ladder and hard stop", async () => {
  const h = await host({ card: true })
  h.session.id = "ses_worker"
  writeFileSync(resolve(h.root, ".hivecall/run.md"), "mode: solo\nstatus: running\nworker: thread thr_worker, session ses_worker\n")
  await h.call("skill", { id: "subagent-delegation" })
  const prompt = "PROMISE: kind=helper rows=ISC-001 result=.hivecall/proof.txt lane=-\nTALK-BACK: report BUG only."
  // Round 1 fails -> Round 2 requires RE-PLAN
  await h.helper({ id: "first", agent: "reviewer", parent: "ses_worker", prompt, verdicts: "ISC-001 REVISE_CODE" })
  expect(() => h.before({ sessionID: "ses_worker", id: "second-blind", tool: "subagent", input: { agent: "reviewer", description: "review", prompt } })).toThrow("RE-PLAN")
  const rp2 = `${prompt}\nRE-PLAN item=ISC-001\nTried: first fix\nEvidence: .hivecall/proof.txt\nNext: new angle validate input schema`
  await h.helper({ id: "second", agent: "reviewer", parent: "ses_worker", prompt: rp2, verdicts: "ISC-001 REVISE_CODE" })
  // Round 2 fails -> Round 3 requires a NEW RE-PLAN
  const event = { sessionID: "ses_worker", id: "third", tool: "subagent", input: { agent: "reviewer", description: "review", prompt } }
  expect(() => h.before(event)).toThrow("RE-PLAN")
  const rp3 = `${prompt}\nRE-PLAN item=ISC-001\nTried: schema check failed\nEvidence: .hivecall/proof.txt\nNext: split parser from writer and test separately`
  await h.helper({ id: "third-ok", agent: "reviewer", parent: "ses_worker", prompt: rp3, verdicts: "ISC-001 REVISE_CODE" })
  // Round 3 fails -> Round 4 hard-stops with round-cap (no bypass)
  expect(() => h.before({ sessionID: "ses_worker", id: "fourth", tool: "subagent", input: { agent: "reviewer", description: "review", prompt: rp3 } })).toThrow("Three failed rounds")
  console.log("third reviewer requires replan: yes")
})
