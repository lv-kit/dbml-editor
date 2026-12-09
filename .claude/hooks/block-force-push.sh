#!/bin/bash
# PreToolUse/Bash: 保護ブランチ(main / master / develop)への force push をブロックする。
#
# 設計: コマンド文字列を解釈して迂回を追わない。引用符の中身を除き、; & | と改行で区切った
# git push の呼び出し 1 つごとに、正規表現で判定するだけにする。次の迂回は止められない(既知の限界)。
#   bash -c "git push -f origin main"、変数経由の引数、別名(alias)など
# 実行時の防御は .githooks/pre-push と GitHub の branch protection が担う。
set -euo pipefail
LC_ALL=C
export LC_ALL

HOOK_DIR="${BASH_SOURCE[0]%/*}"
# shellcheck source=lib/fail-closed.sh
source "$HOOK_DIR/lib/fail-closed.sh"

hook_require_jq block-force-push
INPUT=$(cat)
CMD=$(hook_input_field block-force-push "$INPUT" '.tool_input.command // empty')
[ -z "$CMD" ] && exit 0

PROTECTED='(main|master|develop)'

block() { # <理由>
  echo "[ブロック] $1" >&2
  echo "保護ブランチ(main / master / develop)への force push は禁止です。作業ブランチへ push し、PR 経由で反映してください。" >&2
  exit 2
}

# 正規化: まず \\(エスケープしたバックスラッシュの組)を除く(偶数個で終わる行の次の行は、行継続ではなく別のコマンド)。
# 次に、行継続(バックスラッシュ + 改行)は行をつなぐ。残ったバックスラッシュは、シェルが取り除くので除く
# (git \config や core.hooks\Path は、git には config / core.hooksPath として届く)。改行は \001 に一度置き換える
CMD_JOINED=$(printf '%s' "$CMD" | tr '\n' '\001' | sed -E $'s/\\\\\\\\//g; s/\\\\\001//g')
STRIPPED=$(printf '%s' "$CMD_JOINED" | sed -E "s/'[^']*'//g; s/\"[^\"]*\"//g" | tr -d '\\' | tr '\001' ';')

BASE_DIR=$(hook_input_field block-force-push "$INPUT" '.cwd // empty')
if [ -z "$BASE_DIR" ] || [ ! -d "$BASE_DIR" ]; then BASE_DIR=${CLAUDE_PROJECT_DIR:-.}; fi

while IFS= read -r seg; do
  printf '%s' "$seg" | grep -Eiq '(^|[[:space:]/\\])git([[:space:]]|$)' || continue
  printf '%s' "$seg" | grep -Eq '[[:space:]]push([[:space:]]|$)' || continue
  # dry-run は何も変更しない
  if printf '%s' "$seg" | grep -Eq '[[:space:]](-n|--dry-run)([[:space:]]|$)'; then continue; fi

  # --mirror は全 ref を上書きする
  if printf '%s' "$seg" | grep -Eq '[[:space:]]--mirror([[:space:]]|$)'; then
    block "git push --mirror は禁止です。"
  fi

  # force の指定: --force / --force-with-lease / -f(-uf のような結合も)
  forced=0
  if printf '%s' "$seg" | grep -Eq '[[:space:]](--force(-with-lease|-if-includes)?(=[^[:space:]]*)?|-[A-Za-eg-z]*f[A-Za-z]*)([[:space:]]|$)'; then forced=1; fi

  # --all / --branches の force は、ローカルの保護ブランチでリモートを上書きし得るので止める
  if [ "$forced" -eq 1 ] && printf '%s' "$seg" | grep -Eq '[[:space:]](--all|--branches)([[:space:]]|$)'; then
    block "git push --all / --branches の force は禁止です。"
  fi

  # push オプションの値(-o ci.skip / --push-option x)は、refspec ではないので除く
  # (-fo X / -uo X のように、他の短いオプションと結合した -o も含む)
  seg=$(printf '%s' "$seg" | sed -E 's/[[:space:]](-[A-Za-z]*o|--push-option|--receive-pack|--exec|--repo)[[:space:]]+[^[:space:]]+/ /g')

  # matching refspec(`:`)とワイルドカード refspec(`refs/heads/*`)の force は、ローカルの保護ブランチで
  # リモートを上書きし得るので、--all と同じく止める
  if { [ "$forced" -eq 1 ] || printf '%s' "$seg" | grep -Eq '(^|[[:space:]])\+'; } &&
    printf '%s' "$seg" | grep -Eq '(^|[[:space:]+])(:|[^[:space:]]*\*[^[:space:]]*)([[:space:]]|$)'; then
    block "matching / ワイルドカード refspec の force push は禁止です。"
  fi

  # 保護ブランチの名前が refspec に現れる: main / +main / HEAD:main / refs/heads/main / heads/main / :main
  # feature/main のように、前に別のパス要素が付くものは対象外
  names=0
  if printf '%s' "$seg" | grep -Eq "(^|[[:space:]:+])((refs/)?heads/)?${PROTECTED}([[:space:]]|\$)"; then names=1; fi

  # +refspec(force の意味)
  plus=0
  if printf '%s' "$seg" | grep -Eq '(^|[[:space:]])\+[^[:space:]]+'; then plus=1; fi

  # 保護ブランチの削除(--delete main / :main)
  if [ "$names" -eq 1 ] && printf '%s' "$seg" | grep -Eq "(--delete|[[:space:]]-d)([[:space:]]|\$)|(^|[[:space:]]):((refs/)?heads/)?${PROTECTED}([[:space:]]|\$)"; then
    block "保護ブランチの削除は禁止です。"
  fi

  if { [ "$forced" -eq 1 ] || [ "$plus" -eq 1 ]; } && [ "$names" -eq 1 ]; then
    block "保護ブランチへの force push は禁止です。"
  fi

  # ブランチ名を省略した force push は、現在のブランチが保護ブランチなら止める
  # (push の後ろの、-で始まらない語がリモート名だけのとき。ブランチを明示していれば、そのブランチで判定する)
  positional=$(printf '%s' "${seg#*push}" | tr -s '[:space:]' '\n' | { grep -Ev '^(-.*)?$' || true; } | wc -l | tr -d ' ')
  # HEAD / @ は現在のブランチを指す
  head_ref=0
  if printf '%s' "$seg" | grep -Eq '(^|[[:space:]+])(HEAD|@)([[:space:]]|$)'; then head_ref=1; fi
  if { [ "$forced" -eq 1 ] || [ "$plus" -eq 1 ]; } && [ "$names" -eq 0 ] && { [ "$positional" -le 1 ] || [ "$head_ref" -eq 1 ]; }; then
    current=$(git -C "$BASE_DIR" branch --show-current 2>/dev/null || true)
    case "$current" in
      main | master | develop) block "現在のブランチ($current)への force push は禁止です。" ;;
    esac
  fi
done < <(printf '%s\n' "$STRIPPED" | tr ';&|' '\n\n\n')

exit 0
