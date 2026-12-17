#!/usr/bin/env bash
# Register the five kit agents as BB provider-acp custom agents (plain `agy acp --agent <role>`)
# and symlink ~/.gemini/config/agents -> <kit>/.agents/agents. Idempotent; never drops existing entries.
# Usage: scripts/setup-antigravity.sh [--dry-run]
# Test override: AGY_CURRENT_CUSTOM_AGENTS=<file with JSON array> skips reading from `bb`.
set -euo pipefail

DRY=0
[ "${1:-}" = "--dry-run" ] && DRY=1
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$KIT/.agents/agents"
LINK="$HOME/.gemini/config/agents"
ROLES="build general plan qa reviewer"

command -v jq >/dev/null || { echo "jq required" >&2; exit 1; }
OC_AGENTS="$HOME/.config/opencode/agents"
[ -d "$OC_AGENTS" ] || { echo "FAIL: $OC_AGENTS is missing; run: ln -s $SRC $OC_AGENTS" >&2; exit 1; }

# Current customAgents -> JSON array.
if [ -n "${AGY_CURRENT_CUSTOM_AGENTS:-}" ]; then
  cur="$(cat "$AGY_CURRENT_CUSTOM_AGENTS")"
else
  line="$(bb plugin config provider-acp | grep '^customAgents = ' || true)"
  cur="${line#customAgents = }"
  cur="${cur%  (string)}"
fi
# Value may be a JSON-quoted string, a raw array, or empty.
cur="$(printf '%s' "$cur" | jq -c 'if type=="string" then (if .=="" then [] else fromjson end) else . end' 2>/dev/null || true)"
[ -n "$cur" ] || { echo "could not parse current customAgents" >&2; exit 1; }
[ "$(printf '%s' "$cur" | jq -r type)" = "array" ] || { echo "customAgents is not an array" >&2; exit 1; }

new="$(printf '%s' "$ROLES" | jq -R -c --argjson cur "$cur" '
  split(" ") | map({id:("agy-"+.), displayName:("Antigravity "+.), command:"agy",
    args:["acp","--agent",.], permissionCli:{full:["--dangerously-skip-permissions"],insertAfterArgs:1}}) as $n
  | ($cur | map(.id)) as $have
  | [$cur[] | . as $e | (first($n[] | select(.id == $e.id)) // $e)]
    + [$n[] | select(.id as $i | $have | index($i) | not)]')"

echo "customAgents:"
printf '%s' "$new" | jq .

# Link plan.
state=create
if [ -L "$LINK" ]; then
  [ "$(readlink "$LINK")" = "$SRC" ] && state=ok || state=relink
elif [ -e "$LINK" ]; then
  state=blocked
fi
echo "link: $LINK -> $SRC ($state)"

if [ "$state" = blocked ]; then
  echo "refusing: $LINK exists and is not a symlink; move it aside, then re-run" >&2
  exit 1
fi
if [ "$DRY" = 1 ]; then
  echo "dry-run: nothing written"
  exit 0
fi

bb plugin config provider-acp set customAgents "$new"
if [ "$state" != ok ]; then
  mkdir -p "$(dirname "$LINK")"
  ln -sfn "$SRC" "$LINK"
fi
echo "done"
