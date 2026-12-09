#!/bin/bash
# block-force-push: 保護ブランチ(main / master / develop)への force push を正規表現で止める
source "$(dirname "$0")/helpers.sh"
H=block-force-push

REPO=$(mktemp -d)
make_repo "$REPO/on-main" main
make_repo "$REPO/on-feature" feature/x
trap 'rm -rf "$REPO"' EXIT

# 止める(ブランチ名が保護ブランチ)
check $H 2 'git push -f origin main'
check $H 2 'git push --force origin main'
check $H 2 'git push --force-with-lease origin main'
check $H 2 'git push -uf origin main'
check $H 2 'git push origin +main'
check $H 2 'git push origin +HEAD:main'
check $H 2 'git push origin HEAD:refs/heads/main --force'
check $H 2 'git push origin feature:main -f'
check $H 2 'git push -f origin master'
check $H 2 'git push -f origin develop'
check $H 2 'git push --mirror origin'
check $H 2 'git push origin --delete main'
check $H 2 'git push origin :main'
check $H 2 'git -C x push --force origin main'
check $H 2 'git status && git push -f origin main'
check $H 2 'git push origin heads/main -f'

# 止めない
check $H 0 'git push origin main'
check $H 0 'git push -f origin feature/main'
check $H 0 'git push --force-with-lease origin feature/x'
check $H 0 'git push -u origin claude/topic'
check $H 0 'git push origin +feature/x'
check $H 0 'git push -n origin main'
check $H 0 'git pull --force origin main'
check $H 0 'git status'
check $H 0 "git commit -m 'git push -f origin main'"
check $H 0 'echo "git push -f origin main"'

# 現在のブランチが保護ブランチで、ブランチ名を省略した force push は止める
HOOK_CWD="$REPO/on-main" check $H 2 'git push -f'
HOOK_CWD="$REPO/on-main" check $H 2 'git push --force origin'
HOOK_CWD="$REPO/on-feature" check $H 0 'git push -f'
HOOK_CWD="$REPO/on-feature" check $H 0 'git push --force origin'

# レビュー指摘: HEAD / @ 指定、--all、push オプションの値
HOOK_CWD="$REPO/on-main" check $H 2 'git push -f origin HEAD'
HOOK_CWD="$REPO/on-main" check $H 2 'git push --force-with-lease origin HEAD'
HOOK_CWD="$REPO/on-main" check $H 2 'git push origin +HEAD'
HOOK_CWD="$REPO/on-main" check $H 2 'git push -f origin @'
HOOK_CWD="$REPO/on-main" check $H 2 'git push -o ci.skip -f origin'
HOOK_CWD="$REPO/on-feature" check $H 0 'git push -f origin HEAD'
HOOK_CWD="$REPO/on-feature" check $H 0 'git push -o ci.skip -f origin'
HOOK_CWD="$REPO/on-feature" check $H 2 'git push --all -f origin'
HOOK_CWD="$REPO/on-feature" check $H 2 'git push --force --all origin'
HOOK_CWD="$REPO/on-feature" check $H 2 'git push --branches --force origin'
HOOK_CWD="$REPO/on-feature" check $H 0 'git push --all origin'

# 2周目の指摘: 結合した -o、matching refspec、ワイルドカード refspec
HOOK_CWD="$REPO/on-main" check $H 2 'git push -fo ci.skip origin'
HOOK_CWD="$REPO/on-main" check $H 2 'git push -uo ci.skip -f origin'
HOOK_CWD="$REPO/on-feature" check $H 0 'git push -fo ci.skip origin'
HOOK_CWD="$REPO/on-feature" check $H 2 'git push -f origin :'
HOOK_CWD="$REPO/on-feature" check $H 2 'git push origin +:'
HOOK_CWD="$REPO/on-feature" check $H 2 'git push -f origin refs/heads/*'
HOOK_CWD="$REPO/on-feature" check $H 2 'git push origin +refs/heads/*:refs/heads/*'
HOOK_CWD="$REPO/on-feature" check $H 0 'git push origin feature/x'
HOOK_CWD="$REPO/on-feature" check $H 0 'git push origin refs/heads/*'

# 3周目の指摘: 値を取る push のオプション(--receive-pack / --exec / --repo)の値は refspec ではない
HOOK_CWD="$REPO/on-main" check $H 2 'git push -f --receive-pack git-receive-pack origin'
HOOK_CWD="$REPO/on-main" check $H 2 'git push -f --exec x origin'
HOOK_CWD="$REPO/on-main" check $H 2 'git push -f --repo origin origin'
HOOK_CWD="$REPO/on-feature" check $H 0 'git push -f --receive-pack git-receive-pack origin'
HOOK_CWD="$REPO/on-feature" check $H 2 'git push -f origin HEAD:refs/heads/*'
HOOK_CWD="$REPO/on-feature" check $H 2 'git push -fu origin :'
HOOK_CWD="$REPO/on-feature" check $H 0 'git push origin :feature'

# 5周目: バックスラッシュ付き・大文字の git
check $H 2 '\git push -f origin main'
check $H 2 'GIT push -f origin main'
check $H 2 'sudo -u git git push -f origin main'

# 6周目: バックスラッシュと行継続
check $H 2 $'git push \\\n  -f origin main'
check $H 2 'git push \-f origin main'
check $H 2 'git push -f origin ma\in'
check $H 2 'git \push -f origin main'
check $H 0 $'git push \\\n  -u origin feature/x'

# 7周目
check $H 2 $'echo a\\\\\ngit push -f origin main'
check $H 2 $'echo a\\\\\\\\\ngit push -f origin main'
check $H 2 $'echo a\\\\\\\n  git push -f origin main'
check $H 0 $'echo a\\\\\\\ngit status'

check_fail_closed_without_jq $H
run_hook_raw $H 'not json'
expect_rc 2 "$H: 不正 JSON は rc=2"
finish
