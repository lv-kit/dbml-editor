#!/bin/bash
source "$(dirname "$0")/helpers.sh"
H=block-no-verify

# 誤ブロックしない
check $H 0 'git commit -m "fix -n handling"'
check $H 0 'git push -n origin x'
check $H 0 'git commit -m x && head -n 3 f'
check $H 0 'git commit -m "msg --no-verify in text"'
check $H 0 'git commit -m -n'
check $H 0 'git status'
check $H 0 'ls -n'
check $H 0 'git log -n 3'
check $H 0 'echo git commit --no-verify'

# ブロックする
check $H 2 'git commit --no-verify -m x'
check $H 2 'git commit -n -m x'
check $H 2 'git commit -nm x'
check $H 2 'git commit -anm x'
check $H 2 'git push --no-verify origin x'
check $H 2 'git -c user.name=a commit --no-verify'
check $H 2 'git -C . commit --no-verify'
check $H 2 'git -C sub -c a=b commit -n'
check $H 2 'git --no-pager commit -n'
check $H 2 'git add . && git commit --no-verify -m x'
check $H 2 'git commit -m x; git push --no-verify'
check $H 2 'bash -c "git commit --no-verify -m x"'
check $H 2 'FOO=1 git commit --no-verify'
check $H 2 'git commit --no-ver -m x'
check $H 2 'git -c core.hooksPath=/dev/null commit -m x'
check $H 2 'git "commit" "--no-verify"'

check_fail_closed_without_jq $H

run_hook_raw $H 'not json'
expect_rc 2 "$H: 不正 JSON は rc=2"

finish
