import { spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, isAbsolute, relative, resolve } from "node:path"
import { iscId, iscIds, parsePromise } from "./promise"

export { iscId, parsePromise, parsePromiseRows, promiseDefaults } from "./promise"

export function sliceKey(text: string): string | null {
  const explicit = text.match(/\bslice\s*=\s*([\w.-]+)/i)
  if (explicit) return /^ISC-\d+(?:\.\d+)*$/i.test(explicit[1]) ? iscId(explicit[1]) : explicit[1].toLowerCase()
  const ids = iscIds(text).sort()
  return ids.length ? ids.join(",") : null
}

/** Items a review brief asks about: PROMISE rows, else an explicit ISC slice, else every ISC id it names. */
export function reviewScope(text: string): string[] {
  const rows = parsePromise(text)?.rows
  if (rows?.size) return [...rows]
  const slice = sliceKey(text)
  return slice?.startsWith("ISC-") ? slice.split(",") : []
}

/** Role a brief names for its helper: an `agent:`/`role:` line, `You are <Name> (<role>)`, or the one gate it says to run; "" if none. */
export function briefRole(text: string): string {
  const role = "(build|general|reviewer|qa|research)"
  const explicit = text.match(new RegExp(`^\\s*(?:agent|role)\\s*[:=]\\s*${role}\\b`, "im")) ??
    text.match(new RegExp(`\\bYou are \\w+ \\(${role}\\b`, "i"))
  if (explicit) return explicit[1].toLowerCase()
  const gates = new Set([...text.matchAll(/\b(?:run|use|load|follow)\s+(?:the\s+)?(?:skill\s+)?`?(code-quality-gate|verification-gate)\b/gi)]
    .map((match) => match[1].toLowerCase()))
  return gates.size === 1 ? (gates.has("code-quality-gate") ? "reviewer" : "qa") : ""
}

/** True when a brief names a role and the helper actually runs as a different agent. */
export function agentMismatch(role: string, agent: string): boolean {
  return Boolean(role && agent && !agent.toLowerCase().includes(role))
}

export type Helper = { parentSessionID: string; agent: string; role: string; slice: string; rows: string; promise?: string; commits?: string; files?: string }

export type Memory = {
  blocks: Map<string, number>
  skills: Set<string>
  finished: Set<string>
  approvals: Set<string>
  /** Ticks already on the ledger when the run was first judged; they need no approval. */
  grandfathered: Set<string>
  revisions: Map<string, number>
  helpers: Map<string, Helper>
  /** Failed verdicts (REVISE_CODE, FAIL, BLOCKED, NOT_REPRODUCED) per item: attempts that did not raise the score. */
  failures: Map<string, number>
  /** Failed verdicts since the last earned tick, run-wide (hill climb). */
  sinceTick: number
  /** Accepted RE-PLANs per item (`run` for the run-wide one): its failure count, Next text, and round number. */
  replans: Map<string, { at: number; next: string; round: number }>
  /** Completed same-role helpers per open item (`${item}:${role}`), excluding unfinished/usage-limited helpers. */
  attempts: Map<string, number>
  /** Helper sessions ended by usage/quota limits (excluded from round counts). */
  usageLimited: Set<string>
  /** Per-item owner unlock grants (+1 bounded round per explicit owner reply after Round 3). */
  ownerUnlocks: Map<string, number>
}

export function memory(): Memory {
  return { blocks: new Map(), skills: new Set(), finished: new Set(), approvals: new Set(), grandfathered: new Set(), revisions: new Map(),
    helpers: new Map(), failures: new Map(), sinceTick: 0, replans: new Map(), attempts: new Map(), usageLimited: new Set(), ownerUnlocks: new Map() }
}

/** Items a helper works on: its PROMISE rows and the rows its brief names. */
function helperItems(helper: Pick<Helper, "rows" | "promise">): string[] {
  return [...new Set([...(helper.promise ?? "").split(","), ...helper.rows.split(",")].filter(Boolean))]
}



/** Neutral event rows (the `events.jsonl` format any harness adapter can emit). */
export type HiveEvent = { type: string } & Record<string, string | number | undefined>

/** Identity of a helper from its delegation input; `agent` is the harness agent or an inferred role. */
export function helperIdentity(input: Record<string, unknown>): Omit<Helper, "parentSessionID"> {
  const text = `${String(input.description ?? "")}\n${String(input.prompt ?? "")}`
  const promise = parsePromise(text)
  const rows = promise?.valid ? [...promise.rows].join(",") : ""
  // Commit ids the brief names: a qa PASS is about those candidates only.
  const commits = [...new Set(text.match(/\b[0-9a-f]{7,40}\b/gi) ?? [])].slice(0, 12).join(",")
  return { agent: String(input.agent ?? "").toLowerCase(), role: briefRole(text), slice: sliceKey(text) ?? "", rows: reviewScope(text).join(","),
    ...(rows ? { promise: rows } : {}), ...(commits ? { commits } : {}) }
}

/**
 * Fills what a native brief is missing instead of blocking it: the TALK-BACK block (OpenCode channel to `parentSessionID`)
 * and a PROMISE line that claims no rows. A present but invalid PROMISE is left for brief-check: it is a typo, not a gap.
 */
export function fillBrief(prompt: string, parentSessionID: string): { prompt: string; filled: string[] } {
  const filled: string[] = []
  let text = prompt
  if (!parsePromise(text)) { text = `${text.replace(/\s*$/, "")}\n\nPROMISE: kind=helper rows=- result=- lane=-`; filled.push("PROMISE") }
  if (!/talk[- ]?back/i.test(text)) {
    text += `\n\nTALK-BACK: Reach the parent mid-run without stopping: opencode api post /api/session/${parentSessionID}/prompt --data '{"text":"<msg>","delivery":"queue"}'.
Send only BUG / BLOCKED / QUESTION, once per issue, then keep doing independent work.
Only for emergencies, send STOP: <reason> as steer ("delivery":"steer").
If the command fails, put the issue in your final result. The parent may steer you; follow it.
Your final result still lists everything.`
    filled.push("TALK-BACK")
  }
  return { prompt: text, filled }
}

function normalizedRole(agent: string, role = ""): string {
  const raw = `${agent} ${role}`.toLowerCase()
  if (raw.includes("review")) return "reviewer"
  if (/\bqa\b/.test(raw)) return "qa"
  if (/\b(?:build|code)\b/.test(raw)) return "build"
  if (/\bgeneral\b/.test(raw)) return "general"
  return agent.toLowerCase() || role.toLowerCase()
}

/** Applies one neutral event to memory; used both live and when restoring `events.jsonl`. */
export function apply(state: Memory, event: HiveEvent): void {
  const sessionID = String(event.sessionID ?? "")
  if (!sessionID) return
  if (event.type === "blocked" && event.rule) {
    const ref = `${sessionID}:${event.rule}`
    state.blocks.set(ref, Math.max(state.blocks.get(ref) ?? 0, Number(event.count) || 0))
  }
  if (event.type === "skill-loaded" && event.id === "subagent-delegation") state.skills.add(sessionID)
  if (event.type === "helper-created" && event.parentSessionID)
    state.helpers.set(sessionID, { parentSessionID: String(event.parentSessionID), agent: String(event.agent ?? ""),
      role: String(event.role ?? ""), slice: String(event.slice ?? ""), rows: String(event.rows ?? ""), ...(event.promise ? { promise: String(event.promise) } : {}),
      ...(event.commits ? { commits: String(event.commits) } : {}), ...(event.files ? { files: String(event.files) } : {}) })
  // The agent a helper really runs as (a harness pin), which outranks the role its brief names.
  if (event.type === "helper-agent" && event.agent) {
    const known = state.helpers.get(sessionID)
    const parentSessionID = known?.parentSessionID ?? String(event.parentSessionID ?? "")
    if (parentSessionID) state.helpers.set(sessionID, { role: "", slice: "", rows: "", ...known, parentSessionID, agent: String(event.agent).toLowerCase() })
  }
  if (event.type === "helper-usage-limit") state.usageLimited.add(sessionID)
  if (event.type === "helper-finished") {
    const firstFinish = !state.finished.has(sessionID)
    state.finished.add(sessionID)
    // Only cleanly finished (non-usage-limited) helpers count toward same-role rounds; superseded/cancelled helpers do not.
    if (firstFinish && !state.usageLimited.has(sessionID)) {
      const h = state.helpers.get(sessionID)
      if (h) {
        const role = normalizedRole(h.agent, h.role)
        if (role) {
          for (const item of helperItems(h)) {
            const k = `${item}:${role}`
            state.attempts.set(k, (state.attempts.get(k) ?? 0) + 1)
          }
        }
      }
    }
  }
  if (event.type === "allowed" && event.action === "tick") {
    state.sinceTick = 0
    for (const id of iscIds(String(event.id ?? ""))) {
      state.failures.delete(id)
      state.replans.delete(id)
      state.ownerUnlocks.delete(id)
      for (const k of [...state.attempts.keys()]) if (k.startsWith(`${id}:`)) state.attempts.delete(k)
    }
  }
  if (event.type === "owner-unlock" && event.items) {
    for (const id of String(event.items).split(",").filter(Boolean).map(iscId))
      state.ownerUnlocks.set(id, (state.ownerUnlocks.get(id) ?? 0) + 1)
  }
  if (event.type === "replan" && event.item) {
    const item = String(event.item)
    if (item === "run") state.sinceTick = 0
    const round = Number(event.round) || (item === "run" ? 0 : 1 + (state.failures.get(item) ?? 0))
    state.replans.set(item, { at: item === "run" ? 0 : state.failures.get(item) ?? 0, next: String(event.next ?? ""), round })
  }
  if (event.type === "review-result") {
    const helper = String(event.helper ?? "")
    for (const id of String(event.reset ?? "").split(",").filter(Boolean).map(iscId)) {
      state.approvals.delete(id); state.approvals.delete(`discovery:${id}`)
      for (const pass of [...state.approvals]) if (pass.startsWith(`pass:${id}@`)) state.approvals.delete(pass)
    }
    for (const id of String(event.approved ?? "").split(",").filter(Boolean)) state.approvals.add(iscId(id))
    const failed = String(event.failed ?? "").split(",").filter(Boolean)
    for (const id of failed) state.failures.set(iscId(id), (state.failures.get(iscId(id)) ?? 0) + 1)
    // A later failure on an item supersedes everything that counted it before: reviewer and discovery approvals and qa PASSes.
    for (const id of failed.map(iscId)) {
      state.approvals.delete(id)
      state.approvals.delete(`discovery:${id}`)
      for (const pass of [...state.approvals]) if (pass.startsWith(`pass:${id}@`)) state.approvals.delete(pass)
    }
    if (failed.length) state.sinceTick++
    for (const id of String(event.discovery ?? "").split(",").filter(Boolean)) state.approvals.add(`discovery:${iscId(id)}`)
    for (const id of String(event.passed ?? "").split(",").filter(Boolean))
      for (const sha of String(event.commits ?? "").split(",").filter(Boolean)) state.approvals.add(`pass:${iscId(id)}@${sha.toLowerCase()}`)
    if (Number(event.revised) && event.slice) {
      const ref = `${sessionID}:${event.slice}`
      state.revisions.set(ref, (state.revisions.get(ref) ?? 0) + 1)
    }
  }
}

export function blockDecision(state: Memory, sessionID: string, rule: string, cap = 3): { block: boolean; count: number; warn: boolean } {
  const key = `${sessionID}:${rule}`
  const count = state.blocks.get(key) ?? 0
  if (count >= cap) return { block: false, count, warn: count === cap }
  state.blocks.set(key, count + 1)
  return { block: true, count: count + 1, warn: false }
}

export function activeRun(root: string): boolean {
  const card = readFile(resolve(root, ".hivecall/run.md"))
  return /(?:^|\n)\s*(?:[-*]\s*)?\*?status\*?\s*:\s*`?(running|waiting-owner|waiting-usage)\b/i.test(card)
}

function readFile(path: string): string {
  try { return readFileSync(path, "utf8") } catch { return "" }
}

function card(root: string) {
  const text = readFile(resolve(root, ".hivecall/run.md"))
  const status = text.match(/^\s*(?:[-*]\s*)?\*?status\*?\s*:\s*`?([a-z-]+)/im)?.[1]?.toLowerCase() ?? ""
  const goal = text.match(/^\s*goal\s*:\s*(.*?)\s*$/im)?.[1] ?? "(not recorded)"
  const ledger = text.match(/^\s*ledger\s*:\s*(.*?)\s*$/im)?.[1]
  const rules = section(text, "owner rules")
  return { text, status, goal, ledger, rules }
}

function section(text: string, title: string): string[] {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => new RegExp(`^##\\s+${title}\\s*$`, "i").test(line))
  if (start < 0) return []
  const end = lines.findIndex((line, index) => index > start && /^##\s+/.test(line))
  return lines.slice(start + 1, end < 0 ? undefined : end).map((line) => line.trim()).filter(Boolean)
}

function ledgerPath(root: string, runCard: ReturnType<typeof card>): string {
  const value = runCard.ledger?.replace(/[`"']/g, "").trim()
  if (value) return isAbsolute(value) ? value : resolve(root, value)
  for (const candidate of [".hivecall/checklist.html", "_ai/docs/ISA.html"]) {
    if (existsSync(resolve(root, candidate))) return resolve(root, candidate)
  }
  return resolve(root, ".hivecall/checklist.html")
}

function shellTargets(command: string): string[] {
  const targets: string[] = []
  for (const pattern of [
    /(?<![\d&<>])>>?\s*["']?([^\s;|&'")]+)/g,
    /\btee\s+(?:-a\s+)?["']?([^\s;|&'"]+)/g,
    /Path\(\s*["']([^"']+)["']\s*\)\.write_(?:text|bytes)/g,
    /open\(\s*["']([^"']+)["']\s*,\s*["'][wa]/g,
  ]) for (const match of command.matchAll(pattern)) targets.push(match[1])
  for (const segment of command.split(/[;\n|]|&&/)) {
    const match = segment.match(/\b(?:sed|perl)\s+-i\S*\s+(.*)/)
    if (match) targets.push(...match[1].split(/\s+/).slice(1).map((token) => token.replace(/["']/g, "")))
  }
  return targets
}

function writesPath(command: string, expected: string, root: string): boolean {
  const full = isAbsolute(expected) ? expected : resolve(root, expected)
  if (shellTargets(command).some((target) => (isAbsolute(target) ? target : resolve(root, target)) === full)) return true
  const quoted = [...command.matchAll(/["']([^"'\n]+)["']/g)].some((match) => {
    const path = match[1]
    return (isAbsolute(path) ? path : resolve(root, path)) === full
  })
  return quoted && /\.write(?:_text)?\s*\(|open\(\s*\w+\s*,\s*["'][wa]/i.test(command)
}

function openItems(ledger: string): string[] {
  const items: string[] = []
  for (const match of ledger.matchAll(/<li\b[^>]*id=["'](ISC-\d+(?:\.\d+)?)["'][^>]*>([\s\S]*?)<\/li>/gi)) {
    if (!/\bchecked\b/i.test(match[2]) && !/parked|owner.only/i.test(match[2])) items.push(match[1].toUpperCase())
  }
  for (const line of ledger.split(/\r?\n/)) {
    const id = line.match(/\bISC-\d+(?:\.\d+)?\b/i)?.[0]
    if (!id) continue
    if (/^\s*[-*]\s+\[ \]/.test(line) && !/parked|owner.only/i.test(line)) items.push(id)
    else if (/^\s*\|/.test(line) && /\b(?:FAIL|BLOCKED)\b/i.test(line) && !/parked|owner.only/i.test(line)) items.push(id)
  }
  return [...new Set(items)]
}

/** Unticked items marked parked, as normalized ids. */
function parkedItems(ledger: string): string[] {
  const items = [...ledger.matchAll(/<li\b[^>]*id=["'](ISC-\d+(?:\.\d+)?)["'][^>]*>([\s\S]*?)<\/li>/gi)]
    .filter((m) => !/\bchecked\b/i.test(m[2]) && /parked/i.test(m[2])).map((m) => m[1])
  for (const line of ledger.split(/\r?\n/)) { // the row's own id is its first one; later ids are references
    const id = line.match(/\bISC-\d+(?:\.\d+)?\b/i)?.[0]
    if (id && /^\s*[-*]\s+\[ \]/.test(line) && /parked/i.test(line)) items.push(id)
  }
  return [...new Set(items.map(iscId))]
}

/** The active run's ledger file. */
export function activeLedger(root: string): string {
  return ledgerPath(root, card(root))
}

/** Copies a closed run's record (events, run card, ledger) to `<home>/.hivecall/runs/<repo>/<run>/` so archiving the
 *  worktree keeps it for the retro. Returns the folder, or null when there is no run card. */
export function archiveRun(root: string, home: string): string | null {
  const runCard = resolve(root, ".hivecall/run.md")
  const text = readFile(runCard)
  if (!text) return null
  const owner = text.match(/^\s*orchestrator\s*:.*$/im)?.[0] ?? text
  const run = owner.match(/\b(thr_[a-z0-9]+)/i)?.[1] ?? owner.match(/\b(ses_[A-Za-z0-9]+)/)?.[1] ?? "run"
  const started = text.match(/^\s*started\s*:\s*(\d{4}-\d{2}-\d{2})/im)?.[1] ?? "undated"
  const dir = resolve(home, ".hivecall/runs", basename(root), `${started}-${run}`)
  mkdirSync(dir, { recursive: true })
  const ledger = activeLedger(root)
  for (const [from, name] of [[resolve(root, ".hivecall/events.jsonl"), "events.jsonl"], [runCard, "run.md"], [ledger, basename(ledger)]])
    if (existsSync(from)) copyFileSync(from, resolve(dir, name))
  writeFileSync(resolve(dir, "source.txt"), `${root}\n`)
  return dir
}

/** Every item the ledger shows as ticked: a checked box or a PASS row. */
export function tickedItems(text: string): string[] {
  return [...new Set([...checkedItems(text), ...passedItems(text)])]
}

/**
 * Ticked items that have not earned their tick: no exact-id reviewer approval from this run, or no receipt (commit id and
 * existing evidence file) in the ledger as it stands. Items already ticked when the run was first judged are exempt.
 * Judged on the file's end state, whatever tool wrote it; the ledger is never changed.
 */
export function unearned(ledger: string, approvals: Set<string>, grandfathered: Set<string>, root: string): string[] {
  if (/^\s*mode\s*:\s*solo\s*$/im.test(card(root).text)) {
    const seen = [...approvals].filter((key) => key.startsWith("solo-floor:")).map((key) => key.split(":")[1])
    const changed = seen.filter((id) => soloTickProblems(ledger, id, approvals, root).some((problem) => /missing item|data-check/.test(problem)))
    return [...new Set([...changed, ...tickedItems(ledger).filter((id) => soloTickProblems(ledger, id, approvals, root).length > 0)])]
  }
  const headings = [...ledger.matchAll(/<h[2-6]\b[^>]*>\s*([^<]*?)\s*<\/h[2-6]\s*>|^\s*#{1,6}\s+(.+?)\s*#*\s*$/gim)]
  const discovery = new Set<string>()
  for (let i = 0; i < headings.length; i++) {
    if ((headings[i][1] ?? headings[i][2]).trim().toLowerCase() === "discovery")
      for (const id of tickedItems(ledger.slice(headings[i].index! + headings[i][0].length, headings[i + 1]?.index ?? ledger.length))) discovery.add(id)
  }
  const canary = new Set(canaryMissing(ledger, root))
  return tickedItems(ledger).filter((id) => !grandfathered.has(id) && !((approvals.has(id) || (approvals.has(`discovery:${id}`) && discovery.has(id)) ||
    (qaPassed(approvals, id, receiptCommit(ledger, id)) && lowRisk(ledger, root, receiptCommit(ledger, id)))) && hasReceipt(ledger, id, root) && !canary.has(id)))
}

/** Why ticking `id` on `ledger` would not count; empty when it would. */
export function tickProblems(ledger: string, id: string, approvals: Set<string>, grandfathered: Set<string>, root: string): string[] {
  if (/^\s*mode\s*:\s*solo\s*$/im.test(card(root).text)) return soloTickProblems(ledger, id, approvals, root)
  if (!unearned(ledger, approvals, grandfathered, root).includes(id)) return []
  const problems: string[] = []
  if (!hasReceipt(ledger, id, root)) problems.push("no receipt: the commit must exist in this checkout and the evidence file must exist")
  if (canaryMissing(ledger, root).includes(id)) problems.push("its commit edits a file its own check names, so the receipt needs a CANARY: line")
  if (!problems.length) problems.push(`no verified approval for ${id} from this run (reviewer APPROVE_CODE; APPROVE_PLAN, SELECTED or qa REPRODUCED/PASS for Discovery items; or a qa PASS naming a low-risk commit)`)
  return problems
}

export function soloTypes(ledger: string): Map<string, { type: string; explicit: boolean }> {
  const types = new Map<string, { type: string; explicit: boolean }>()
  for (const match of ledger.matchAll(/<li\b([^>]*\bid=["'](ISC-\d+(?:\.\d+)*)["'][^>]*)>/gi)) {
    const value = /\bdata-check\s*=\s*["']([^"']*)["']/i.exec(match[1])
    types.set(iscId(match[2]), { type: value ? value[1].toLowerCase() : "reviewer+qa", explicit: Boolean(value) })
  }
  return types
}

export function soloTickProblems(ledger: string, id: string, approvals: Set<string>, root: string): string[] {
  const entry = soloTypes(ledger).get(id)
  if (!entry || !["command", "reviewer", "qa", "reviewer+qa"].includes(entry.type)) return ["missing item or invalid data-check"]
  const requirements = (type: string) => type === "command" ? new Set(["command"]) : new Set(type.split("+"))
  const current = requirements(entry.type)
  for (const key of approvals) if (key.startsWith(`solo-floor:${id}:`)) {
    const [, , old, explicit] = key.split(":")
    if ((explicit === "1" && !entry.explicit) || [...requirements(old)].some((role) => !current.has(role) && !(role === "command" && entry.type !== "command")))
      return ["data-check downgrade or removal refused"]
  }
  const row = receipts(ledger, id).filter((line) => /\bevidence\b/i.test(line)).at(-1) ?? ""
  const evidence = /\bevidence\s*[:=]?\s*(?:`([^`\n]+)`|([^\s`;,|'"<>]+))/i.exec(row)
  const file = (evidence?.[1] ?? evidence?.[2] ?? "").replace(/[)\]}.:]+$/, "")
  const problems: string[] = []
  if (!file || !existsSync(isAbsolute(file) ? file : resolve(root, file))) problems.push("existing evidence file required")
  if (current.has("command") && !/\bexit(?:\s+code)?\s*[:=]?\s*0\b/i.test(row)) problems.push("command receipt requires exit 0")
  if (current.has("reviewer") && !approvals.has(`solo:reviewer:${id}`)) problems.push("reviewer verdict required")
  if (current.has("qa")) {
    const commit = receiptCommit(ledger, id)
    const candidates = [...approvals].filter((key) => key.startsWith(`solo:qa:${id}@`)).map((key) => key.slice(`solo:qa:${id}@`.length))
    if (!candidates.some((v) => (commit && /^[0-9a-f]{7,40}$/i.test(v) && (v.startsWith(commit) || commit.startsWith(v))) || (file && resolve(root, v) === resolve(root, file))))
      problems.push("qa verdict naming the receipt commit or file required")
  }
  return problems
}

function checkedItems(text: string): string[] {
  const ids = [...text.matchAll(/<li\b[^>]*id=["'](ISC-\d+(?:\.\d+)*)["'][^>]*>([\s\S]*?)<\/li>/gi)]
    .filter((m) => /\bchecked\b/i.test(m[2])).map((m) => iscId(m[1]))
  // Every item a checked markdown row names, except ids inside a receipt path (`verification/isc-1.log`, `ISC-2.log`, `isc-3-proof.txt`).
  for (const row of text.matchAll(/^\s*[-*]\s+\[x\]\s+(.*)$/gim))
    ids.push(...[...row[1].matchAll(/(?<![/.-])\bISC-\d+(?:\.\d+)*\b(?![._-][a-z])/gi)].map((m) => iscId(m[0])))
  return ids
}

function passedItems(text: string): string[] {
  return [...text.matchAll(/^\s*\|?\s*(ISC-\d+(?:\.\d+)*)\s*\|?\s*PASS\b/gim)].map((m) => iscId(m[1]))
}

/**
 * A receipt for `id` is a commit id and an existing evidence file that follow an exact `id` mention, before the next
 * ISC id on the same line. Per item, not per line, so one line can carry several items' own receipts.
 * A backtick-quoted path must exist exactly; an unquoted one may end in prose punctuation such as `.` or `)`.
 */
function hasReceipt(text: string, id: string, root: string): boolean {
  // Only the latest receipt counts (the same one receiptCommit reads): a newer line naming a bad commit is not rescued by an older one.
  return receipts(text, id).filter((segment) => /\bcommit\s+[0-9a-f]{7,40}\b/i.test(segment)).slice(-1).some((segment) => {
    // The exact commit receiptCommit reads (the segment's first `commit <sha>`) must exist; another sha later in the line does not stand in.
    if (!commitExists(root, /\bcommit\s+([0-9a-f]{7,40})\b/i.exec(segment)![1])) return false
    return [...segment.matchAll(/\bevidence\s*[:=]?\s*(?:`([^`\n]+)`|([^\s`;,|'"<>]+))/gi)].some(([, quoted, bare]) =>
      (quoted ? [quoted] : [bare, bare.replace(/[)\]}.:]+$/, "")]).some((path) => path && existsSync(isAbsolute(path) ? path : resolve(root, path))))
  })
}

/** Every ledger segment about `id`: from an exact `id` mention to the next ISC id on the same line, in file order. */
function receipts(text: string, id: string): string[] {
  const segments: string[] = []
  for (const line of text.split(/\r?\n|\\n/)) {
    // An id inside a path (`verification/isc-1.log`) is part of that receipt, not the start of another item.
    const marks = [...line.matchAll(/(?<![/.-])\bISC-\d+(?:\.\d+)*\b(?![._-][a-z])/gi)]
    marks.forEach((mark, i) => { if (iscId(mark[0]) === id) segments.push(line.slice(mark.index!, marks[i + 1]?.index ?? line.length)) })
  }
  return segments
}

/** The commit the item's latest receipt names (the last line per id wins), or "". */
function receiptCommit(text: string, id: string): string {
  return receipts(text, id).map((segment) => /\bcommit\s+([0-9a-f]{7,40})\b/i.exec(segment)?.[1] ?? "").filter(Boolean).at(-1) ?? ""
}

/** Read-only git in the run's checkout; null when git or the repo is unavailable (gates never alarm on missing data). */
function git(root: string, args: string[]): string | null {
  try {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 5000 })
    return result.status === 0 ? result.stdout : null
  } catch { return null }
}

const realCommits = new Set<string>(), repos = new Map<string, boolean>()
/** The receipt's commit is in this checkout; true when the run is not in a git checkout (no data, no alarm). */
function commitExists(root: string, sha: string): boolean {
  if (!repos.has(root)) repos.set(root, git(root, ["rev-parse", "--git-dir"]) !== null)
  if (!repos.get(root)) return true
  const key = `${root}\n${sha.toLowerCase()}`
  if (!realCommits.has(key) && git(root, ["cat-file", "-e", `${sha}^{commit}`]) !== null) realCommits.add(key)
  return realCommits.has(key)
}

const commitFiles = new Map<string, string[] | null>()
/** `name-status` rows a commit changed against its first parent (renames detected only when exact); cached, commits never change. */
function changedBy(root: string, commit: string): string[] | null {
  const cacheKey = `${root}\n${commit}`
  if (!commitFiles.has(cacheKey)) {
    const out = git(root, ["diff", "--name-status", "-M100%", `${commit}^1`, commit])
    commitFiles.set(cacheKey, out === null ? null : out.split("\n").filter(Boolean))
  }
  return commitFiles.get(cacheKey)!
}

/** The item's own text in the ledger: its `<li id>` body, else the first checkbox line naming it. */
function itemText(ledger: string, id: string): string {
  for (const match of ledger.matchAll(/<li\b[^>]*id=["'](ISC-\d+(?:\.\d+)*)["'][^>]*>([\s\S]*?)<\/li>/gi)) if (iscId(match[1]) === id) return match[2]
  return ledger.split(/\r?\n/).find((line) => /^\s*[-*]\s+\[[ x]\]/i.test(line) && iscIds(line).includes(id)) ?? ""
}

/**
 * A ticked item whose receipt commit edits a file its own `check:` names needs a `CANARY:` line in its receipt: proof that a
 * known-broken case still fails, so a check is never bent until it passes.
 */
export function canaryMissing(ledger: string, root: string): string[] {
  return tickedItems(ledger).filter((id) => {
    const commit = receiptCommit(ledger, id)
    const check = /\bcheck\s*:\s*([\s\S]*)/i.exec(itemText(ledger, id).replace(/<[^>]+>/g, " "))?.[1] ?? ""
    const named = [...check.matchAll(/[\w@.-]*(?:\/[\w@.-]+)+|[\w@-]+\.[a-z]{1,6}\b/gi)].map((m) => m[0].replace(/^\.?\//, ""))
    if (!commit || !named.length) return false
    const files = (changedBy(root, commit) ?? []).map((row) => row.split("\t").at(-1)!)
    const touched = files.some((file) => named.some((name) => file === name || file.endsWith(`/${name}`) || name.endsWith(`/${file}`)))
    // The canary must sit on a receipt for this commit; an older canary proves an older version of the check.
    return touched && !receipts(ledger, id).some((segment) => segment.includes(commit) && /\bCANARY\s*:/i.test(segment))
  })
}

/** A qa PASS on `id` whose brief named this exact commit (either id may be the short form). */
function qaPassed(approvals: Set<string>, id: string, commit: string): boolean {
  const sha = commit.toLowerCase()
  return Boolean(sha) && [...approvals].some((key) => key.startsWith(`pass:${id}@`) &&
    ((tested) => tested.startsWith(sha) || sha.startsWith(tested))(key.slice(`pass:${id}@`.length)))
}

const lowRiskPath = /(?:^|\/)(?:tests?|__tests__|spec|specs|docs?)\/|\.(?:test|spec)\.\w+$|Tests?\.\w+$|\.(?:md|mdx|rst)$/i
/**
 * Proof sized to risk: a commit that only renames/moves files exactly, or changes tests or docs (Markdown/reST; never `.txt`, which is often config), on top of a commit already
 * proven (the run base or checkpoint, or another ticked item's receipt commit) needs no code review; its qa PASS ticks it.
 */
function lowRisk(ledger: string, root: string, commit: string): boolean {
  const rows = changedBy(root, commit)
  if (!rows?.length || !rows.every((row) => /^R100\t/.test(row) || lowRiskPath.test(row.split("\t").at(-1)!))) return false
  const parent = git(root, ["rev-parse", "--verify", "--quiet", `${commit}^1`])?.trim()
  const checkpoints = [...(card(root).text.match(/^\s*(?:base|checkpoint)\s*:.*$/gim)?.join("\n") ?? "").matchAll(/\b([0-9a-f]{7,40})\b/gi)].map((m) => m[1])
  // A FAIL row's commit is not proven: only ticked items' receipt commits count.
  const proven = [...checkpoints, ...tickedItems(ledger).map((id) => receiptCommit(ledger, id))]
    .filter((sha) => sha && !commit.startsWith(sha) && !sha.startsWith(commit))
  return Boolean(parent && proven.some((sha) => parent.startsWith(sha)))
}

function patchFile(patch: string, expected: string, root: string): string {
  const files = [...patch.matchAll(/^\*\*\* (?:Update|Add) File: (.+)$/gm)]
  for (let i = 0; i < files.length; i++) {
    const path = files[i][1]
    if ((isAbsolute(path) ? path : resolve(root, path)) !== expected) continue
    return patch.slice(files[i].index! + files[i][0].length, files[i + 1]?.index ?? patch.length)
  }
  return ""
}

const statusLine = /^\s*(?:[-*]\s*)?\*?status\*?\s*:\s*`?([a-z-]+)/im

/** The run card's status after the write: the card's own status line, never a mention in prose. */
function nextStatus(tool: string, text: string, original: string): string {
  if (tool === "shell") {
    // A command is not the card, so any `status: closed` it names counts as a close (`s.replace('status: running', 'status: closed')`);
    // otherwise the last status it names, else the card's current one. Conservative: prose naming closed is gated too.
    const named = [...text.matchAll(/status\*?\s*:\s*`?([a-z-]+)/gi)].map((m) => m[1].toLowerCase())
    return named.includes("closed") ? "closed" : named.at(-1) ?? statusLine.exec(original)?.[1]?.toLowerCase() ?? ""
  }
  return statusLine.exec(text)?.[1]?.toLowerCase() ?? ""
}

function reportWrite(tool: string, input: Record<string, unknown>, root: string): { text: string; added: boolean; status: string; card: string } | null {
  const result = reportText(tool, input, root)
  return result && { ...result, status: nextStatus(tool, result.text, readFile(resolve(root, ".hivecall/run.md"))) }
}

/** `card` is the run card as it will read after the call, as near as the call shows it. */
function reportText(tool: string, input: Record<string, unknown>, root: string): { text: string; added: boolean; card: string } | null {
  let text = "", path = "", added = false
  if (tool === "write" || tool === "edit") {
    path = String(input.path ?? "")
    const full = isAbsolute(path) ? path : resolve(root, path)
    if (full !== resolve(root, ".hivecall/run.md")) return null
    if (tool === "write") {
      text = String(input.content ?? "")
      added = /##\s+Final report\b/i.test(text)
    } else {
      const original = readFile(full)
      const old = String(input.oldString ?? ""), next = String(input.newString ?? "")
      text = original && original.includes(old) ? original.replace(old, next) : next
      added = !/##\s+Final report\b/i.test(original) && /##\s+Final report\b/i.test(text)
    }
    return { text, added, card: text }
  }
  if (tool === "patch") {
    const patch = String(input.patchText ?? "")
    const full = resolve(root, ".hivecall/run.md")
    const block = patchFile(patch, full, root)
    if (!block) return null
    const original = readFile(full)
    const additions = block.split(/\r?\n/).filter((line) => line.startsWith("+") && !line.startsWith("+++"))
      .map((line) => line.slice(1)).join("\n")
    added = !/##\s+Final report\b/i.test(original) && /##\s+Final report\b/i.test(additions)
    const removed = new Set(block.split(/\r?\n/).filter((line) => line.startsWith("-") && !line.startsWith("---")).map((line) => line.slice(1)))
    const kept = original.split(/\r?\n/).filter((line) => !removed.has(line)).join("\n")
    return { text: `${additions}\n${original}`, added, card: `${kept}\n${additions}` }
  }
  if (tool === "shell") {
    const command = String(input.command ?? "")
    const target = writesPath(command, ".hivecall/run.md", root)
    if (!target) return null
    const original = readFile(resolve(root, ".hivecall/run.md"))
    added = !/##\s+Final report\b/i.test(original) && /##\s+Final report\b/i.test(command)
    // Only a plain `>> run.md` append is known to keep the old card. Any other shell write (sed -i, write_text, `>`) leaves a
    // card the plugin cannot read in advance, so it shows no `Not counted:` line; hivecall_card or the write tool can.
    const appendOnly = /(?<![\d&])>>\s*['"]?[^\s;|&'"]*run\.md\b/.test(command) &&
      !/(?<![>\d&])>(?!>)\s*['"]?[^\s;|&'"]*run\.md\b|\b(?:sed|perl)\s+-i|\btee\b|\b(?:cp|mv|install|rsync)\b[^;|&\n]*run\.md\b|write_text|write_bytes|open\s*\([^)]*['"][wa]|\.replace\s*\(/.test(command)
    return { text: command, added, card: appendOnly ? `${original}\n${command}` : "" }
  }
  return null
}

export type Call = { tool: string; input: Record<string, unknown>; sessionID: string; action?: "spawn" | "tell" }
/** `key` scopes the block-then-allow count (for example one item), so one paused item never spends another's pauses. */
/** `hold` keeps blocking after the 3-pause cap, because one line the caller can write clears it. */
export type Violation = { id: string; message: string; detail?: string; key?: string; hold?: boolean; cap?: number }

/** Ids the run card lists on `Not counted:` lines. */
export function notCounted(text: string): Set<string> {
  return new Set([...text.matchAll(/^.*\bnot counted\s*:(.*)$/gim)].flatMap((m) => iscIds(m[1])))
}

const MAX_ITEM_ROUNDS = 3, HILL_CLIMB_RUN = 5
type Replan = { item: string; next: string; problem: string }

function similarNext(prev: string | undefined, cur: string): boolean {
  if (!prev) return false
  if (prev === cur) return true
  const toks = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3))
  const a = toks(prev), b = toks(cur)
  if (!a.size || !b.size) return false
  let inter = 0
  for (const w of a) if (b.has(w)) inter++
  return inter / (a.size + b.size - inter) >= 0.72
}

/**
 * `RE-PLAN item=<id|run>` blocks in a brief: `Tried:` what the last attempts did, `Evidence:` an existing file, and `Next:` a
 * new angle, a split or park that differs from the item's previous Next. `problem` names what is missing; "" when valid.
 */
function replansIn(prompt: string, state: Memory, root: string): Replan[] {
  return prompt.split(/^(?=\s*RE-?PLAN\b)/im).filter((block) => /^\s*RE-?PLAN\b/i.test(block)).map((block) => {
    const raw = /^\s*RE-?PLAN\b[^\n]*?\bitem\s*=\s*([\w.-]+)/i.exec(block)?.[1] ?? ""
    const item = /^run$/i.test(raw) ? "run" : /^ISC-/i.test(raw) ? iscId(raw) : raw
    const field = (name: string) => new RegExp(`^\\s*${name}\\s*:\\s*(.+)$`, "im").exec(block)?.[1].trim() ?? ""
    const tried = field("Tried"), evidence = field("Evidence").replace(/[`"']/g, "").split(/\s+/)[0], next = field("Next")
    const normalized = next.toLowerCase().replace(/\s+/g, " ")
    const problem = !item ? "no item=" : !tried ? "no Tried:" : !evidence || !existsSync(isAbsolute(evidence) ? evidence : resolve(root, evidence))
      ? `Evidence: ${evidence || "(none)"} is not an existing file` : !/^(?:new angle|split|park)\b/i.test(next) ? "Next: must start with new angle, split or park"
      : similarNext(state.replans.get(item)?.next, normalized) ? "Next: repeats the previous RE-PLAN" : ""
    return { item, next: normalized, problem }
  })
}

function itemRound(item: string, role: string, state: Memory): { round: number; fails: number; priorSameRole: number } {
  const fails = state.failures.get(item) ?? 0
  const priorSameRole = role ? state.attempts.get(`${item}:${role}`) ?? 0 : 0
  return { round: 1 + Math.max(fails, priorSameRole), fails, priorSameRole }
}

/** Valid RE-PLAN blocks of an allowed brief, as `replan` events; records the item's round and resets run-wide hill-climb count. */
export function replanEvents(input: Record<string, unknown>, state: Memory, root: string): HiveEvent[] {
  const id = helperIdentity(input)
  const role = normalizedRole(id.agent, id.role)
  return replansIn(String(input.prompt ?? ""), state, root).filter((plan) => !plan.problem).map((plan) => ({
    type: "replan",
    item: plan.item,
    next: plan.next,
    round: plan.item === "run" ? 0 : itemRound(plan.item, role, state).round,
  }))
}

const reason = (prompt: string) => /^\s*WHY\s*:\s*\S/im.test(prompt)

/** The commit-like tokens a brief names that resolve to commits here; null when this is not a git checkout. */
function namedCommits(root: string, prompt: string): string[] | null {
  if (git(root, ["rev-parse", "--git-dir"]) === null) return null
  return [...new Set(prompt.match(/\b[0-9a-f]{7,40}\b/g) ?? [])].slice(0, 12)
    .filter((sha) => git(root, ["rev-parse", "--verify", "--quiet", `${sha}^{commit}`]) !== null)
}

/** Files with uncommitted edits in the run's checkout, other than the run's own `.hivecall/` and ledger. */
export function dirtyFiles(root: string): string[] {
  const ledger = activeLedger(root)
  return (git(root, ["status", "--porcelain", "--untracked-files=no"]) ?? "").split("\n").map((line) => line.slice(3).trim()).filter(Boolean)
    .filter((path) => !path.startsWith(".hivecall/") && resolve(root, path) !== ledger)
}

/**
 * Progress gates on a new helper brief (HOW-TO-WORK.md, Hill climb and Reflect, then adapt). Each pauses the spawn once per
 * key and clears with one line in the brief: a RE-PLAN block, or `WHY:`.
 */
function progressGate(input: Record<string, unknown>, prompt: string, state: Memory, root: string): Violation | null {
  const identity = helperIdentity(input)
  const items = helperItems(identity)
  const role = identity.agent.includes("reviewer") || identity.role === "reviewer" ? "reviewer"
    : identity.agent.includes("qa") || identity.role === "qa" ? "qa" : identity.agent || identity.role
  const ledger = readFile(activeLedger(root))
  const ticked = new Set(tickedItems(ledger))
  const plans = new Map(replansIn(prompt, state, root).map((plan) => [plan.item, plan]))
  if ((role === "reviewer" || role === "qa") && !items.length)
    return { id: "review-item", key: "review-item", message: "", detail: "the brief names no item" }
  if (role === "reviewer" && items.length && !reason(prompt) && items.every((item) =>
    [...state.approvals].some((key) => key.startsWith(`pass:${item}@`))))
    return { id: "review-after-qa", key: `review-after-qa:${items.join(",")}`, message: "", detail: `${items.join(", ")} already have QA PASS receipts` }
  if (role === "reviewer") {
    const paths = [
      ...[...prompt.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]),
      ...[...prompt.matchAll(/(?:^|[\s`(=])((?:\/|~\/|\.{0,2}\/)?[\w@.-]+(?:\/[\w@.-]+)*)(?=$|[\s`"',;:)\]])/gm)].map((m) => m[1]),
    ]
    const receipt = paths.some((path) => {
      try {
        const candidate = path.startsWith("~/") ? resolve(homedir(), path.slice(2)) : isAbsolute(path) ? path : resolve(root, path)
        const full = realpathSync(candidate)
        const within = relative(realpathSync(resolve(root, ".hivecall")), full)
        return Boolean(within && !within.startsWith("..") && !isAbsolute(within)) && statSync(full).isFile()
      } catch { return false }
    })
    if (!receipt) return { id: "review-receipt", key: "review-receipt", message: "", detail: "the brief names no existing receipt or check-output file" }
  }
  if ((role === "reviewer" || role === "qa") && !/^\s*RE-?PLAN\b/im.test(prompt)) {
    const commits = namedCommits(root, prompt) ?? []
    const lines = section(card(root).text, "plan map")
    for (const item of items) {
      const line = lines.find((value) => iscIds(value)[0] === item)
      const files = line?.match(/\b(?:files|touches)\s*:?\s*(.*?)(?:\s*[·|]\s*|$)/i)?.[1] ?? ""
      const names = [...files.matchAll(/[\w@.*-]+(?:\/[\w@.*-]+)*/g)].map((m) => m[0].replace(/^\.\//, ""))
      if (!names.length) continue
      const changed = commits.flatMap((commit) => (changedBy(root, commit) ?? []).flatMap((row) => row.split("\t").slice(1)))
      const extra = [...new Set(changed.filter((file) => !names.some((name) => file === name || file.startsWith(`${name}/`))))]
      if (extra.length) return { id: "plan-scope", key: `plan-scope:${item}`, message: "", detail: `${item}: unlisted files ${extra.join(", ")}` }
    }
  }
  const needs = (item: string, detailText: string, hold = false): Violation | null => {
    const plan = plans.get(item)
    if (plan && !plan.problem) return null
    return { id: "replan", key: `replan:${item}`, hold, message: "", detail: detailText +
      (plan ? `; RE-PLAN item=${item}: ${plan.problem}` : `; add RE-PLAN item=${item}`) }
  }
  const roleKey = normalizedRole(identity.agent, identity.role)
  for (const item of items) {
    if (ticked.has(item)) continue
    const stats = itemRound(item, roleKey, state)
    const maxRound = MAX_ITEM_ROUNDS + (state.ownerUnlocks.get(item) ?? 0)
    if (stats.round > maxRound) {
      return {
        id: "round-cap",
        key: `round-cap:${item}`,
        hold: true,
        message: "",
        detail: `${item} reached ${maxRound} rounds (fails=${stats.fails}, prior ${roleKey || "helper"}=${stats.priorSameRole}) without a tick; park ${item} and send the owner a 🚦 escalation`,
      }
    }
    if (stats.round >= 2 && state.replans.get(item)?.round !== stats.round) {
      const gate = needs(item, `${item} is entering Round ${stats.round} (fails=${stats.fails}, prior ${roleKey || "helper"}=${stats.priorSameRole}) with no new tick`, true)
      if (gate) return gate
    }
  }
  if (state.sinceTick >= HILL_CLIMB_RUN) { const gate = needs("run", `${state.sinceTick} failed attempts on the run with no new tick`); if (gate) return gate }

  if ((role === "reviewer" || role === "qa") && items.length && items.every((item) => ticked.has(item)) && !reason(prompt)) {
    const unchanged = items.every((item) => {
      const commit = receiptCommit(ledger, item)
      // The ledger and run files change with every tick; they are not the item's inputs.
      const ledgerFile = relative(root, ledgerPath(root, card(root)))
      const changed = commit ? git(root, ["diff", "--name-only", commit, "--", ".", ":(exclude).hivecall",
        ...(ledgerFile && !ledgerFile.startsWith("..") ? [`:(exclude)${ledgerFile}`] : [])]) : null
      return changed !== null && !changed.trim()
    })
    if (unchanged) return { id: "no-redo", key: `no-redo:${items.join(",")}`, message: "", detail: `${items.join(", ")} already passed and nothing changed since their receipt commits` }
  }
  if (role === "qa" && !reason(prompt) && !/^\s*mode\s*:\s*solo\s*$/im.test(card(root).text)) {
    const commits = namedCommits(root, prompt)
    if (commits && !commits.length) return { id: "qa-commit", key: "qa-commit", message: "", detail: "the brief names no commit that exists in this checkout" }
  }
  return null
}

export function ruleFor(call: Call, state: Memory, root: string): Violation | null {
  if (call.tool === "subagent") {
    const input = call.input
    const prompt = String(input.prompt ?? "")
    if (/^\s*mode\s*:\s*solo\s*$/im.test(card(root).text) && helperRoleForSolo(input)) {
      const ledger = readFile(activeLedger(root))
      const parked = new Set(parkedItems(ledger))
      const plans = new Set(replanEvents(input, state, root).map((event) => String(event.item)))
      const items = helperItems(helperIdentity(input))
      const blocked = items.filter((id) => !parked.has(id) && !plans.has(id) &&
        [...state.approvals].some((key) => key.startsWith(`solo-attempt:${id}:`) && Number(key.split(":").at(-1)) >= 2))
      if (blocked.length) return { id: "solo-third-fix", hold: true, message: "Two failed verdicts require a RE-PLAN or parking before the next reviewer brief.", detail: blocked.join(", ") }
    }
    const target = typeof input.sessionID === "string" ? input.sessionID : ""
    if (target && state.finished.has(target))
      return { id: "no-resume", message: "A finished helper cannot be resumed; start a fresh helper with a Delta." }
    // An own-helper correction keeps its existing brief; unknown targets and new assignments still need one.
    const followup = call.action === "tell" && state.helpers.get(target)?.parentSessionID === call.sessionID
    if (!followup) {
      if (!state.skills.has(call.sessionID)) return { id: "skill-gate", message: "Load `subagent-delegation` before spawning a helper." }
      if (!/talk[- ]?back/i.test(prompt) || !parsePromise(prompt)?.valid)
        return { id: "brief-check", message: "Include the TALK-BACK block and a valid PROMISE line before spawning a helper." }
    }
    const key = sliceKey(`${String(input.description ?? "")}\n${prompt}`)
    const agent = String(input.agent ?? "").toLowerCase()
    const implementationFix = agent === "build" || (agent === "general" && /\b(?:implement|fix|repair|change)\b/i.test(`${String(input.description ?? "")}\n${prompt}`))
    if (implementationFix && key && (state.revisions.get(`${call.sessionID}:${key}`) ?? 0) >= 2)
      return { id: "third-fix", message: "Two REVISE_CODE results on this slice mean split it or change angle; do not send a third fix brief." }
    // Right agent for the job: a brief that names a qa or reviewer role runs as that agent.
    const role = briefRole(`${String(input.description ?? "")}\n${prompt}`)
    if (!followup && agent && (role === "qa" || role === "reviewer") && agentMismatch(role, agent))
      return { id: "right-agent", message: `This brief is ${role} work; spawn it with agent=${role}.`, detail: `agent=${agent}` }
    if (!followup) {
      const gate = progressGate(input, prompt, state, root)
      if (gate) return gate
    }
  }

  const proposedCard = reportWrite(call.tool, call.input, root)
  if (proposedCard) {
    const run = card(root)
    if (/^\s*(?:[-*]\s*)?\*?watchdog\*?\s*:\s*`?off\b/im.test(proposedCard.card) &&
        !/^\s*(?:[-*]\s*)?\*?watchdog\*?\s*:\s*`?off\b/im.test(run.text))
      return { id: "watchdog-on", key: "watchdog-on", message: "", detail: "the run card sets watchdog: off" }
    const closing = run.status !== "closed" && proposedCard.status === "closed"
    if ((proposedCard.added || closing) && proposedCard.status !== "parked") {
      const path = ledgerPath(root, run)
      const ledger = readFile(path)
      const open = openItems(ledger), bad = unearned(ledger, state.approvals, state.grandfathered, root)
      // A parked item leaves the goal unproven: the close waits until the card says so in one line the owner sees. A shell
      // append counts only the card already saved, never the command text (a `# Goal met: no` comment writes nothing).
      const saidIn = call.tool === "shell" ? (proposedCard.card ? readFile(resolve(root, ".hivecall/run.md")) : "") : proposedCard.card
      const said = new Set([...saidIn.matchAll(/^.*\bgoal met\s*:\s*no\b(.*)$/gim)].flatMap((m) => iscIds(m[1])))
      const unsaid = parkedItems(ledger).filter((id) => !said.has(id))
      const parkDetail = unsaid.length ? `parked: ${unsaid.join(", ")}; the run card must say \`Goal met: no - parked: ${unsaid.join(", ")}\` (first line of the final report)` +
        (call.tool === "shell" ? " (save that line with hivecall_card or the write tool first)" : "") : ""
      if (!existsSync(path) || open.length || bad.length) {
        // A checked box the plugin did not count stays visible as such (invariant 1): after the usual three pauses the close
        // still waits until the run card names every such id on a `Not counted:` line.
        const listed = notCounted(proposedCard.card) // the card as it will read after this call, so a rewrite cannot drop the line
        const unlisted = bad.filter((id) => !listed.has(id))
        const detail = [open.length ? `open: ${open.join(", ")}` : "", bad.length ? `ticked without approval and receipt: ${bad.join(", ")}` : "",
          existsSync(path) ? "" : "ledger missing",
          unlisted.length ? `to close with them still ticked, the run card must say \`Not counted: ${unlisted.join(", ")}\`` +
            (call.tool === "shell" ? " (write the card with hivecall_card or the write tool; a shell rewrite cannot show that line)" : "") : "",
          parkDetail].filter(Boolean).join("; ")
        return { id: "no-early-done", message: "Do not close the run or write the final report while counted ledger items are open or ticked without approval and receipt.", detail,
          ...(unlisted.length || unsaid.length || (/^\s*mode\s*:\s*solo\s*$/im.test(run.text) &&
            bad.some((id) => soloTickProblems(ledger, id, state.approvals, root).some((problem) => /missing item|data-check/.test(problem)))) ? { hold: true } : {}) }
      }
      if (unsaid.length) return { id: "no-early-done", hold: true,
        message: "Do not close the run as if the goal were met while items are parked; say so first in the run card.", detail: parkDetail }
    }
  }
  return null
}

function helperRoleForSolo(input: Record<string, unknown>): boolean {
  return String(input.agent ?? "").toLowerCase().includes("reviewer")
}

export function anchor(root: string): string {
  const run = card(root)
  const path = ledgerPath(root, run)
  const items = readFile(path)
  return ["Hivecall run re-anchor:", `Goal: ${run.goal}`, `Open counted items: ${existsSync(path) ? openItems(items).join(", ") || "none" : "(ledger missing)"}`,
    `Owner rules (verbatim):\n${run.rules.join("\n") || "(none recorded)"}`].join("\n")
}
