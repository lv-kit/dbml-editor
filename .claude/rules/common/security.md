---
paths:
  - "web/src/**"
  - "web/.env.example"
  - "dbml-studio/src/**"
  - "dbml-studio/src-tauri/**"
---

# security（セキュリティの正本）

> **正本**: コミット前セキュリティチェックリストと hook 自動防御の対応表。
> 認証実装の詳細は該当コード（`web/src/auth.ts` / `hooks.server.ts` / `lib/server/session.ts`）を Read。

## コミット前チェックリスト

- [ ] 秘密情報（APIキー・パスワード・トークン）をコードに直書きしていない。必ず `$env/dynamic/private` 等の env 経由
- [ ] クライアントから DB・秘密情報・認可判定へ直接アクセスしていない（サーバ処理は `lib/server/` / `+page.server.ts` / `+server.ts`）
- [ ] 外部入力（フォーム・イベント・API）を `unknown` として検証してから型を絞っている
- [ ] SQL は Drizzle 経由。文字列連結でクエリを組み立てていない（SQLインジェクション対策）
- [ ] ユーザー入力を DOM へ入れる箇所で XSS を防いでいる（`{@html}` の未検証利用禁止）
- [ ] 認可: ロール別に「許可／拒否／管理者」の3系統をテストしている

## セキュリティ監査が制限された場合

- アプリの認証・認可・データ保護に関する依頼は、防御目的、対象リポジトリ、検証範囲を明示し、読み取り専用で監査する。秘密情報の値や実データは必要な認可なしに取得・送信しない。
- 実行環境の安全機能や権限によって監査が拒否・制限された場合は、拒否を回避するために指示を書き換えたり、別経路で同じ禁止操作を実行したりしない。
- 利用可能な権限内で検査や修正を進め、指定されたセキュリティレビュー経路が利用できるか確認する。認可されたセキュリティ業務で追加のアクセスが必要な場合は、環境が案内する Daybreak の申請等、正式な手続きを案内する。
- 必須の監査を実施できない場合は完了・合格と扱わず、制限された操作、理由、実施済みの検証、未検証範囲、再開に必要な権限または主体を報告する。

## hook による自動防御 対応表

| hook | 防御内容 |
|---|---|
| `detect-secrets` | `password=` / `api_key=` 等のハードコードを Edit/Write 時にブロック（env 参照は許可） |
| `config-protection` | linter/formatter 設定変更を警告 |
| permissions.deny | `.env*` の Read 禁止、`wrangler deploy` / `drizzle-kit push,migrate` 等の破壊的操作を拒否 |

## 認証・認可（このプロジェクト固有）

- 認証は Better Auth（`web/src/lib/server/auth.ts`、セッション検証は `web/src/hooks.server.ts`）。プロバイダ可用性は env 依存（`web/src/auth.ts`）
- セッションは `hooks.server.ts` が Better Auth の Cookie を検証して `locals.session` に設定する。クッキー/セッションの検証を経ない保護リソースアクセスを作らない
- 認可変更を伴う PR は `security-reviewer` エージェントでロール別網羅を確認する
