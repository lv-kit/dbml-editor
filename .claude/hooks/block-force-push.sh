#!/bin/bash
# PreToolUse/Bash: 保護ブランチ(main / master)への force push・削除をブロックする
# 判定: force 系フラグ(-f, --force, --force-with-lease, 結合フラグ -uf)、refspec の先頭 +、
#       refs/heads/<保護ブランチ>、HEAD / 省略時の現在ブランチ、--all / --mirror / --delete / :<branch>。
# git のグローバルオプション(-C, -c)や && ; | / bash -c 経由も、コマンドをトークン分割して判定する。
set -euo pipefail
LC_ALL=C
export LC_ALL

PROTECTED_BRANCHES="main master"

HOOK_DIR="${BASH_SOURCE[0]%/*}"
# shellcheck source=lib/fail-closed.sh
source "$HOOK_DIR/lib/fail-closed.sh"
# shellcheck source=lib/git-command.sh
source "$HOOK_DIR/lib/git-command.sh"

hook_require_jq block-force-push
INPUT=$(cat)
CMD=$(hook_input_field block-force-push "$INPUT" '.tool_input.command // empty')
[ -z "$CMD" ] && exit 0

is_protected() {
  case " $PROTECTED_BRANCHES " in
    *" $1 "*) return 0 ;;
  esac
  return 1
}

current_branch() { # <作業ディレクトリ>
  git -C "$1" symbolic-ref --short -q HEAD 2>/dev/null || true
}

block() {
  echo "[ブロック] 保護ブランチ ($PROTECTED_BRANCHES) への force push / 削除は禁止です: $1" >&2
  echo "作業ブランチ (<tool>/<topic>) へ push し、PR 経由で反映してください（正本: .claude/rules/common/git-workflow.md）。" >&2
  exit 2
}

# 長いオプションの省略形か: <入力> <正式名> (git は一意な接頭辞を受け付ける。--fo は --follow-tags と曖昧なので 5 文字以上)
is_abbrev_of() {
  local name="${1%%=*}"
  [ "${#name}" -ge 5 ] && [[ "$2" == "$name"* ]]
}

check_push() { # git_call_fields 済みの GIT_FIELDS を使う
  local dir=${GIT_FIELDS[0]} nfields=${#GIT_FIELDS[@]} idx=2 arg flags i ch
  # 対象リポジトリを特定できない("?")ときは、現在のディレクトリのリポジトリで現在ブランチを調べる
  if [ "$dir" = "?" ]; then dir=.; fi
  local force=0 delete=0 all=0 mirror=0 repo_option=0 after_dashes=0
  local -a positional=() refspecs=()

  while [ "$idx" -lt "$nfields" ]; do
    arg=${GIT_FIELDS[idx]}
    idx=$((idx + 1))
    if [ "$after_dashes" -eq 1 ]; then positional+=("$arg"); continue; fi
    case "$arg" in
      --) after_dashes=1 ;;
      --repo) repo_option=1; idx=$((idx + 1)) ;;
      --repo=*) repo_option=1 ;;
      --receive-pack | --exec | --push-option) idx=$((idx + 1)) ;;
      --*)
        if is_abbrev_of "$arg" --force || is_abbrev_of "$arg" --force-with-lease || is_abbrev_of "$arg" --force-if-includes; then
          force=1
        elif is_abbrev_of "$arg" --delete; then delete=1
        elif is_abbrev_of "$arg" --mirror; then mirror=1
        elif [ "${arg%%=*}" = "--all" ] || [ "${arg%%=*}" = "--branches" ]; then all=1
        fi
        ;;
      -?*)
        flags=${arg#-}
        for ((i = 0; i < ${#flags}; i++)); do
          ch=${flags:i:1}
          case "$ch" in
            f) force=1 ;;
            d) delete=1 ;;
            o) if [ "$i" -eq $((${#flags} - 1)) ]; then idx=$((idx + 1)); fi; break ;;
          esac
        done
        ;;
      *) positional+=("$arg") ;;
    esac
  done

  if [ "$mirror" -eq 1 ]; then block "--mirror は全 ref を上書きします"; fi
  if [ "$force" -eq 1 ] && [ "$all" -eq 1 ]; then block "--all と force の併用"; fi

  if [ "$repo_option" -eq 1 ]; then
    refspecs=(${positional[@]+"${positional[@]}"})
  elif [ "${#positional[@]}" -gt 1 ]; then
    refspecs=("${positional[@]:1}")
  fi

  local branch
  if [ "${#refspecs[@]}" -eq 0 ]; then
    if [ "$force" -eq 1 ]; then
      branch=$(current_branch "$dir")
      if [ -n "$branch" ] && is_protected "$branch"; then block "現在のブランチ '$branch' への force push"; fi
    fi
    return 0
  fi

  local spec forced src dst
  for spec in "${refspecs[@]}"; do
    forced=$force
    if [ "$delete" -eq 1 ]; then forced=1; fi
    case "$spec" in +*) forced=1; spec=${spec#+} ;; esac
    if [[ "$spec" == *:* ]]; then
      src=${spec%%:*}
      dst=${spec#*:}
      if [ -z "$src" ]; then forced=1; fi
    else
      src=$spec
      dst=$spec
    fi
    dst=${dst#refs/}
    dst=${dst#heads/}
    case "$dst" in
      HEAD | @) dst=$(current_branch "$dir") ;;
    esac
    [ "$forced" -eq 1 ] || continue
    case "$dst" in
      *'*'* | *'?'* | *'['*) block "ワイルドカード refspec '$spec' の force push" ;;
    esac
    if [ -n "$dst" ] && is_protected "$dst"; then block "'$dst'"; fi
  done
}

git_calls_collect "$CMD"
for call in ${GIT_CALLS[@]+"${GIT_CALLS[@]}"}; do
  git_call_fields "$call"
  [ "${GIT_FIELDS[1]-}" = push ] || continue
  check_push
done
exit 0
