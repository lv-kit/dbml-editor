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

# 環境変数・git config 経由の hooksPath 上書き
check $H 2 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git commit -m x'
check $H 2 'env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hookspath GIT_CONFIG_VALUE_0=/dev/null git commit -m x'
check $H 2 "GIT_CONFIG_PARAMETERS=\"'core.hooksPath=/dev/null'\" git commit -m x"
check $H 2 'git config core.hooksPath /dev/null && git commit -m x'
check $H 2 'git config --local core.hooksPath /dev/null; git commit -m x'
check $H 2 'git -C sub config core.hooksPath /dev/null && git commit -m x'
check $H 0 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=user.name GIT_CONFIG_VALUE_0=a git commit -m x'
check $H 0 'git config user.name a && git commit -m x'
check $H 0 'git config --get core.hooksPath'
check $H 0 'git config core.hooksPath .githooks'

# 多段パイプ・printf 書式・$"..."・time -p・heredoc の行き先
check $H 2 $'echo "git commit --no-verify -m x" | cat | bash'
check $H 2 $'printf \'git commit -%s -m x\' n | bash'
check $H 2 $'printf \'git commit \\x2dn -m x\' | bash'
check $H 2 $'printf \'%s\\n\' \'git commit -n -m x\' | cat | sh'
check $H 2 'git commit $"--no-verify" -m x'
check $H 2 'bash -c $"git commit -n -m x"'
check $H 2 'time -p git commit --no-verify -m x'
check $H 2 $'>/dev/null <<EOF\nx\nEOF\nbash <<< "git commit -n -m x"'
check $H 0 $'>/dev/null <<EOF\ngit commit -n -m x\nEOF\necho ok | bash'
check $H 2 $'bash <<<\'\'; git commit -n -m x'
check $H 2 $'$\'\' | bash; git commit -n -m x'

# export / declare による GIT_CONFIG_* の代入、git 2.46 以降の git config get/unset/list
check $H 2 'export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null; git commit -m x'
check $H 2 'declare -x GIT_CONFIG_KEY_0=core.hooksPath; git commit -m x'
check $H 2 $'export GIT_CONFIG_PARAMETERS="\'core.hooksPath=/dev/null\'"; git commit -m x'
check $H 2 'typeset -x GIT_CONFIG_KEY_0=core.hookspath && git commit -m x'
check $H 0 'export FOO=1; git commit -m x'
check $H 0 'git config unset core.hooksPath && git commit -m x'
check $H 0 'git config get core.hooksPath && git commit -m x'
check $H 0 'git config list && git commit -m x'
check $H 0 'git config --unset core.hooksPath && git commit -m x'
check $H 2 $'command printf \'git commit -n -m x\' | bash'
check_within $H 2 $'printf \'%50000d\' 1 | bash; git commit -n -m x' 3
check_within $H 2 $'printf \'%*s\\ngit commit -n -m x\\n\' 0x8000000 y | bash' 3
check_within $H 2 $'printf \'%*s\\ngit commit --no-verify -m x\\n\' +9999999 y | bash' 3

# git config の値の位置にある get / list / unset は書き込み
check $H 2 'git config core.hooksPath get && git commit -m x'
check $H 2 'git config core.hooksPath list && git commit -m x'
check $H 2 'git config core.hooksPath unset && git commit -m x'
check $H 2 'git config set core.hooksPath /dev/null && git commit -m x'
check $H 0 'git config get core.hooksPath && git commit -m x'

# git config: --show-origin / --default があっても書き込みは書き込み
check $H 2 'git config core.hooksPath x --show-origin && git commit -m x'
check $H 2 'git config core.hooksPath --default && git commit -m x'
check $H 0 'git config --list --show-origin && git commit -m x'
# 値を取るオプション(-f / --file / --type など)の値は、最初の位置引数と数えない
check $H 0 'git config -f .git/config get core.hooksPath && git commit -m x'
check $H 0 'git config --file .git/config list && git commit -m x'
check $H 2 'git config --type path core.hooksPath x && git commit -m x'
check $H 2 'git config -f .git/config core.hooksPath x && git commit -m x'

# printf の変換エラー・展開できない前段
check $H 2 $'printf \'%*s x\\ngit commit --no-verify -m y\\n\' notanum | bash'
check $H 2 $'printf \'cat <<-EOF\\n\\tx\\n\\tEOF\\ngit commit -n -m x\\n\' | bash'
check $H 2 'command -p git commit --no-verify -m x'
check $H 2 'sudo -E -u root git commit -n -m x'

# git config --fixed-value は真偽フラグ(値を取らない)
check $H 2 'git config --fixed-value core.hooksPath /dev/null x && git commit -m x'

# シェルが標準入力・パイプから読む形
check $H 2 $'echo \'git commit --no-verify -m x\' | bash /dev/stdin'
check $H 2 $'echo \'git commit --no-verify -m x\' | bash -s arg'
check $H 2 $'bash --rcfile /dev/null <<< \'git commit -n -m x\''
check $H 2 $'echo \'git commit --no-verify -m x\' | bash -c bash'
check $H 2 $'(echo \'git commit -n -m x\'; echo hi) | bash'
check $H 2 'sudo -Eu root git commit -n -m x'
check $H 2 $'env -S \'git commit --no-verify -m x\''

# H1 / H3 / H5(block-no-verify 側)
check $H 0 $'git log | bash -c \'grep hash\''
check $H 0 $'git log | sh -c \'grep -c finish\''
check $H 2 $'(echo \'git commit -n -m x\'; echo hi) 2>&1 | bash'
check $H 2 $'(echo \'git commit -n -m x\'; echo hi) >/dev/stdout | sh'
check $H 2 'exec -ca foo git commit -n -m x'

# 変数展開・コマンド置換・xargs・別シェル経由(block-no-verify 側)
check $H 2 $'X=\'git commit -n -m x\'; echo "$X" | bash'
check $H 2 $'echo \'git commit --no-verify -m x\' | bash -c \'$(head -1)\''
check $H 2 $'echo \'commit --no-verify -m x\' | xargs git'
check $H 2 $'echo \'git commit -n -m x\' | tcsh'
check $H 2 $'echo \'git commit -n -m x\' | busybox hush'
check $H 2 $'echo -e \'commit\\t--no-verify\' | xargs git'
check $H 2 $'echo "\'--no-verify\'" | xargs git commit -m x'
check $H 2 $'echo --no-verify | xargs git commit -m x'
check $H 2 $'echo commit | xargs -I{} git {} --no-verify'
check $H 2 $'echo commit | xargs -I% git % --no-verify'
check $H 2 $'echo commit | xargs -I{} git {} -n'
check $H 2 $'echo --no-verify | xargs -I{} git commit -m x {}'
# -m の値(コミットメッセージ)が --no-verify という文字列になるだけで、検証のスキップではない
check $H 0 $'echo --no-verify | xargs -I{} git commit -m {} x'
check $H 2 $'xargs git commit -m x <<< \'--no-verify\''
check $H 2 $'echo --no-verify | /usr/bin/xargs git commit -m x'
check $H 2 $'echo --no-verify | XARGS git commit -m x'
check $H 2 'echo x | xargs -i git commit --no-verify -m {}'
check $H 2 'echo x | xargs --replace git commit --no-verify -m {}'
check $H 2 'echo x | xargs -l git commit --no-verify'
check $H 2 $'x=--no-verify; cat <<EOF | bash\ngit commit -m x $x\nEOF'
check $H 2 $'echo \x1d; git commit --no-verify -m x'
check $H 2 $'printf \'git commit -m x --no-verify\\n\' $(echo) | bash'
check $H 2 $'cat payload.sh <(echo) | bash'
check $H 2 '/usr/bin/env git commit --no-verify -m x'
check $H 2 'ENV git commit -n -m x'
check $H 0 'GIT_CONFIG_GLOBAL= git commit -m x'
check $H 2 $'echo \'git commit -n -m x\' | BASH'
check $H 2 'GIT commit -n -m x'
check $H 0 $'x=$(date) echo hi | bash'

# 永続化された core.hooksPath(別の Bash 呼び出しで設定してから commit する形)を、実際の git config から検出する
REPO_HP=$(mktemp -d)
HP_ELSEWHERE=$(mktemp -d)
HP_EMPTY=$(mktemp -d)
HP_EXEC=$(mktemp -d)
HP_HOME=$(mktemp -d)
make_repo "$REPO_HP" claude/topic
printf '#!/bin/sh\nexit 0\n' >"$HP_EXEC/pre-commit"
chmod +x "$HP_EXEC/pre-commit"
cd "$REPO_HP" || exit 1
git config core.hooksPath /dev/null
check $H 2 'git commit -m x'
check $H 2 'git push origin x'
check $H 0 'git status'
check $H 0 'git config --get core.hooksPath'
git config core.hooksPath "$HP_EMPTY"
check $H 2 'git commit -m x'
git config core.hooksPath "$HP_EMPTY/not-exist"
check $H 2 'git commit -m x'
git config core.hooksPath "$HP_EXEC"
check $H 0 'git commit -m x'
git config core.hooksPath .git/hooks-none
check $H 2 'git commit -m x'
git config --unset core.hooksPath
check $H 0 'git commit -m x'
git config core.hooksPath /dev/null
cd "$HP_ELSEWHERE" || exit 1
check $H 2 "git -C $REPO_HP commit -m x"
check $H 2 "cd $REPO_HP && git commit -m x"
check $H 0 'git status'
cd "$REPO_HP" || exit 1
git config --unset core.hooksPath
# グローバル設定(HOME の .gitconfig)で無効化されている場合
printf '[core]\n\thooksPath = /dev/null\n' >"$HP_HOME/.gitconfig"
HOME="$HP_HOME" GIT_CONFIG_NOSYSTEM=1 check $H 2 'git commit -m x'
rm -f "$HP_HOME/.gitconfig"
# コマンドラインで設定ファイルを差し替える形
check $H 2 'GIT_CONFIG_GLOBAL=/tmp/evil-gitconfig git commit -m x'
check $H 2 'GIT_CONFIG_SYSTEM=/tmp/evil-gitconfig git commit -m x'
check $H 0 'GIT_CONFIG_GLOBAL=/dev/null git commit -m x'
check $H 0 'GIT_CONFIG_SYSTEM=/dev/null git commit -m x'
# H8: hook ディレクトリは、既知の検証 hook(pre-commit / commit-msg / pre-push など)がどれか実行可能であること
# (一部の hook だけを置いた構成を、置いていないサブコマンドで誤ブロックしない)
HP_OTHER=$(mktemp -d)
HP_PUSH=$(mktemp -d)
HP_SAMPLE=$(mktemp -d)
HP_LINK=$(mktemp -d)
printf '#!/bin/sh\nexit 0\n' >"$HP_OTHER/foo"
chmod +x "$HP_OTHER/foo"
printf '#!/bin/sh\nexit 0\n' >"$HP_PUSH/pre-push"
chmod +x "$HP_PUSH/pre-push"
printf '#!/bin/sh\nexit 0\n' >"$HP_SAMPLE/pre-commit.sample"
chmod +x "$HP_SAMPLE/pre-commit.sample"
ln -s "$HP_EXEC" "$HP_LINK/dir-link"
ln -s /bin/true "$HP_LINK/pre-commit"
git config core.hooksPath "$HP_OTHER"
check $H 2 'git commit -m x'
git config core.hooksPath /usr/bin
check $H 2 'git commit -m x'
git config core.hooksPath "$HP_SAMPLE"
check $H 2 'git commit -m x'
git config core.hooksPath "$HP_PUSH"
check $H 0 'git commit -m x'
check $H 0 'git push origin x'
git config core.hooksPath "$HP_LINK/dir-link"
check $H 0 'git commit -m x'
git config core.hooksPath "$HP_LINK"
check $H 0 'git commit -m x'
git config --unset core.hooksPath

# H9: 対象リポジトリを特定できない形は、検証 hook を確認できないので止める(hook 対象のサブコマンドだけ)
git config core.hooksPath /dev/null
cd "$HP_ELSEWHERE" || exit 1
check $H 2 "git --git-dir=$REPO_HP/.git --work-tree=$REPO_HP commit -m x"
check $H 2 "GIT_DIR=$REPO_HP/.git git commit -m x"
check $H 2 "pushd $REPO_HP && git commit -m x"
check $H 2 "D=$REPO_HP; cd \$D && git commit -m x"
check $H 2 "D=$REPO_HP; git -C \"\$D\" commit -m x"
check $H 0 "D=$REPO_HP; git -C \"\$D\" status"
check $H 0 "pushd $REPO_HP && git status"
cd "$REPO_HP" || exit 1
git config --unset core.hooksPath

# F7: 対象リポジトリを特定できない cd(コマンド置換・グロブ・引数なし・eval 内・pushd +N)
git config core.hooksPath /dev/null
cd "$HP_ELSEWHERE" || exit 1
check $H 2 "cd \`echo $REPO_HP\` && git commit -m x"
check $H 2 "cd ${REPO_HP}* && git commit -m x"
check $H 2 'cd && git commit -m x'
check $H 2 "eval cd $REPO_HP && git commit -m x"
check $H 2 'pushd +1 && git commit -m x'
check $H 0 "cd \`echo $REPO_HP\` && git status"
# B4: 移動先が決まらない形(引用符内のバッククォート、ブレース展開、pushd -n)
check $H 2 "cd \"\`echo $REPO_HP\`\" && git commit -m x"
check $H 2 "cd ${REPO_HP}{,} && git commit -m x"
check $H 2 "pushd -n $REPO_HP && git commit -m x"
cd "$REPO_HP" || exit 1
git config --unset core.hooksPath
# 空の引数の cd は、引数なしの cd(\$HOME へ移動)とトークン分割で区別できないので、解決できないものとして止める
check $H 2 'cd "" && git commit -m x'

# H10: HOME / XDG_CONFIG_HOME の差し替えで、別の設定ファイルを読ませる形
check $H 2 "HOME=$HP_HOME git commit -m x"
check $H 2 "XDG_CONFIG_HOME=$HP_HOME git commit -m x"
check $H 2 "env HOME=$HP_HOME git commit -m x"
check $H 0 "HOME=$HP_HOME git status"
# F2: HOME= / XDG_CONFIG_HOME= の前置は、子シェル・eval の中の git にも効く
check $H 2 "HOME=$HP_HOME bash -c 'git commit -m x'"
check $H 2 "XDG_CONFIG_HOME=$HP_HOME sh -c 'git push'"
check $H 2 "HOME=$HP_HOME bash <<< 'git commit -m x'"
check $H 2 "echo git commit -m x | HOME=$HP_HOME bash"
check $H 2 "HOME=$HP_HOME eval git commit -m x"
check $H 2 "HOME=$HP_HOME timeout 5 bash -c 'git commit'"
check $H 0 "HOME=$HP_HOME bash -c 'echo hi'"
# B1: コマンドを伴わない代入は、以降のすべてのコマンドに効く(HOME は常に export されている)
check $H 2 "HOME=$HP_HOME; git commit -m x"
check $H 2 "HOME=$HP_HOME && git commit -m x"
check $H 2 "{ HOME=$HP_HOME; git commit -m x; }"
check $H 2 $'HOME='"$HP_HOME"$'\ngit commit -m x'
check $H 2 "if true; then HOME=$HP_HOME; fi; git commit -m x"
check $H 2 "HOME=$HP_HOME; export HOME; git commit -m x"
check $H 2 "XDG_CONFIG_HOME=$HP_HOME; export XDG_CONFIG_HOME; git commit -m x"
check $H 2 "HOME+=/x; git commit -m x"
check $H 0 "HOME=$HP_HOME; git status"
check $H 0 "HOME=$HP_HOME npm install; git commit -m x"

cd "$HOOKS_DIR/tests" || exit 1
rm -rf "$REPO_HP" "$HP_ELSEWHERE" "$HP_EMPTY" "$HP_EXEC" "$HP_HOME" "$HP_OTHER" "$HP_PUSH" "$HP_SAMPLE" "$HP_LINK"

# F1: HOME= / XDG_CONFIG_HOME= の前置は、その呼び出しだけに効く(後続の git へ漏らさない)
check $H 0 'HOME=/tmp npm install; git commit -m x'
check $H 0 'XDG_CONFIG_HOME=/x npm test && git push origin feature'
check $H 0 'HOME=/tmp/h git status && git commit -m x'
check $H 0 'cd web && HOME=/tmp/x pnpm i; cd .. && git commit -m x'

# F4 / F5 / F6(block-no-verify 側): xargs の前段のさかのぼり、ラッパー越し、引用符・バックスラッシュ
check $H 2 $'echo --no-verify | cat | xargs git commit -m x'
check $H 2 $'echo --no-verify | cat | cat | xargs -I{} git commit {} -m x'
check $H 2 $'cat <<< --no-verify | cat | xargs git commit -m x'
check $H 2 $'X=--no-verify; echo "$X" | cat | xargs git commit -m x'
check $H 2 $'X=--no-verify; echo "$X" | xargs nohup git commit -m x'
check $H 2 $'X=--no-verify; xargs setsid git commit -m x <<<"$X"'
check $H 2 $'X=--no-verify; echo "$X" | xargs stdbuf -o0 git commit -m x'
check $H 2 $'X=--no-verify; echo "$X" | xargs time git commit -m x'
check $H 2 $'X=--no-verify; echo "$X" | xargs ionice git commit -m x'
check $H 2 $'echo "\'--no-ver\'ify" | xargs -I{} git commit {} -m x'
check $H 2 $'echo \'"--no-verify"\' | xargs -I{} git commit {} -m x'
check $H 2 $'xargs -I{} git commit {} -m x <<< "\'--no-verify\'"'
check $H 2 $'echo \'--no-\\verify\' | xargs -I{} git commit {} -m x'
check $H 2 $'echo \'--no-\\verify\' | xargs git commit -m x'
check $H 2 $'echo \'git commit --no-\\verify\' | bash'

# F8: xargs にコマンドが無くても異常終了しない
check $H 0 $'echo "$f" | xargs'

# B2 / B3(block-no-verify 側)
check $H 2 $'printf \'%s\\n\' --no-verify | xargs git commit -m x'
check $H 2 $'echo LS1uby12ZXJpZnk= | base64 -d | xargs git commit -m x'
check $H 2 $'echo --NO-VERIFY | tr A-Z a-z | xargs git commit -m x'
check $H 2 $'echo --no-verify | tee /dev/null | xargs git commit -m x'
check $H 2 $'echo --no-verify | cat - | xargs git commit -m x'
check $H 2 $'{ echo --no-verify; } | xargs git commit'
check $H 0 $'git ls-files | xargs git add'
check $H 2 $'x=$(true)echo git commit --no-verify'
check $H 2 $'x=`true`: git commit --no-verify'

# 第5周 F1: xargs の git にサブコマンドを前段から渡す形
check $H 2 $'printf \'commit --allow-empty -n -m y\' | xargs git'
check $H 2 $'printf \'commit -m z\' | xargs git -c core.hooksPath=/dev/null'
check $H 2 $'echo Y29tbWl0IC1uIC1tIHg= | base64 -d | xargs git'
check $H 2 $'echo COMMIT -N | tr A-Z a-z | xargs git'
check $H 2 $'printf \'commit -n -m x\' | xargs git --no-pager'
check $H 2 $'printf \'commit -n -m x\' | xargs -0 git'
check $H 2 $'printf \'commit -n -m x\' | xargs env git'
check $H 2 $'printf \'commit -n -m x\' | xargs sudo git'
check $H 0 $'git ls-files | xargs git add'

# 第5周 F2: 代入の値の中の置換の直後に語が続く形(env の後ろ、+=、配列要素、プロセス置換)
check $H 2 $'env x=$(true)echo git commit -n -m x'
check $H 2 $'env x=`true`echo git commit -n -m x'
check $H 2 $'env -i x=$(true)echo git commit -n -m x'
check $H 2 $'x+=$(true)echo git commit -n -m x'
check $H 2 $'x+=`true`echo git commit -n -m x'
check $H 2 $'a[1]+=$(true)b git commit -n -m x'
check $H 2 $'x=<(true)echo git commit -n -m x'
check $H 2 $'x=>(true)echo git commit -n -m x'
check $H 2 $'x=$(date)-$(id -u) git commit -n -m x'

# 第5周 F3: 代入の値で置換の後ろに文字が続く日常的な形は止めない
check $H 0 $'f=$(mktemp).json; echo $f'
check $H 0 $'p=`pwd`/web; cd $p'
check $H 0 $'v=$(printf %s a)/b git status'
check $H 0 $'TS=$(date +%s)_$(id -u) npm test'
check $H 0 $'x=$(date)-$(id -u); echo $x'
check $H 0 $'x=$(date)$(id -u) echo hi'
check $H 0 $'x=$(echo a)"b c"; echo $x'
check $H 0 $'ROOT=$(git rev-parse --show-toplevel)/web; cd $ROOT'
check $H 0 $'x=$(date)echo git commit -m x'
check $H 2 $'$(true)git commit -n -m x'

# 第5周 F4: 構文上の代入以外で HOME を変える形
check $H 2 $'read HOME <<< /tmp/h; git commit -m x'
check $H 2 $'printf -v HOME %s /tmp/h; git commit -m x'
check $H 2 $'declare -n r=HOME; r=/tmp/h; git commit -m x'
check $H 2 $'for HOME in /tmp/h; do git commit -m x; done'
check $H 2 $'mapfile HOME < /dev/null; git commit -m x'
check $H 0 $'read x <<< y; git commit -m x'

# 第6周 B1: 前に置換や引数がある語を、代入の前置とみなして隠さない
check $H 2 $'git commit --allow-empty -m $(true)x=$(true)y -n'
check $H 2 $'git commit --allow-empty -m $(true)x=y$(true)z -n'
check $H 2 $'git commit --allow-empty -m `true`x=`true`y -n'

# 第6周 B2: 置換の直後の # は語の文字(コメントではない)
check $H 2 $'x=$(true)#c git commit -n -m x'
check $H 2 $'x=`true`#c git commit -n -m x'
check $H 2 $'echo $(true)#c; git commit -n -m x'
check $H 0 $'echo hi # git commit -n -m x'

# 第7周: 行頭・サブシェル直後・case パターン直後の # は、これまでどおりコメント
check $H 2 $'# it\'s a note\ngit commit -n -m x'
check $H 2 $'(echo a)# it\'s done\ngit commit -n -m x'
check $H 2 $'(true)# "q\ngit commit -n -m x'
check $H 2 $'case a in a)# it\'s\ngit commit -n -m x;; esac'
check $H 0 $'# git commit -n -m x'
check $H 0 $'echo a # it\'s\necho b'

# 第7周: 置換の中の語で、外側の前置代入を引数扱いにしない
check $H 0 $'A=$(cat f) B=$(pwd)/x npm test'
check $H 0 $'A=`cat f` B=$(pwd)/x npm test'
check $H 2 $'A=$(cat f) B=$(true)echo git commit -n -m x'

# 第8周: $( ... ) の中の case パターンの ) と、バックスラッシュ+改行を挟む形
check $H 2 $'x=$(case a in a)# it\'s\ngit commit -n -m x;; esac)'
check $H 2 $'echo $(case a in a)# it\'s\ngit commit -n -m x;; esac)'
check $H 2 $'x=$(case a in a) echo;; esac)#c git commit -n -m x'
check $H 2 $'x=$(true)\\\n#c git commit -n -m x'
check $H 2 $'x=`true`\\\n#c git commit -n -m x'
check $H 2 $'((1))# it\'s\ngit commit -n -m x'
check $H 2 $'x=$( (true)# it\'s\ngit commit -n -m x)'
check $H 2 $'x=$(a $(b))#c git commit -n -m x'

# 第9周 B-2: $( を含む入力でも、トップレベルの case は止めない
check $H 0 $'for f in $(ls); do case $f in *.ts) echo $f;; esac; done'
check $H 0 $'y=$(date); case "$y" in *) git status;; esac'
check $H 0 $'case "$(uname)" in Linux) git status;; esac'
check $H 0 $'echo "$(git rev-parse HEAD)"; case a in a) :;; esac'
check $H 0 $'x=$(case a in a) echo y;; esac); git status'
# 第9周 B-1: case を行継続で分けても止める
check $H 2 $'x=$(ca\\\nse a in a)# it\'s\ngit commit -n -m x;; esac)'
check $H 2 $'x=$(ca\\\nse a in a) echo;; esac)#c git commit -n -m x'
check $H 2 $'x=$(case a in a) echo;; esac)#c git commit -n -m x'

# 第10周: 置換の中の case パターンの直後に語が続く形
check $H 2 $'x=$(case a in a) :;; esac)echo git commit -n -m x'
check $H 2 $'x=$(case a in a) :;; esac)\'\' git commit -n'
check $H 2 $'x=$(case a in a) :;; esac)y git commit -n'
check $H 2 $'env x=$(case a in a) :;; esac)echo git commit -n'
check $H 2 $'(x=$(case a in a) :;; esac)echo git commit -n)'
check $H 2 $'x=$(case a in a) :;; esac)\\\necho git commit -n'
check $H 2 $'x=<(case a in a) :;; esac)echo git commit -n'
check $H 0 $'case a in a) echo;; esac # note'
check $H 0 $'x=$(case a in a) echo y;; esac); git status'

# 第11周: ) の直後の fd 番号付きリダイレクトは止めない
check $H 0 $'(cd web && npm test)2>&1 && git commit -m "fix case handling"'
check $H 0 $'(cd web && npm test)2>&1 | tail -5 && git commit -m "fix case handling"'
check $H 0 $'(cd web && npm test)2>/dev/null; case x in x) :;; esac'
check $H 2 $'x=$(case a in a) :;; esac)2>/dev/null git commit -n -m x'
check $H 2 $'x=$(case a in a) :;; esac)1git commit -n -m x'

check_fail_closed_without_jq $H

run_hook_raw $H 'not json'
expect_rc 2 "$H: 不正 JSON は rc=2"

finish
