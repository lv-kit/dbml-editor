#!/bin/bash
# block-no-verify: 引用符の中身を除いた上で、git の呼び出し 1 つごとに正規表現で判定する(迂回は追わない設計)
source "$(dirname "$0")/helpers.sh"
H=block-no-verify

# 止める
check $H 2 'git commit --no-verify -m x'
check $H 2 'git commit -m x --no-verify'
check $H 2 'git commit --no-ve -m x'
check $H 2 'git commit -nm x'
check $H 2 'git commit -n -m x'
check $H 2 'git commit -anm x'
check $H 2 'git -c user.name=a commit --no-verify'
check $H 2 'git -C . commit --no-verify'
check $H 2 'git push --no-verify origin x'
check $H 2 'git merge --no-verify x'
check $H 2 'git rebase --no-verify main'
check $H 2 'git status && git commit -n -m x'
check $H 2 'git add . ; git commit --no-verify'
check $H 2 'git add . | git commit -n'
check $H 2 'git -c core.hooksPath=/dev/null commit -m x'
check $H 2 'git -c core.hookspath=/tmp commit -m x'
check $H 2 'git config core.hooksPath /dev/null'
check $H 2 'git config --global core.hooksPath /dev/null'
check $H 2 'GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git commit -m x'
check $H 2 'GIT_CONFIG_PARAMETERS="core.hookspath=/dev/null" git commit -m x'
check $H 2 $'git commit --no-verify -m x\ngit status'

# 止めない
check $H 0 'git commit -m "fix -n handling"'
check $H 0 "git commit -m 'msg --no-verify in text'"
check $H 0 'git push -n origin x'
check $H 0 'git commit -m x && head -n 3 f'
check $H 0 'git commit -m x'
check $H 0 'git commit -am x'
check $H 0 'git commit --amend --no-edit'
check $H 0 'git status'
check $H 0 'ls -n'
check $H 0 'echo --no-verify'
check $H 0 'npm run test -- --no-verify'
check $H 0 'git config user.name x'
check $H 0 'git config --get core.hooksPath'
check $H 0 'git log -n 3'
check $H 0 'git diff -n'

# レビュー指摘: hooksPath を戻す・差し替える直接の形
check $H 2 'git config --unset core.hooksPath && git commit -m x'
check $H 2 'git config --unset-all core.hooksPath'
check $H 2 'git config --global --unset core.hooksPath'
check $H 2 'git --config-env=core.hooksPath=HOME commit -m x'
check $H 2 'git --config-env core.hooksPath=HOME commit -m x'
check $H 2 'git config core.hooksPath .git/hooks'
check $H 0 'git config core.hooksPath'
check $H 0 'git config --type=path core.hooksPath'
check $H 0 'git config --get core.hooksPath'
check $H 0 'git commit --no-verbose'
check $H 2 'git commit --no-verify=1 -m x'

# 2周目の指摘: 値が get / list の設定、セクション単位の削除・改名
check $H 2 'git config core.hooksPath get'
check $H 2 'git config core.hooksPath list'
check $H 2 'git config --global core.hooksPath get'
check $H 2 'git config --remove-section core'
check $H 2 'git config --global --remove-section core'
check $H 2 'git config --rename-section core old'
check $H 0 'git config --remove-section user'
check $H 0 'git config get core.hooksPath'
check $H 0 'git config --get core.hooksPath'

# 3周目の指摘: サブコマンド形式のセクション削除、名前の後ろに書いた読み取りオプション
check $H 2 'git config remove-section core'
check $H 2 'git config --global rename-section core old'
check $H 0 'git config remove-section user'
check $H 2 'git config core.hooksPath --get'
check $H 2 'git config core.hooksPath -l'
check $H 2 'git config core.hooksPath x --get'
check $H 2 'git config --global core.hooksPath --list'
check $H 2 'git config --get core.hooksPath x'
check $H 0 'git config --list core.hooksPath'
# 4周目の指摘: 末尾の語 config、場所指定オプションを挟んだセクション削除、許可する形の限定
check $H 2 'git config core.hooksPath /dev/null config'
check $H 2 'git config core.hooksPath config'
check $H 2 'git config --global core.hooksPath config'
check $H 2 'git config --remove-section --global core'
check $H 2 'git config --rename-section --global core x'
check $H 2 'git config remove-section --global core'
check $H 2 'git config rename-section --local core x'
check $H 0 'git config remove-section --global user'
check $H 2 'git config --comment --get core.hooksPath /dev/null'
check $H 2 'git config --file x core.hooksPath y'
check $H 0 'git config --global --get core.hooksPath'
check $H 0 'git config --local --show-origin --get core.hooksPath'
check $H 0 'git config --type=path --get core.hooksPath'
check $H 0 'git config --get --worktree core.hooksPath'
check $H 0 'git config -z --get core.hooksPath'
check $H 0 'git -C /tmp/configs config --get core.hooksPath'
check $H 2 'git -C /tmp/configs config core.hooksPath /dev/null'
check $H 0 'git -C /tmp/configs config core.hooksPath'

check_fail_closed_without_jq $H
run_hook_raw $H 'not json'
expect_rc 2 "$H: 不正 JSON は rc=2"
finish
