#!/bin/bash
# hooks の全シェルテストを実行する: bash .claude/hooks/tests/run-all.sh
set -u
cd "$(dirname "$0")" || exit 1
command -v jq >/dev/null 2>&1 || { echo "jq が必要です" >&2; exit 1; }
status=0
for test_file in ./*.test.sh; do
  bash "$test_file" || status=1
done
exit "$status"
