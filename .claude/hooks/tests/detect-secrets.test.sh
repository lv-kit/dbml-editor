#!/bin/bash
source "$(dirname "$0")/helpers.sh"
H=detect-secrets
export CLAUDE_PROJECT_DIR=/repo

# secret_check <期待 rc> <ファイル名> <内容>
secret_check() {
  local want="$1" file="$2" content="$3" payload
  payload=$(jq -n --arg file "$file" --arg content "$content" '{tool_input: {file_path: $file, content: $content}}')
  run_hook_raw $H "$payload"
  expect_rc "$want" "$H: $file <<< $content"
}

BT='`'

# ブロックする: 引用符付きリテラル
secret_check 2 a.ts 'const password = "hunter2hunter2";'
secret_check 2 a.ts "const apiKey = 'sk_live_abcdef123456';"
secret_check 2 a.ts 'const config = { "api_key": "sk-abc123def456" };'
secret_check 2 a.py 'SECRET_KEY = "s3cr3t-value-123"'
secret_check 2 a.ts "const token = ${BT}ghp_abcdefghijklmnop${BT};"

# ブロックする: クォート無しの .env 形式
secret_check 2 .env 'BETTER_AUTH_SECRET=abcdef123456789'
secret_check 2 a.sh 'export API_TOKEN=abcdef123456789'
secret_check 2 compose.yml '      - POSTGRES_PASSWORD=abcdef123456789'

# ブロックする: 行内に example / < / process.env 等があっても、値が本物ならすり抜けない
secret_check 2 a.ts 'const password = "hunter2hunter2"; // e.g. process.env.PASSWORD example <ok>'
secret_check 2 a.ts 'const token = "ghp_realtoken12345"; // placeholder removed later'
secret_check 2 a.ts 'const a = process.env.X, password = "hunter2hunter2";'
secret_check 2 a.ts 'const secret = "abc<def>ghi123456";'
secret_check 2 a.ts 'const password = "examplehunter2real";'

# 複数行: 無害な行があっても秘密の行を見逃さない
secret_check 2 a.ts $'const label = "Password";\nconst password = "hunter2hunter2";\n'

# 許可する: 環境変数参照・プレースホルダ
secret_check 0 a.ts 'const password = process.env.PASSWORD;'
secret_check 0 a.ts 'const token = import.meta.env.TOKEN;'
secret_check 0 a.ts 'const apiKey = "<your-api-key>";'
secret_check 0 a.ts 'const apiKey = "your_api_key_here";'
secret_check 0 a.ts 'const secret = "changeme";'
secret_check 0 a.ts 'const secret = "xxxxxxxxxx";'
secret_check 0 a.ts 'const secret = "{{ secret }}";'
secret_check 0 a.sh 'SECRET_TOKEN="$VAULT_TOKEN"'
secret_check 0 a.ts "const token = ${BT}\${rawToken}${BT};"
secret_check 0 .env 'BETTER_AUTH_SECRET=${VAULT_SECRET}'
secret_check 0 .env 'BETTER_AUTH_SECRET=your-secret-here'
secret_check 0 .env 'BETTER_AUTH_SECRET='
secret_check 0 .env 'SESSION_TOKEN_TTL=86400000'

# 許可する: CI 設定の secrets / vars 参照(値は秘密ではなく参照)
secret_check 0 .github/workflows/r.yml '        HAS_APP_PRIVATE_KEY=secrets.RELEASE_APP_PRIVATE_KEY'
secret_check 0 .github/workflows/r.yml '        DB_PASSWORD=vars.DATABASE_PASSWORD'
secret_check 0 .github/workflows/r.yml '      API_TOKEN: ${{ secrets.API_TOKEN }}'
secret_check 0 a.ts 'const secret = "secrets.RELEASE_SECRET";'
# 参照に見えても、ドットを含む実値は許可しない
secret_check 2 .env 'DB_PASSWORD=correct.horse.battery.staple'
secret_check 2 .env 'SESSION_SECRET=kXqPzWmVbN.rTyUiOpLkJ'
secret_check 2 a.sh 'export API_TOKEN=Abc.DefGhiJkl'
secret_check 2 .env 'API_TOKEN=ghp_abc123.def456ghi789'

# # は直前が空白のときだけコメント。値の途中の # は値の一部
secret_check 2 .env 'DB_TOKEN=abc#defghijklm'
secret_check 0 .env 'DB_TOKEN=short # abcdefghijkl'
secret_check 2 .env 'DB_TOKEN=abcdefghijkl # real value then comment'

# CI 式の接頭辞でも、参照に見えない実値は許可しない
secret_check 2 .env 'SESSION_SECRET=env.0123456789abcdef0123'
secret_check 2 .env 'API_TOKEN=steps.deadbeefcafebabe01'
secret_check 0 .env 'HAS_RELEASE_TOKEN=env.RELEASE_TOKEN'

# 許可する: UI ラベル・i18n(値が自然言語)
secret_check 0 messages/en.ts 'password: "Password",'
secret_check 0 messages/en.ts '"password": "Enter your password",'
secret_check 0 messages/ja.ts 'password: "パスワード",'
secret_check 0 messages/en.ts 'token: "Token",'
secret_check 0 messages/en.ts 'apiKey: "API key",'

# 許可する: 通常のコード
secret_check 0 a.ts 'if (token === "abcdefgh") {}'
secret_check 0 a.ts 'const token: string = await getToken();'
secret_check 0 a.ts 'type Props = { password: string };'
secret_check 0 a.ts '<input type="password" name="password" />'
secret_check 0 a.ts 'const passwordLabel = "Enter a password please";'

# 許可する: 対象外ファイル
secret_check 0 .env.example 'BETTER_AUTH_SECRET=abcdef123456789'
secret_check 0 README.md 'password = "hunter2hunter2"'

# hook 自身のテストは fixture を含むため対象外。ただしトラバーサルや類似パスは除外しない
FIXTURE='const password = "hunter2hunter2";'
secret_check 0 .claude/hooks/tests/x.test.sh "$FIXTURE"
secret_check 2 web/src/.claude/hooks/tests/evil.ts "$FIXTURE"
secret_check 2 /repo/web/src/.claude/hooks/tests/evil.ts "$FIXTURE"
secret_check 2 /other/.claude/hooks/tests/x.test.sh "$FIXTURE"
secret_check 2 .claude/hooks/tests/../../web/a.ts "$FIXTURE"
secret_check 0 /repo/.claude/hooks/tests/x.test.sh "$FIXTURE"
secret_check 2 /repo/.claude/hooks/tests/../../../web/src/a.ts "$FIXTURE"
secret_check 2 /repo/.claude/hooks/x.sh "$FIXTURE"
secret_check 2 /repo/web/.claude/hookz/tests/a.ts "$FIXTURE"
secret_check 2 /repo/web/src/hooks/tests/a.ts "$FIXTURE"

# 出力に秘密の値そのものを出さない
payload=$(jq -n --arg content "$FIXTURE" '{tool_input: {file_path: "a.ts", content: $content}}')
run_hook_raw $H "$payload"
case "$HOOK_ERR" in
  *hunter2hunter2*) FAIL=$((FAIL + 1)); echo 'FAIL: 秘密の値が stderr に出力された' >&2 ;;
  *) PASS=$((PASS + 1)) ;;
esac

# Edit の new_string も対象
payload=$(jq -n --arg content "$FIXTURE" '{tool_input: {file_path: "a.ts", new_string: $content}}')
run_hook_raw $H "$payload"
expect_rc 2 "$H: new_string も検査する"

check_fail_closed_without_jq $H

run_hook_raw $H 'not json'
expect_rc 2 "$H: 不正 JSON は rc=2"

finish
