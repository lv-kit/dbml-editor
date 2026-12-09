#!/bin/bash
# PreToolUse/Edit|Write: 秘密情報のハードコードを検出しブロックする（env 参照・プレースホルダ・UI ラベルは許可）
# 判定ロジックは lib/secret-scan.awk(値単位)。.env.example と Markdown は対象外。
# jq 不在・入力 JSON 不正・awk 失敗のときは検査できないので fail-closed(exit 2)。
set -euo pipefail
LC_ALL=C
export LC_ALL

HOOK_DIR="${BASH_SOURCE[0]%/*}"
# shellcheck source=lib/fail-closed.sh
source "$HOOK_DIR/lib/fail-closed.sh"

hook_require_jq detect-secrets
INPUT=$(cat)
FILE=$(hook_input_field detect-secrets "$INPUT" '.tool_input.file_path // empty')
# Write は content、Edit は new_string を対象にする
CONTENT=$(hook_input_field detect-secrets "$INPUT" '.tool_input.content // .tool_input.new_string // empty')

case "$FILE" in
  *.env.example | *.md | *.mdx) exit 0 ;;
esac

# hook 自身のテストは、検出対象に見えるダミー値を fixture として含むため対象外にする。
# 除外はプロジェクト直下の .claude/hooks/tests/ に限る(任意位置の同名ディレクトリは除外しない)。
# ".." を含むパスで別の場所を除外させないよう、トラバーサルは除外しない。
case "$FILE" in
  *..*) ;;
  .claude/hooks/tests/*) exit 0 ;;
  *)
    if [ -n "${CLAUDE_PROJECT_DIR:-}" ]; then
      case "$FILE" in
        "${CLAUDE_PROJECT_DIR%/}"/.claude/hooks/tests/*) exit 0 ;;
      esac
    fi
    ;;
esac

[ -z "$CONTENT" ] && exit 0

if ! HITS=$(printf '%s\n' "$CONTENT" | awk -f "$HOOK_DIR/lib/secret-scan.awk"); then
  echo "[ブロック] detect-secrets: スキャナの実行に失敗したため検査できません。" >&2
  exit 2
fi

if [ -n "$HITS" ]; then
  echo "[ブロック] 秘密情報のハードコードが疑われます:" >&2
  printf '%s\n' "$HITS" >&2
  echo "env 経由（src/env.ts で宣言し \$app/env/private から読む等）で参照してください（正本: .claude/rules/common/security.md）。" >&2
  exit 2
fi
exit 0
