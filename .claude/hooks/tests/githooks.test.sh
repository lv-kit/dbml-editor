#!/bin/bash
# .githooks/pre-commit と .githooks/pre-push を、一時リポジトリで実際の git 経由で検証する
source "$(dirname "$0")/helpers.sh"
ROOT=$(cd "$HOOKS_DIR/../.." && pwd)
GITHOOKS=$ROOT/.githooks

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# 偽の pnpm: 呼び出しを記録し、FAKE_PNPM_RC を終了コードにする
mkdir -p "$TMP/bin"
cat > "$TMP/bin/pnpm" <<'PNPM'
#!/bin/bash
printf '%s|%s\n' "$PWD" "$*" >> "$FAKE_PNPM_LOG"
exit "${FAKE_PNPM_RC:-0}"
PNPM
chmod +x "$TMP/bin/pnpm"
export PATH="$TMP/bin:$PATH" FAKE_PNPM_LOG="$TMP/pnpm.log"

new_repo() { # <名前>: .githooks を hooksPath に固定した一時リポジトリを作る
  local dir="$TMP/$1"
  make_repo "$dir" main
  mkdir -p "$dir/web" "$dir/dbml-studio" "$dir/docs"
  cp -r "$GITHOOKS" "$dir/.githooks"
  git -C "$dir" config core.hooksPath .githooks
  git -C "$dir" config user.name t
  git -C "$dir" config user.email t@example.invalid
  printf '%s' "$dir"
}

try_commit() { # <リポジトリ> <FAKE_PNPM_RC> <期待 rc> <説明>
  : > "$FAKE_PNPM_LOG"
  git -C "$1" commit -q -m x >/dev/null 2>&1
  local rc=$?
  HOOK_RC=$rc
  if [ "$3" = 0 ] && [ "$rc" = 0 ]; then PASS=$((PASS + 1))
  elif [ "$3" != 0 ] && [ "$rc" != 0 ]; then PASS=$((PASS + 1))
  else FAIL=$((FAIL + 1)); printf 'FAIL: %s (期待 rc=%s, 実際 rc=%s)\n' "$4" "$3" "$rc" >&2; fi
}

# --- pre-commit ---
R=$(new_repo c1)
echo a > "$R/docs/a.md"; git -C "$R" add -A
FAKE_PNPM_RC=1 try_commit "$R" 1 0 "web / dbml-studio の変更が無ければ検査せず通す"
[ ! -s "$FAKE_PNPM_LOG" ] && PASS=$((PASS + 1)) || { FAIL=$((FAIL + 1)); echo "FAIL: docs のみで pnpm を呼んだ" >&2; }

R=$(new_repo c2)
echo 'a' > "$R/web/a.ts"; git -C "$R" add -A
FAKE_PNPM_RC=0 try_commit "$R" 0 0 "web の変更で prettier --check が通れば成功"
grep -q 'prettier --check' "$FAKE_PNPM_LOG" && grep -q '/web|exec prettier --check ./a.ts' "$FAKE_PNPM_LOG" && PASS=$((PASS + 1)) || { FAIL=$((FAIL + 1)); echo "FAIL: web/a.ts を prettier --check に渡していない" >&2; }

R=$(new_repo c3)
echo 'a' > "$R/web/a.ts"; git -C "$R" add -A
FAKE_PNPM_RC=1 try_commit "$R" 1 1 "web の検査が失敗したらコミットを止める"

R=$(new_repo c4)
echo 'a' > "$R/dbml-studio/b.ts"; git -C "$R" add -A
FAKE_PNPM_RC=0 try_commit "$R" 0 0 "dbml-studio の変更で pnpm run check が通れば成功"
grep -q 'run check' "$FAKE_PNPM_LOG" && PASS=$((PASS + 1)) || { FAIL=$((FAIL + 1)); echo "FAIL: dbml-studio で pnpm run check を呼んでいない" >&2; }

R=$(new_repo c5)
echo 'a' > "$R/dbml-studio/b.ts"; git -C "$R" add -A
FAKE_PNPM_RC=1 try_commit "$R" 1 1 "dbml-studio の検査が失敗したらコミットを止める"

# 日本語・空白を含むパス(-z で渡している)
R=$(new_repo c6)
echo 'a' > "$R/web/日本 語.ts"; git -C "$R" add -A
FAKE_PNPM_RC=0 try_commit "$R" 0 0 "非 ASCII・空白のパスでも検査できる"
grep -q '日本 語.ts' "$FAKE_PNPM_LOG" && PASS=$((PASS + 1)) || { FAIL=$((FAIL + 1)); echo "FAIL: 非 ASCII パスを渡していない" >&2; }

# 削除だけのコミットは、検査対象のファイルが無いので通す
R=$(new_repo c7)
echo a > "$R/web/a.ts"; git -C "$R" add -A; git -C "$R" -c core.hooksPath=/dev/null commit -q -m seed
git -C "$R" rm -q web/a.ts
FAKE_PNPM_RC=1 try_commit "$R" 1 0 "削除だけなら web の検査を呼ばない"

# レビュー指摘: prettier が解析できない拡張子は渡さない
R=$(new_repo c8)
mkdir -p "$R/web/migrations"
echo 'select 1;' > "$R/web/migrations/0007_x.sql"; echo 'x' > "$R/web/Dockerfile"; echo 'a' > "$R/web/b.ts"
git -C "$R" add -A
FAKE_PNPM_RC=0 try_commit "$R" 0 0 "拡張子が対象外のファイルがあっても通る"
if grep -q 'sql\|Dockerfile' "$FAKE_PNPM_LOG"; then FAIL=$((FAIL + 1)); echo "FAIL: .sql / Dockerfile を prettier に渡した" >&2; else PASS=$((PASS + 1)); fi
grep -q 'b.ts' "$FAKE_PNPM_LOG" && PASS=$((PASS + 1)) || { FAIL=$((FAIL + 1)); echo "FAIL: b.ts を prettier に渡していない" >&2; }

R=$(new_repo c9)
mkdir -p "$R/web"
echo 'a' > "$R/web/Dockerfile"
git -C "$R" add -A
FAKE_PNPM_RC=1 try_commit "$R" 1 0 "対象の拡張子が無ければ prettier を呼ばない(失敗する pnpm でも通る)"

# 先頭が - のファイル名は、オプションとして渡さない
R=$(new_repo c10)
echo 'a' > "$R/web/--help.ts"
git -C "$R" add -A
FAKE_PNPM_RC=0 try_commit "$R" 0 0 "先頭が - のファイル名でもコミットできる"
grep -q -- '--check ./--help.ts' "$FAKE_PNPM_LOG" && PASS=$((PASS + 1)) || { FAIL=$((FAIL + 1)); echo "FAIL: ./ を前置きしていない" >&2; }

# dbml-studio は、svelte-check の対象外(Rust など)だけの変更では実行しない
R=$(new_repo c11)
mkdir -p "$R/dbml-studio/src-tauri/src"
echo 'fn main(){}' > "$R/dbml-studio/src-tauri/src/main.rs"
git -C "$R" add -A
FAKE_PNPM_RC=1 try_commit "$R" 1 0 "dbml-studio の Rust だけの変更では pnpm run check を呼ばない"

# --- pre-push ---
new_remote() { # <名前>: main を持つ bare リモートと、それを origin にしたクローンを作る
  local bare="$TMP/$1.git" clone="$TMP/$1"
  git init -q --bare -b main "$bare"
  git clone -q "$bare" "$clone" 2>/dev/null
  git -C "$clone" config user.name t; git -C "$clone" config user.email t@example.invalid
  git -C "$clone" commit -q --allow-empty -m init
  git -C "$clone" push -q origin main 2>/dev/null
  cp -r "$GITHOOKS" "$clone/.githooks"
  git -C "$clone" config core.hooksPath .githooks
  printf '%s' "$clone"
}
try_push() { # <リポジトリ> <期待 0|1> <説明> <git push の引数...>
  local repo="$1" want="$2" label="$3"; shift 3
  git -C "$repo" push -q "$@" >/dev/null 2>&1
  local rc=$?
  if { [ "$want" = 0 ] && [ "$rc" = 0 ]; } || { [ "$want" = 1 ] && [ "$rc" != 0 ]; }; then PASS=$((PASS + 1))
  else FAIL=$((FAIL + 1)); printf 'FAIL: %s (期待 %s, rc=%s)\n' "$label" "$want" "$rc" >&2; fi
}

P=$(new_remote p1)
git -C "$P" commit -q --allow-empty -m next
try_push "$P" 0 "main への通常の push(fast-forward)は通す" origin main
git -C "$P" reset -q --hard HEAD~1
git -C "$P" commit -q --allow-empty -m diverge
try_push "$P" 1 "main への force push(non-fast-forward)は止める" -f origin main
try_push "$P" 1 "+refspec の main への push は止める" origin +main
try_push "$P" 1 "main の削除は止める" origin --delete main
git -C "$P" checkout -q -b feature/x
git -C "$P" commit -q --allow-empty -m f1
try_push "$P" 0 "feature ブランチへの push は通す" -u origin feature/x
git -C "$P" reset -q --hard HEAD~1
git -C "$P" commit -q --allow-empty -m f2
try_push "$P" 0 "feature ブランチへの force push は通す" -f origin feature/x
try_push "$P" 1 "feature から main への force push は止める" -f origin feature/x:main

finish
