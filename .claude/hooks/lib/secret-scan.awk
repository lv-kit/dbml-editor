# detect-secrets.sh から呼ばれる、秘密情報のハードコード検出器(POSIX awk。LC_ALL=C で実行する)。
# 行単位ではなく「値」単位で判定する。同じ行に無害な語があっても、本物の値は見逃さない。
#
# 検出対象:
#   1. 引用符付きリテラル: <キー> = / : / := / => の後ろが "..." '...' `...`
#   2. クォート無しの .env 形式: 行頭の KEY=value (export や "- " 付きも可)
# キーの語: password / passwd / api_key / secret / token / private_key (+ _key / _value 接尾辞)
# 出力: 検出ごとに 1 行(値は表示しない)。出力が空なら検出なし。

BEGIN {
  quote = "[\"\047`]"
  keyword = "(password|passwd|api[_-]?key|secret|token|private[_-]?key)([_-]?(key|value))?"
  quoted_re = keyword quote "?[ \t]*(=>|:=|=|:)[ \t]*" quote
  env_re = "^[ \t]*(-[ \t]+)?(export[ \t]+)?[a-z0-9_.-]*" keyword "[a-z0-9_]*="
  env_value_re = "^[A-Za-z0-9+/_=.~#-]+$"
}

# 値がプレースホルダ・環境変数参照・UI ラベルなど、秘密ではないと判断できるか
function benign(value,   lowered, reference) {
  lowered = tolower(value)
  if (value ~ /^\$/) return 1
  if (index(value, "${") > 0) return 1
  if (index(lowered, "process.env") > 0 || index(lowered, "import.meta.env") > 0) return 1
  if (index(lowered, "$env") > 0 || index(lowered, "getenv") > 0 || index(lowered, "os.environ") > 0) return 1
  if (lowered ~ /^(secrets|vars|env|github|inputs|matrix|needs|steps)\./) {
    # CI の式コンテキスト参照。識別子らしい名前だけを参照とみなし、16 文字以上の 16 進文字列は実値として扱う
    reference = substr(lowered, index(lowered, ".") + 1)
    if (reference ~ /^[a-z_][a-z0-9_.-]*$/ && !(length(reference) >= 16 && reference ~ /^[0-9a-f]+$/)) return 1
  }
  if (value ~ /^<.*>$/) return 1
  if (value ~ /^\{\{.*\}\}$/) return 1
  if (lowered ~ /^[x*._-]+$/) return 1
  if (lowered ~ /^(your|my)[_ -]/) return 1
  if (lowered ~ /(^|[_-])here$/) return 1
  if (lowered ~ /^(example|sample|dummy|fake|test)[_-]/) return 1
  if (lowered ~ /^(example|sample|dummy|fake|test|placeholder|changeme|change[_-]me|todo|redacted|password|passwd|secret|token|apikey|api[_ -]?key|private[_ -]?key)$/) return 1
  # 自然言語の値(UI ラベル・i18n): 空白を含む / 非 ASCII / 先頭大文字の単語 1 つ
  if (value ~ /[ \t]/) return 1
  if (value ~ /[^ -~]/) return 1
  if (value ~ /^[A-Z][a-z]+$/) return 1
  return 0
}

function report(line_number, key) {
  printf "  %d行目: %s (値は表示しません)\n", line_number, key
}

{
  low = tolower($0)
  total = length($0)
  pos = 1
  while (pos <= total) {
    rest = substr(low, pos)
    if (!match(rest, quoted_re)) break
    segment = substr(rest, RSTART, RLENGTH)
    value_start = pos + RSTART - 1 + RLENGTH
    quote_char = substr(segment, length(segment), 1)
    match(segment, keyword)
    key = substr(segment, RSTART, RLENGTH)
    tail = substr($0, value_start)
    quote_end = index(tail, quote_char)
    if (quote_end == 0) {
      value = tail
      pos = total + 1
    } else {
      value = substr(tail, 1, quote_end - 1)
      pos = value_start + quote_end
    }
    if (length(value) >= 6 && !benign(value)) report(NR, key)
  }

  if (match(low, env_re)) {
    match(low, keyword)
    key = substr(low, RSTART, RLENGTH)
    match(low, env_re)
    value = substr($0, RSTART + RLENGTH)
    if (substr(value, 1, 1) != "=") {
      # 空白以降はコメントや後続の引数。# は直前が空白のときだけコメントなので、値の途中の # は値に含める
      sub(/[ \t].*$/, "", value)
      if (length(value) >= 8 && value ~ env_value_re && value !~ /^[0-9]+$/ && !benign(value)) report(NR, key)
    }
  }
}
