#!/bin/bash
# shellcheck shell=bash
# ブロック系 hook 共通: jq 不在・入力 JSON 不正のときは検査できないので fail-closed(exit 2)にする。

hook_require_jq() { # <hook 名>
  if ! command -v jq >/dev/null 2>&1; then
    echo "[ブロック] jq が見つからないため $1 は検査できません。jq を導入してください(未導入のままでは実行を許可しません)。" >&2
    exit 2
  fi
}

hook_input_field() { # <hook 名> <JSON> <jq フィルタ> : 失敗時は exit 2
  local value
  if ! value=$(printf '%s' "$2" | jq -r "$3" 2>/dev/null); then
    echo "[ブロック] $1: 入力 JSON を解析できないため検査できません。" >&2
    exit 2
  fi
  printf '%s' "$value"
}

# 予期しない異常終了(set -e / set -u による rc=1 など)は、PreToolUse ではブロックにならない(rc=2 だけがブロック)。
# 検査できないまま通さないよう、rc が 0 でも 2 でもなければ rc=2 に変換する。
# HOOK_CLEANUP_DIR を設定すると、終了時に削除する。
HOOK_CLEANUP_DIR=""
_hook_on_exit() {
  local rc=$?
  if [ -n "$HOOK_CLEANUP_DIR" ]; then rm -rf "$HOOK_CLEANUP_DIR" || true; fi
  if [ "$rc" -ne 0 ] && [ "$rc" -ne 2 ]; then
    echo "[ブロック] hook が異常終了しました(rc=$rc)。検査できないため実行を許可しません。" >&2
    exit 2
  fi
}
trap _hook_on_exit EXIT
