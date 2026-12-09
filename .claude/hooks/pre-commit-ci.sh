#!/bin/bash
# PreToolUse/Bash: git commit 前に、コミット対象ファイルの検査を実行し、失敗ならブロックする
# 検査: web/ は prettier --check、dbml-studio/ は pnpm run check(svelte-check。prettier 未導入のため)。
# 全量の lint / テストは /ci-all で担保する。
# コミット対象: ステージ済み + (-a / --all なら追跡済みの未ステージ変更) + (git commit <path> の指定パス)
set -euo pipefail
LC_ALL=C
export LC_ALL

HOOK_DIR="${BASH_SOURCE[0]%/*}"
# shellcheck source=lib/fail-closed.sh
source "$HOOK_DIR/lib/fail-closed.sh"
# shellcheck source=lib/git-command.sh
source "$HOOK_DIR/lib/git-command.sh"

hook_require_jq pre-commit-ci
INPUT=$(cat)
CMD=$(hook_input_field pre-commit-ci "$INPUT" '.tool_input.command // empty')
[ -z "$CMD" ] && exit 0

git_calls_collect "$CMD"

# git commit を含まないコマンド(git add 単体など)は検査対象外
has_commit=0
for call in ${GIT_CALLS[@]+"${GIT_CALLS[@]}"}; do
  git_call_fields "$call"
  if [ "${GIT_FIELDS[1]-}" = commit ]; then has_commit=1; fi
done
[ "$has_commit" -eq 1 ] || exit 0

# 相対パス(cd / git -C)は、Bash ツールの作業ディレクトリ(入力 JSON の cwd)を基準に解決する
ROOT="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || echo .)}"
BASE_DIR=$(hook_input_field pre-commit-ci "$INPUT" '.cwd // empty')
if [ -z "$BASE_DIR" ] || [ ! -d "$BASE_DIR" ]; then BASE_DIR=$ROOT; fi
cd "$BASE_DIR" || { echo "[ブロック] 作業ディレクトリ '$BASE_DIR' に移動できないため検査できません。" >&2; exit 2; }

WORKDIR=$(mktemp -d)
HOOK_CLEANUP_DIR=$WORKDIR

# git commit で値を取るオプション(次のトークンは値)
takes_value() {
  case "$1" in
    --message | --file | --author | --date | --reuse-message | --reedit-message | --fixup | --squash | --template | --cleanup | --pathspec-from-file | --trailer)
      return 0 ;;
  esac
  return 1
}

# --pathspec-from-file で指定されたファイルのパスを、pathspec_file_entries に追加する
pathspec_file_entries=()
# 標準入力・通常ファイル以外・読めないファイルは中身を取れないので 1 を返す(呼び出し側は追跡済みの変更すべてを対象にする)
read_pathspec_file() { # <作業ディレクトリ> <ファイル> <nul 0|1>
  local dir="$1" file="$2" nul="$3" entry resolved
  case "$file" in - | /dev/stdin | /dev/fd/* | /proc/*) return 1 ;; esac
  case "$file" in /*) resolved=$file ;; *) resolved="$dir/$file" ;; esac
  [ -f "$resolved" ] && [ -r "$resolved" ] || return 1
  if [ "$nul" -eq 1 ]; then
    while IFS= read -r -d '' entry; do pathspec_file_entries+=("$(unquote_pathspec "$entry")"); done <"$resolved"
  else
    while IFS= read -r entry || [ -n "$entry" ]; do
      if [ -n "$entry" ]; then pathspec_file_entries+=("$(unquote_pathspec "$entry")"); fi
    done <"$resolved"
  fi
}

# 行区切りの pathspec ファイルでは、特殊文字を含むパスが "..." で引用される
unquote_pathspec() { # <エントリ>
  local entry="$1" out
  case "$entry" in
    \"*\")
      entry=${entry#\"}
      entry=${entry%\"}
      # git の C スタイルのエスケープ(\303\251 など)を戻す。% は書式として解釈させない
      entry=${entry//%/%%}
      if printf -v out -- "$entry" 2>/dev/null; then entry=$out; fi
      ;;
  esac
  printf '%s' "$entry"
}

fail() {
  echo "[ブロック] $1" >&2
  exit 2
}

# NUL 区切りのパス一覧を $2 へ追記する(git の出力を quotepath の影響なしで受ける)
git_paths() { # <出力ファイル> <git 引数...>
  local out="$1"
  shift
  git "$@" >>"$out" || fail "コミット対象ファイルの取得に失敗しました(git $*)。"
}

collect_files() { # <作業ディレクトリ> <all 0|1> <pathspec...> : 結果を $WORKDIR/files に NUL 区切りで追記
  local dir="$1" all="$2"
  shift 2
  local list="$WORKDIR/files"
  git_paths "$list" -C "$dir" diff --cached --name-only -z --diff-filter=ACMR
  if [ "$all" -eq 1 ]; then
    git_paths "$list" -C "$dir" diff --name-only -z --diff-filter=ACMR
  fi
  if [ "$#" -gt 0 ]; then
    local base=HEAD
    git -C "$dir" rev-parse -q --verify HEAD >/dev/null 2>&1 || base=$(git -C "$dir" hash-object -t tree /dev/null)
    git_paths "$list" -C "$dir" diff --name-only -z --diff-filter=ACMR "$base" -- "$@"
  fi
}

# 同じコマンド内の git add が追加するファイルを $WORKDIR/added に集める
# (PreToolUse はコマンド全体の実行前に 1 回だけ動くため、add 済みのインデックスはまだ存在しない)
collect_added() { # git_call_fields 済みの GIT_FIELDS を使う
  local dir=${GIT_FIELDS[0]} nfields=${#GIT_FIELDS[@]} idx=2 arg flags i ch entry
  # 対象リポジトリを特定できない("?")ときは、現在のディレクトリのリポジトリを検査する
  if [ "$dir" = "?" ]; then dir=.; fi
  local all=0 tracked_only=0 dry_run=0 force=0 after_dashes=0 top pathspec_file="" pathspec_file_given=0 pathspec_nul=0
  local -a paths=()
  while [ "$idx" -lt "$nfields" ]; do
    arg=${GIT_FIELDS[idx]}
    idx=$((idx + 1))
    if [ "$after_dashes" -eq 1 ]; then paths+=("$arg"); continue; fi
    case "$arg" in
      --) after_dashes=1 ;;
      --all) all=1 ;;
      --update) tracked_only=1; all=1 ;;
      --dry-run) dry_run=1 ;;
      --force) force=1 ;;
      --pathspec-file-nul) pathspec_nul=1 ;;
      --pathspec-from-file=*) pathspec_file=${arg#*=}; pathspec_file_given=1 ;;
      --pathspec-from-file) pathspec_file=${GIT_FIELDS[idx]-}; pathspec_file_given=1; idx=$((idx + 1)) ;;
      --chmod) idx=$((idx + 1)) ;;
      --*) ;;
      -?*)
        flags=${arg#-}
        for ((i = 0; i < ${#flags}; i++)); do
          ch=${flags:i:1}
          case "$ch" in
            A) all=1 ;;
            u) tracked_only=1; all=1 ;;
            n) dry_run=1 ;;
            f) force=1 ;;
          esac
        done
        ;;
      *) paths+=("$arg") ;;
    esac
  done
  [ "$dry_run" -eq 0 ] || return 0
  if [ "$pathspec_file_given" -eq 1 ]; then
    pathspec_file_entries=()
    read_pathspec_file "$dir" "$pathspec_file" "$pathspec_nul" || all=1
    for entry in ${pathspec_file_entries[@]+"${pathspec_file_entries[@]}"}; do paths+=("$entry"); done
  fi
  [ "$all" -eq 1 ] || [ "${#paths[@]}" -gt 0 ] || return 0
  top=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null) || return 0
  # pathspec 無しの -A / -u はリポジトリ全体が対象
  local base=$dir
  if [ "${#paths[@]}" -eq 0 ]; then base=$top; fi
  git_paths "$WORKDIR/added" -C "$base" diff --name-only -z --diff-filter=ACMR -- ${paths[@]+"${paths[@]}"}
  if [ "$tracked_only" -eq 0 ]; then
    git_paths "$WORKDIR/added" -C "$base" ls-files -o --exclude-standard --full-name -z -- ${paths[@]+"${paths[@]}"}
    # git add -f は .gitignore で無視されるファイルも追加する
    if [ "$force" -eq 1 ] && [ "${#paths[@]}" -gt 0 ]; then
      git_paths "$WORKDIR/added" -C "$base" ls-files -o -i --exclude-standard --full-name -z -- "${paths[@]}"
    fi
  fi
}

# <プロジェクト dir 名> <ファイル抽出正規表現> <検査関数名>
run_project_check() {
  local project="$1" pattern="$2" runner="$3" top="$4"
  local -a rel=()
  local path
  while IFS= read -r -d '' path; do
    if [[ "$path" =~ $pattern ]]; then rel+=("./${path#"$project"/}"); fi
  done <"$WORKDIR/files"
  [ "${#rel[@]}" -gt 0 ] || return 0
  local out="$WORKDIR/$project.out"
  if ! (cd "$top/$project" && "$runner" "${rel[@]}") >"$out" 2>&1; then
    echo "[ブロック] $project の検査に失敗しました。コミット前に修正してください:" >&2
    sed 's/^/  /' "$out" >&2
    echo "全量検証: /ci-all（正本: .claude/rules/common/testing.md）" >&2
    exit 2
  fi
}

check_web() { pnpm exec prettier --check "$@"; }
check_studio() { pnpm run check; }

: >"$WORKDIR/added"
for call in ${GIT_CALLS[@]+"${GIT_CALLS[@]}"}; do
  git_call_fields "$call"
  case "${GIT_FIELDS[1]-}" in add | stage) collect_added; continue ;; esac
  [ "${GIT_FIELDS[1]-}" = commit ] || continue

  dir=${GIT_FIELDS[0]}
  if [ "$dir" = "?" ]; then dir=.; fi
  nfields=${#GIT_FIELDS[@]}
  all=0
  after_dashes=0
  pathspec_file=""
  pathspec_file_given=0
  pathspec_nul=0
  pathspecs=()
  idx=2
  while [ "$idx" -lt "$nfields" ]; do
    arg=${GIT_FIELDS[idx]}
    idx=$((idx + 1))
    if [ "$after_dashes" -eq 1 ]; then pathspecs+=("$arg"); continue; fi
    case "$arg" in
      --) after_dashes=1 ;;
      --all) all=1 ;;
      --pathspec-file-nul) pathspec_nul=1 ;;
      --pathspec-from-file=*) pathspec_file=${arg#*=}; pathspec_file_given=1 ;;
      --pathspec-from-file) pathspec_file=${GIT_FIELDS[idx]-}; pathspec_file_given=1; idx=$((idx + 1)) ;;
      --*)
        if [[ "$arg" != *=* ]] && takes_value "$arg"; then idx=$((idx + 1)); fi
        ;;
      -?*)
        flags=${arg#-}
        for ((i = 0; i < ${#flags}; i++)); do
          ch=${flags:i:1}
          case "$ch" in
            a) all=1 ;;
            m | F | C | c | t) if [ "$i" -eq $((${#flags} - 1)) ]; then idx=$((idx + 1)); fi; break ;;
            u | S) break ;;
          esac
        done
        ;;
      *) pathspecs+=("$arg") ;;
    esac
  done

  if [ "$pathspec_file_given" -eq 1 ]; then
    pathspec_file_entries=()
    read_pathspec_file "$dir" "$pathspec_file" "$pathspec_nul" || all=1
    for entry in ${pathspec_file_entries[@]+"${pathspec_file_entries[@]}"}; do pathspecs+=("$entry"); done
  fi

  top=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null) || continue
  : >"$WORKDIR/files"
  collect_files "$dir" "$all" ${pathspecs[@]+"${pathspecs[@]}"}
  cat "$WORKDIR/added" >>"$WORKDIR/files"

  run_project_check web '^web/.*\.(ts|js|svelte|json|css|md)$' check_web "$top"
  run_project_check dbml-studio '^dbml-studio/.*\.(ts|js|svelte)$' check_studio "$top"
done
exit 0
