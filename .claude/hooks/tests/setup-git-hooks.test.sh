#!/bin/bash
# setup-git-hooks: core.hooksPath を .githooks に固定する(SessionStart)
source "$(dirname "$0")/helpers.sh"
SETUP=$HOOKS_DIR/setup-git-hooks.sh

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

expect_path() { # <リポジトリ> <期待値> <説明>
  local got
  got=$(git -C "$1" config --local --get core.hooksPath 2>/dev/null || true)
  if [ "$got" = "$2" ]; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); printf 'FAIL: %s (期待 %q, 実際 %q)\n' "$3" "$2" "$got" >&2; fi
}

make_repo "$TMP/a" main
mkdir -p "$TMP/a/.githooks"
CLAUDE_PROJECT_DIR="$TMP/a" bash "$SETUP"; HOOK_RC=$?
expect_rc 0 "setup: rc=0"
expect_path "$TMP/a" .githooks "未設定なら .githooks に固定する"

git -C "$TMP/a" config core.hooksPath /tmp/elsewhere
CLAUDE_PROJECT_DIR="$TMP/a" bash "$SETUP"
expect_path "$TMP/a" .githooks "別のパスに書き換えられていたら戻す"

CLAUDE_PROJECT_DIR="$TMP/a" bash "$SETUP"
expect_path "$TMP/a" .githooks "再実行しても変わらない"

make_repo "$TMP/b" main
CLAUDE_PROJECT_DIR="$TMP/b" bash "$SETUP"; HOOK_RC=$?
expect_rc 0 "setup: .githooks が無くても rc=0"
expect_path "$TMP/b" "" ".githooks が無ければ設定しない"

mkdir -p "$TMP/plain/.githooks"
CLAUDE_PROJECT_DIR="$TMP/plain" bash "$SETUP"; HOOK_RC=$?
expect_rc 0 "setup: git リポジトリでなくても rc=0"

finish
