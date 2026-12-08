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

# プロセス置換・シェルへの here-string / heredoc 経由
check $H 2 'cat <(git commit --no-verify -m x)'
check $H 2 'bash <<<"git commit --no-verify -m x"'
check $H 2 $'bash <<EOF\ngit commit -n -m x\nEOF'
check $H 0 $'cat <<EOF\ngit commit --no-verify -m x\nEOF'
check $H 0 'cat <(echo hi)'

# パイプ入力・ANSI-C クォートの展開後の内容
check $H 2 $'printf \'git commit --no-verify -m x\\n\' | sh'
check $H 2 "git commit \$'--no-verify' -m x"
check $H 2 "bash <<< \$'git commit -n -m x'"
check $H 0 "git commit -m \$'fix -n handling'"

# 桁の足りない ANSI-C エスケープ・$'\n' の後ろのコマンド・echo -e
check $H 2 $'IFS=$\'\\0\' read -r x < f; git commit --no-verify -m x'
check $H 2 $'echo $\'\\x4\' ; git commit -n -m x'
check $H 2 $'bash -c $\'echo a\\ngit commit --no-verify -m x\''
check $H 2 $'echo -e \'git commit --no-verify -m x\' | bash'
check $H 0 $'echo $\'\\0\' ; git commit -m x'

# 前段が空トークンだけのパイプでパーサが異常終了(fail-open)しない
check $H 2 $'\'\' | bash; git commit -n -m x'
check $H 2 $'"" | sh; git commit --no-verify -m x'

check_fail_closed_without_jq $H

run_hook_raw $H 'not json'
expect_rc 2 "$H: 不正 JSON は rc=2"

finish
