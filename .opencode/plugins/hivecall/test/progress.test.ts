import { afterEach, describe, expect, test } from "bun:test"
import { execSync } from "node:child_process"
import { appendFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanups, host } from "./host"

// Hill climb and Reflect, then adapt (HOW-TO-WORK.md rules 7 and 10), and the judge stays apart (rule 2).
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup() })

type Host = Awaited<ReturnType<typeof host>>
const brief = (rows: string, extra = "") => `PROMISE: kind=helper rows=${rows} result=.hivecall/proof.txt lane=-\nTALK-BACK: report BUG only.\n${extra}`
let n = 0
async function review(h: Host, verdict: string, slice: string, extra = "") {
  const id = `rev${++n}`
  expect(await h.helper({ id, agent: "reviewer", prompt: `slice=${slice}\n${brief("ISC-001", extra)}`, verdicts: `ISC-001 ${verdict}` })).toContain("Recorded")
}
const build = (h: Host, extra = "") => h.call("subagent", { agent: "build", description: "slice=next", prompt: brief("ISC-001", extra) })
const replan = (next: string) => `RE-PLAN item=ISC-001\nTried: three fixes to the outline walker\nEvidence: .hivecall/proof.txt\nNext: ${next}`

describe("hill climb", () => {
  test("a normal build, review and qa round never pauses", async () => {
    const h = await host({ card: true })
    await h.call("skill", { id: "subagent-delegation" })
    expect(await build(h)).toBeNull()
    await review(h, "APPROVE_CODE", "a")
    expect(await h.call("subagent", { agent: "qa", description: "qa", prompt: brief("ISC-001", "WHY: no repo here") })).toBeNull()
  })

  test("3-round per-item ladder: Round 2 & 3 hold for new RE-PLAN, Round 4 hard-stops, owner unlocks, watchdog alerts do not unlock", async () => {
    const h = await host({ card: true })
    await h.call("skill", { id: "subagent-delegation" })
    // Kickoff prompt before any item is capped never unlocks anything
    h.prompt("@hivecall kickoff goal")

    // Round 1 fails -> Round 2 requires receipt-backed RE-PLAN (held, no 3-pause bypass)
    await review(h, "REVISE_CODE", "v1")
    for (let i = 0; i < 4; i++) expect(await build(h)).toContain("RE-PLAN item=ISC-001")
    expect(await build(h, replan("polish the check again"))).toContain("must start with new angle, split or park")
    expect(await build(h, replan("new angle: build the outline from the DOM instead"))).toBeNull()
    expect(h.events().some((row) => row.type === "replan" && row.item === "ISC-001")).toBe(true)

    // Once Round 2 RE-PLAN is accepted, Round 2 reviewer flows cleanly without re-asking
    await review(h, "REVISE_CODE", "v2")

    // Round 2 failed -> Round 3 rejects repeated/similar RE-PLAN and requires a genuinely new angle
    expect(await build(h)).toContain("RE-PLAN item=ISC-001")
    expect(await build(h, replan("new angle: build the outline from the DOM instead"))).toContain("repeats the previous RE-PLAN")
    expect(await build(h, replan("split the walker from the DOM renderer and verify separately"))).toBeNull()
    await review(h, "REVISE_CODE", "v3")

    // Round 3 failed -> Round 4 hard-stops ALL roles on ISC-001 (build, reviewer, qa), while ISC-002 stays open
    for (const agent of ["build", "reviewer", "qa"]) {
      expect(await h.call("subagent", { agent, description: "slice=v4", prompt: brief("ISC-001", replan("new angle: try fourth way")) })).toContain("Three failed rounds")
    }
    expect(await h.call("subagent", { agent: "build", description: "slice=other", prompt: brief("ISC-002") })).toBeNull()

    // Watchdog `FREE:` alert must NOT count as an owner unlock!
    h.prompt("FREE: 1 free item(s) have no helper (ISC-001); 0 helper(s) live.")
    expect(await build(h, replan("new angle: try after free alert"))).toContain("Three failed rounds")

    // Genuine owner reply unlocks +1 bounded round on ISC-001!
    h.prompt("[bb message from thread:thr_owner]\nTry ISC-001 once more using the native API.")
    expect(await build(h, replan("new angle: use native browser API per owner direction"))).toBeNull()
  })

  async function stopped() {
    const h = await host({ card: true })
    await h.call("skill", { id: "subagent-delegation" })
    await h.call("shell", { command: `bb thread spawn --prompt 'agent: build\n${brief("ISC-001")}'` }, "Thread spawned: thr_helper\n")
    expect(h.events().some((row) => row.type === "helper-created" && row.sessionID === "thr_helper")).toBe(true)
    await review(h, "REVISE_CODE", "v1")
    expect(await build(h, replan("new angle: build the outline from the DOM instead"))).toBeNull()
    await review(h, "REVISE_CODE", "v2")
    expect(await build(h, replan("split the walker from the DOM renderer and verify separately"))).toBeNull()
    await review(h, "REVISE_CODE", "v3")
    expect(await build(h, replan("new angle: try a fourth way"))).toContain("Three failed rounds")
    return h
  }

  for (const [kind, text] of [
    ["free text from a BB helper", "[bb message from thread:thr_helper]\nI finished ISC-001, tests are green"],
    ["an emoji talk-back from a BB helper", "[bb message from thread:thr_helper]\n✅ ISC-001 is ready for another round"],
    ["a plain STOP message", "STOP: ISC-001 would delete real data"],
  ]) test(`${kind} keeps a stopped item stopped`, async () => {
    const h = await stopped()
    h.prompt(text)
    expect(h.events().some((row) => row.type === "owner-unlock")).toBe(false)
    expect(await build(h, replan("new angle: use the native browser API"))).toContain("Three failed rounds")
  })

  test("superseded/unfinished or usage-limited helpers do not bump round counts", async () => {
    const h = await host({ card: true })
    await h.call("skill", { id: "subagent-delegation" })
    // Simulate a reviewer launched on old model that never finished (superseded by model switch)
    await h.call("subagent", { agent: "reviewer", description: "slice=a", prompt: brief("ISC-001") })
    // Launching a replacement reviewer while the prior one did not finish stays Round 1!
    expect(await h.call("subagent", { agent: "reviewer", description: "slice=a", prompt: brief("ISC-001") })).toBeNull()
  })

  test("a new run starts with no failed attempts from the last one", async () => {
    const h = await host({ card: true })
    await h.call("skill", { id: "subagent-delegation" })
    await review(h, "REVISE_CODE", "v1")
    expect(await build(h)).toContain("RE-PLAN item=ISC-001")
    writeFileSync(resolve(h.root, ".hivecall/run.md"), "status: done\n")
    await h.call("skill", { id: "hivecall" })
    writeFileSync(resolve(h.root, ".hivecall/run.md"), "status: running\ngoal: g2\nledger: .hivecall/checklist.html\n")
    expect(await build(h)).toBeNull()
  })
})

describe("the judge stays apart", () => {
  const repo = async () => {
    const h = await host({ card: true })
    const git = (cmd: string) => execSync(`git -c user.email=t@t -c user.name=t ${cmd}`, { cwd: h.root, encoding: "utf8" }).trim()
    git("init -q")
    writeFileSync(resolve(h.root, ".gitignore"), ".hivecall/\n")
    writeFileSync(resolve(h.root, "check.ts"), "exit(1)\n")
    git("add -A"); git("commit -qm base")
    await h.call("skill", { id: "subagent-delegation" })
    return { h, git }
  }

  test("qa names an existing commit, and a passed item with no change is not re-checked", async () => {
    const { h, git } = await repo()
    const sha = git("rev-parse --short HEAD")
    expect(await h.call("subagent", { agent: "qa", description: "qa", prompt: brief("ISC-001") })).toContain("names no commit")
    expect(await h.call("subagent", { agent: "qa", description: "qa", prompt: brief("ISC-001", `candidate ${sha}`) })).toBeNull()
    writeFileSync(resolve(h.root, ".hivecall/checklist.html"),
      `<li id="ISC-001"><input type="checkbox" checked> a</li>\n<li>ISC-001: PASS; commit ${sha}; evidence .hivecall/proof.txt</li>`)
    expect(await h.call("subagent", { agent: "qa", description: "qa", prompt: brief("ISC-001", `candidate ${sha}`) })).toContain("already passed")
    expect(await h.call("subagent", { agent: "qa", description: "qa", prompt: brief("ISC-001", `candidate ${sha}\nWHY: the merge changed the reader`) }) ?? "").not.toContain("Work off deltas")
  })

  test("a tick whose commit edits its own check needs a CANARY line", async () => {
    const { h, git } = await repo()
    writeFileSync(resolve(h.root, "check.ts"), "exit(0)\n")
    git("commit -qam bend")
    const sha = git("rev-parse --short HEAD")
    await review(h, "APPROVE_CODE", "a")
    const ledger = (extra: string) => `<li id="ISC-001"><input type="checkbox" checked> a — check: bun check.ts</li>\n<li>ISC-001: PASS; commit ${sha}; evidence .hivecall/proof.txt${extra}</li>`
    expect(await h.call("write", { path: ".hivecall/checklist.html", content: ledger("") })).toContain("CANARY")
    expect(await h.call("write", { path: ".hivecall/checklist.html", content: ledger("; CANARY: saved broken page still exits 1") })).toBeNull()
    // An older canary does not cover a later commit that bends the check again.
    writeFileSync(resolve(h.root, "check.ts"), "exit(0) // again\n")
    git("commit -qam bend2")
    const next = git("rev-parse --short HEAD")
    const old = `<li>ISC-001: PASS; commit ${sha}; evidence .hivecall/proof.txt; CANARY: broken page exits 1</li>`
    expect(await h.call("write", { path: ".hivecall/checklist.html", content: `${ledger("")}\n${old}\n<li>ISC-001: PASS; commit ${next}; evidence .hivecall/proof.txt</li>` })).toContain("CANARY")
  })

  const qa = async (h: Host, sha: string, verdict: string) => {
    const id = `qa${++n}`
    expect(await h.helper({ id, agent: "qa", prompt: brief("ISC-001", `candidate ${sha}\nWHY: re-test after the ledger changed`), verdicts: `ISC-001 ${verdict}` })).toContain("Recorded")
  }
  const testOnly = async () => {
    const { h, git } = await repo()
    const base = git("rev-parse --short HEAD")
    execSync("mkdir -p tests", { cwd: h.root })
    writeFileSync(resolve(h.root, "tests/a.test.ts"), "test()\n")
    git("add -A"); git("commit -qm tests")
    return { h, base, sha: git("rev-parse --short HEAD") }
  }
  const tick = (sha: string, parentRow: string) => `<li id="ISC-001"><input type="checkbox" checked> a</li>\n<li>ISC-001: PASS; commit ${sha}; evidence .hivecall/proof.txt</li>\n${parentRow}`

  test("a tests-only commit on a proven parent ticks on qa PASS alone, not on a repro or a failed parent", async () => {
    const failRow = (base: string) => `<li id="ISC-002"><input type="checkbox"> b</li>\n| ISC-002 | FAIL | commit ${base} |`
    const prove = (h: Host, base: string) => appendFileSync(resolve(h.root, ".hivecall/run.md"), `base: ${base}\n`)
    let { h, base, sha } = await testOnly()
    await qa(h, sha, "PASS")
    // A parent named only by a FAIL row is not proven.
    expect(await h.call("write", { path: ".hivecall/checklist.html", content: tick(sha, failRow(base)) })).toContain("ISC-001")
    prove(h, base)
    expect(await h.call("write", { path: ".hivecall/checklist.html", content: tick(sha, failRow(base)) })).toBeNull()
    ;({ h, base, sha } = await testOnly())
    prove(h, base)
    await qa(h, sha, "REPRODUCED")
    expect(await h.call("write", { path: ".hivecall/checklist.html", content: tick(sha, failRow(base)) })).toContain("ISC-001")
    // A PASS on another commit does not cover this one, and a later FAIL cancels a PASS.
    ;({ h, base, sha } = await testOnly())
    prove(h, base)
    await qa(h, base, "PASS")
    expect(await h.call("write", { path: ".hivecall/checklist.html", content: tick(sha, failRow(base)) })).toContain("ISC-001")
    ;({ h, base, sha } = await testOnly())
    prove(h, base)
    await qa(h, sha, "PASS")
    await qa(h, sha, "FAIL")
    expect(await h.call("write", { path: ".hivecall/checklist.html", content: tick(sha, failRow(base)) })).toContain("ISC-001")
  })

  test("a .txt change still needs a code review", async () => {
    const { h, git } = await repo()
    const base = git("rev-parse --short HEAD")
    appendFileSync(resolve(h.root, ".hivecall/run.md"), `base: ${base}\n`)
    writeFileSync(resolve(h.root, "requirements.txt"), "left-pad==2\n")
    git("add -A"); git("commit -qm deps")
    const sha = git("rev-parse --short HEAD")
    await qa(h, sha, "PASS")
    expect(await h.call("write", { path: ".hivecall/checklist.html", content: tick(sha, "") })).toContain("ISC-001")
  })

  test("a qa FAIL verdict counts toward the hill-climb pause", async () => {
    const { h, git } = await repo()
    const sha = git("rev-parse --short HEAD")
    await qa(h, sha, "FAIL")
    expect(await build(h)).toContain("RE-PLAN item=ISC-001")
  })
})
