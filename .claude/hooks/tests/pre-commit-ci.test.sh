#!/bin/bash
source "$(dirname "$0")/helpers.sh"
H=pre-commit-ci

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
REPO="$WORK/repo"
FAKE_BIN="$WORK/bin"
export PNPM_LOG="$WORK/pnpm.log"
mkdir -p "$FAKE_BIN"

# pnpm の代役: 実行ディレクトリと引数を記録し、FAKE_PNPM_RC で終了コードを制御する
cat >"$FAKE_BIN/pnpm" <<'FAKE'
#!/bin/bash
printf '%s|%s\n' "$PWD" "$*" >>"$PNPM_LOG"
exit "${FAKE_PNPM_RC:-0}"
FAKE
chmod +x "$FAKE_BIN/pnpm"
export PATH="$FAKE_BIN:$PATH"

git init -q -b claude/topic "$REPO"
git -C "$REPO" config user.name t
git -C "$REPO" config user.email t@example.invalid
mkdir -p "$REPO/web" "$REPO/dbml-studio/src" "$REPO/docs"
for file in web/a.ts web/b.ts dbml-studio/src/a.ts docs/a.md; do echo "base" >"$REPO/$file"; done
git -C "$REPO" add -A
git -C "$REPO" commit -q -m base
export CLAUDE_PROJECT_DIR="$REPO"

reset_repo() {
  git -C "$REPO" reset -q --hard
  git -C "$REPO" clean -fdq
  : >"$PNPM_LOG"
}

pnpm_called() { grep -q -- "$1" "$PNPM_LOG"; }

expect_called() { # expect_called <パターン> <説明>
  if pnpm_called "$1"; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); printf 'FAIL: %s (pnpm 呼び出しなし: %s)\n' "$2" "$1" >&2; fi
}
expect_not_called() {
  if pnpm_called "$1"; then FAIL=$((FAIL + 1)); printf 'FAIL: %s (想定外の pnpm 呼び出し: %s)\n' "$2" "$1" >&2; else PASS=$((PASS + 1)); fi
}

# 1. ステージ済み web ファイル: 検査が走り、失敗なら rc=2、成功なら rc=0
reset_repo
echo x >>"$REPO/web/a.ts"; git -C "$REPO" add web/a.ts
FAKE_PNPM_RC=1 check $H 2 'git commit -m x'
expect_called "$REPO/web|exec prettier --check" "web の prettier 検査が実行される"
FAKE_PNPM_RC=0 check $H 0 'git commit -m x'

# 2. 関係ないコマンド・対象ファイルなしでは検査しない
reset_repo
FAKE_PNPM_RC=1 check $H 0 'git status'
FAKE_PNPM_RC=1 check $H 0 'git commit -m x'
echo x >>"$REPO/docs/a.md"; git -C "$REPO" add docs/a.md
FAKE_PNPM_RC=1 check $H 0 'git commit -m x'
expect_not_called "." "対象外ファイルのみでは pnpm を呼ばない"

# 3. git commit -a: 未ステージの変更も検査対象
reset_repo
echo x >>"$REPO/web/a.ts"
FAKE_PNPM_RC=1 check $H 2 'git commit -a -m x'
FAKE_PNPM_RC=1 check $H 2 'git commit -am x'
FAKE_PNPM_RC=1 check $H 2 'git commit --all -m x'
FAKE_PNPM_RC=1 check $H 0 'git commit -m x'

# 4. git commit <path>: 指定パスの作業ツリーが対象
reset_repo
echo x >>"$REPO/web/b.ts"
FAKE_PNPM_RC=1 check $H 2 'git commit web/b.ts -m x'
FAKE_PNPM_RC=1 check $H 2 'git commit -m x -- web/b.ts'
FAKE_PNPM_RC=1 check $H 0 'git commit -m x docs/a.md'

# 5. -C / cd 付きでも commit と判定する
FAKE_PNPM_RC=1 check $H 2 "git -C $REPO commit -a -m x"
FAKE_PNPM_RC=1 check $H 2 "cd $REPO && git commit -a -m x"

# 6. 非 ASCII パスが壊れない(core.quotepath の影響を受けない)
reset_repo
echo x >"$REPO/web/日本語 名.ts"; git -C "$REPO" add -A
FAKE_PNPM_RC=0 check $H 0 'git commit -m x'
expect_called "日本語 名.ts" "非 ASCII パスがそのまま prettier に渡る"
expect_not_called '"' "クォート付き(エスケープ済み)パスを渡さない"

# 7. 固定パス /tmp/prettier-check.out を使わない
reset_repo
rm -f /tmp/prettier-check.out
echo x >>"$REPO/web/a.ts"; git -C "$REPO" add web/a.ts
FAKE_PNPM_RC=1 check $H 2 'git commit -m x'
if [ -e /tmp/prettier-check.out ]; then FAIL=$((FAIL + 1)); echo 'FAIL: /tmp/prettier-check.out を作成した' >&2; else PASS=$((PASS + 1)); fi

# 8. dbml-studio も検査する
reset_repo
echo x >>"$REPO/dbml-studio/src/a.ts"; git -C "$REPO" add -A
FAKE_PNPM_RC=1 check $H 2 'git commit -m x'
expect_called "$REPO/dbml-studio|run check" "dbml-studio の検査が実行される"
FAKE_PNPM_RC=0 check $H 0 'git commit -m x'

# 9. 同じコマンド内の git add 分も検査対象(PreToolUse はコマンド全体の実行前に動く)
reset_repo
echo x >>"$REPO/web/a.ts"
FAKE_PNPM_RC=1 check $H 2 'git add web/a.ts && git commit -m x'
FAKE_PNPM_RC=1 check $H 2 'git add -A; git commit -m x'
FAKE_PNPM_RC=1 check $H 2 'git add . && git commit -m x'
FAKE_PNPM_RC=1 check $H 2 'git add -u && git commit -m x'
FAKE_PNPM_RC=1 check $H 0 'git add docs/a.md && git commit -m x'
FAKE_PNPM_RC=1 check $H 0 'git commit -m x'
reset_repo
echo x >"$REPO/web/new.ts"
FAKE_PNPM_RC=1 check $H 2 'git add web/new.ts && git commit -m x'
FAKE_PNPM_RC=1 check $H 2 'git add -A && git commit -m x'

# 10. 改名を伴う変更(R)も検査対象
reset_repo
seq 1 40 >"$REPO/web/b.ts"; git -C "$REPO" add web/b.ts; git -C "$REPO" commit -q -m "larger b"
git -C "$REPO" mv web/b.ts web/c.ts
echo "export const c = 1;" >>"$REPO/web/c.ts"; git -C "$REPO" add web/c.ts
git -C "$REPO" status --short | grep -q '^R' || { FAIL=$((FAIL + 1)); echo 'FAIL: 改名が R として検出されていない(テスト前提)' >&2; }
: >"$PNPM_LOG"
FAKE_PNPM_RC=1 check $H 2 'git commit -m x'
expect_called "c.ts" "改名後のファイルが prettier に渡る"

check_fail_closed_without_jq $H

finish
