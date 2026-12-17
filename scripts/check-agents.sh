#!/usr/bin/env bash
# Fail loudly if the kit breaks the one-route rule for Antigravity (Gemini only via a BB acp-agy-<role> thread):
#   1. opencode.jsonc must not name a google/gemini provider or model id (OAuth reuse risks an account lock).
#   2. opencode.jsonc must deny the direct agy/gemini CLI in bash.
#   3. $HOME/.config/opencode/agents must exist and hold the five agent md files (the config loads prompts from there).
# Usage: scripts/check-agents.sh [path/to/opencode.jsonc]
set -euo pipefail

KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CFG="${1:-$KIT/opencode.jsonc}"
AGENTS="$HOME/.config/opencode/agents"
fail=0
bad() { echo "FAIL: $*" >&2; fail=1; }

[ -f "$CFG" ] || { echo "FAIL: config not found: $CFG" >&2; exit 1; }

# Inspect only provider keys and every "model"/"small_model" value (permission deny globs may say "gemini *").
if ! hits="$(bun -e '
const txt = (await Bun.file(process.argv[1]).text())
  .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s ?? "")
  .replace(/,(\s*[}\]])/g, "$1");
const c = JSON.parse(txt);
const re = /google|gemini/i, out = [];
for (const k of Object.keys(c.provider ?? {})) if (re.test(k)) out.push("provider " + k);
(function walk(o, p) {
  if (!o || typeof o !== "object") return;
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === "string" && /^(model|small_model)$/.test(k) && re.test(v)) out.push(p + k + " = " + v);
    else walk(v, p + k + ".");
  }
})(c, "");
console.log(out.join("\n"));
' "$CFG")"; then
  bad "could not parse $CFG"
elif [ -n "$hits" ]; then
  echo "$hits"
  bad "$CFG names a google/gemini provider or model; Gemini runs only as a BB acp-agy-<role> thread, never through OpenCode"
fi
grep -q '"agy \*": "deny"' "$CFG" || bad "$CFG does not deny the direct agy CLI (permission.bash \"agy *\": \"deny\")"
# Every shell-capable agent must carry the deny itself (a per-agent "*": "allow" would otherwise win).
if ! miss="$(bun -e '
const txt = (await Bun.file(process.argv[1]).text())
  .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s ?? "")
  .replace(/,(\s*[}\]])/g, "$1");
const c = JSON.parse(txt);
const roles = ["build","general","plan","qa","reviewer","orchestrator","bb-supervisor","atlas","voyager","pr-reviewer"];
console.log(roles.filter(r => ["agy *","gemini *"].some(k => c.agent?.[r]?.permission?.bash?.[k] !== "deny")).join(" "));
' "$CFG")"; then
  bad "could not parse $CFG"
elif [ -n "$miss" ]; then
  bad "agents without bash deny for agy/gemini: $miss"
fi

if [ ! -d "$AGENTS" ]; then
  bad "$AGENTS is missing; run: ln -s $KIT/.agents/agents $AGENTS"
else
  for role in build general plan qa reviewer; do
    [ -f "$AGENTS/$role.md" ] || bad "$AGENTS/$role.md is missing"
  done
fi

[ "$fail" = 0 ] && echo "ok: $CFG and $AGENTS"
exit "$fail"
