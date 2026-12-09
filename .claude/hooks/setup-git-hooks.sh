#!/bin/bash
# SessionStart: このリポジトリの core.hooksPath を .githooks に固定する(ローカル設定)。
# .githooks/pre-commit と pre-push は、Claude Code に依存せず git 自体が実行する。
# 失敗してもセッションの開始は妨げない(常に exit 0)。
ROOT="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || true)}"
[ -n "$ROOT" ] && [ -d "$ROOT/.githooks" ] || exit 0
[ "$(git -C "$ROOT" config --local --get core.hooksPath 2>/dev/null || true)" = ".githooks" ] && exit 0
git -C "$ROOT" config --local core.hooksPath .githooks 2>/dev/null || true
exit 0
