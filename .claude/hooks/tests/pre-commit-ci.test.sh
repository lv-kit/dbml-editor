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

# 11. 入力 JSON の cwd を基準にする(セッションの cwd が web/ のとき cd ../dbml-studio が解決できる)
reset_repo
echo x >>"$REPO/dbml-studio/src/a.ts"
HOOK_CWD="$REPO/web" FAKE_PNPM_RC=1 check $H 2 'cd ../dbml-studio && git commit -a -m x'
expect_called "$REPO/dbml-studio|run check" "cwd 基準で dbml-studio が検査される"
reset_repo
echo x >>"$REPO/web/a.ts"
HOOK_CWD="$REPO/web" FAKE_PNPM_RC=1 check $H 2 'git commit -a -m x'
HOOK_CWD="$REPO/web" FAKE_PNPM_RC=1 check $H 2 'git add a.ts && git commit -m x'

# 12. git stage / git add -f(無視ファイル) / --pathspec-from-file
reset_repo
echo x >>"$REPO/web/a.ts"
FAKE_PNPM_RC=1 check $H 2 'git stage web/a.ts && git commit -m x'
reset_repo
printf 'web/ignored.ts\n' >"$REPO/.gitignore"
echo x >"$REPO/web/ignored.ts"
FAKE_PNPM_RC=1 check $H 2 'git add -f web/ignored.ts && git commit -m x'
FAKE_PNPM_RC=1 check $H 0 'git add web/ignored.ts && git commit -m x'
rm -f "$REPO/.gitignore" "$REPO/web/ignored.ts"
reset_repo
echo x >>"$REPO/web/a.ts"
printf 'web/a.ts\n' >"$WORK/list.txt"
FAKE_PNPM_RC=1 check $H 2 "git add --pathspec-from-file=$WORK/list.txt && git commit -m x"
FAKE_PNPM_RC=1 check $H 2 "git add --pathspec-from-file $WORK/list.txt && git commit -m x"
reset_repo
echo x >>"$REPO/web/b.ts"
printf 'web/b.ts\n' >"$WORK/list2.txt"
FAKE_PNPM_RC=1 check $H 2 "git commit --pathspec-from-file=$WORK/list2.txt -m x"

# 12b. 標準入力 / 引用符付きの --pathspec-from-file は、読めない・解釈できないので追跡済みの変更すべてを対象にする
reset_repo
echo x >>"$REPO/web/a.ts"
FAKE_PNPM_RC=1 check $H 2 'echo web/a.ts | git commit --pathspec-from-file=- -m x'
FAKE_PNPM_RC=1 check $H 2 $'git commit --pathspec-from-file=- -m x <<EOF\nweb/a.ts\nEOF'
FAKE_PNPM_RC=1 check $H 2 'git commit --pathspec-from-file=/dev/stdin -m x <<< web/a.ts'
FAKE_PNPM_RC=1 check $H 2 'echo web/a.ts | git add --pathspec-from-file=- && git commit -m x'
printf '"web/a.ts"\n' >"$WORK/quoted.txt"
FAKE_PNPM_RC=1 check $H 2 "git commit --pathspec-from-file=$WORK/quoted.txt -m x"
FAKE_PNPM_RC=1 check $H 2 "git commit --pathspec-from-file=$WORK/not-exist.txt -m x"

# 12c. C スタイルのエスケープ付きエントリ、プロセス置換、値が空の --pathspec-from-file
reset_repo
printf 'x\n' >"$REPO/web/$(printf '\303\251').ts"
git -C "$REPO" add -A; git -C "$REPO" commit -q -m "add e-acute"
echo y >>"$REPO/web/$(printf '\303\251').ts"
printf '"web/\\303\\251.ts"\n' >"$WORK/escaped.txt"
: >"$PNPM_LOG"
FAKE_PNPM_RC=1 check $H 2 "git commit --pathspec-from-file=$WORK/escaped.txt -m x"
expect_called "$(printf '\303\251').ts" "エスケープされたパスが復元されて prettier に渡る"
reset_repo
echo x >>"$REPO/web/a.ts"
FAKE_PNPM_RC=1 check $H 2 'git commit --pathspec-from-file=<(echo web/a.ts) -m x'
FAKE_PNPM_RC=1 check $H 2 'git commit --pathspec-from-file= -m x'

# 12d. FIFO など読み込みがブロックするファイルを --pathspec-from-file に渡しても、ハングせず追跡済みの変更すべてを検査する
reset_repo
echo x >>"$REPO/web/a.ts"
mkfifo "$WORK/fifo"
FAKE_PNPM_RC=1 check_within $H 2 "git commit --pathspec-from-file=$WORK/fifo -m x" 3
FAKE_PNPM_RC=1 check_within $H 2 "git add --pathspec-from-file=$WORK/fifo && git commit -m x" 3

# 13. git add だけ(commit なし)では検査も取得失敗のブロックもしない
reset_repo
FAKE_PNPM_RC=1 check $H 0 'git add /etc/passwd'
FAKE_PNPM_RC=1 check $H 0 'git add -A'
expect_not_called "." "commit の無い git add では pnpm を呼ばない"

# 14. 予期しない異常終了(mktemp 失敗など)は rc=2 に変換する(fail-closed)
CRASH_BIN="$WORK/crash-bin"
mkdir -p "$CRASH_BIN"
printf '#!/bin/bash\nexit 1\n' >"$CRASH_BIN/mktemp"
chmod +x "$CRASH_BIN/mktemp"
reset_repo
echo x >>"$REPO/web/a.ts"; git -C "$REPO" add web/a.ts
PATH="$CRASH_BIN:$PATH" check $H 2 'git commit -m x'

check_fail_closed_without_jq $H

finish
