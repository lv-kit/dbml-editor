#!/bin/bash
# hook シェルテストの共通ヘルパー。各 *.test.sh から source する。
# 使い方: run_hook <hook 名> <Bash コマンド文字列>  → HOOK_RC / HOOK_ERR を設定する

HOOKS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PASS=0
FAIL=0

run_hook() {
  local hook="$1" command="$2" payload
  payload=$(jq -n --arg command "$command" --arg cwd "${HOOK_CWD:-}" \
    'if $cwd == "" then {tool_input: {command: $command}} else {cwd: $cwd, tool_input: {command: $command}} end')
  HOOK_ERR=$(printf '%s' "$payload" | "$HOOKS_DIR/$hook.sh" 2>&1 >/dev/null)
  HOOK_RC=$?
}

run_hook_raw() {
  local hook="$1" payload="$2"
  HOOK_ERR=$(printf '%s' "$payload" | "$HOOKS_DIR/$hook.sh" 2>&1 >/dev/null)
  HOOK_RC=$?
}

# expect_rc <期待 rc> <説明> : 直前の run_hook の結果を検証する
expect_rc() {
  local want="$1" label="$2"
  if [ "$HOOK_RC" = "$want" ]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    printf 'FAIL: %s (want rc=%s, got rc=%s)\n' "$label" "$want" "$HOOK_RC" >&2
  fi
}

check() { # check <hook> <期待 rc> <コマンド>
  run_hook "$1" "$3"
  expect_rc "$2" "$1: $3"
}

# jq が PATH に無い状態で hook を実行したとき fail-closed(rc=2)になることを検証する
check_fail_closed_without_jq() {
  local hook="$1" empty_bin
  empty_bin=$(mktemp -d)
  HOOK_ERR=$(printf '{}' | PATH="$empty_bin" /bin/bash "$HOOKS_DIR/$hook.sh" 2>&1 >/dev/null)
  HOOK_RC=$?
  rmdir "$empty_bin"
  expect_rc 2 "$hook: jq 不在は rc=2"
}

# check_within <hook> <期待 rc> <コマンド> <上限秒>: 結果と実行時間(上限超過は fail-open の恐れ)を検証する
check_within() {
  local started=$SECONDS
  run_hook "$1" "$3"
  expect_rc "$2" "$1: $3"
  if [ $((SECONDS - started)) -gt "$4" ]; then
    FAIL=$((FAIL + 1))
    printf 'FAIL: %s: %s (%d 秒かかった。上限 %d 秒)\n' "$1" "$3" $((SECONDS - started)) "$4" >&2
  else
    PASS=$((PASS + 1))
  fi
}

finish() {
  printf '%s: pass=%d fail=%d\n' "$(basename "$0")" "$PASS" "$FAIL"
  [ "$FAIL" -eq 0 ]
}

# 一時 git リポジトリを作る: make_repo <dir> <branch>
make_repo() {
  git init -q -b "$2" "$1"
  git -C "$1" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m init
}
