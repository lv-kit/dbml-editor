# 環境変数と運用

## 環境変数（web/）

正本は `web/.env.example`。認証設定は `$env/dynamic/private` から読み、ローカル Cloudflare D1 は `web/wrangler.jsonc` の `DB` binding から各リクエストで取得する。デプロイ設定は `web/wrangler.production.jsonc.example` を元に作り、D1 ID と Email Service の sender address を実環境に合わせて設定する。

| 変数                                              | 必須 | 用途                                                                                   | 未設定時の挙動                                                                                                       |
| ------------------------------------------------- | ---- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`                              | ○    | Better Auth の署名鍵（32文字以上）                                                     | 認証設定時に例外                                                                                                     |
| `BETTER_AUTH_URL`                                 | ○    | Better Auth のアプリ URL                                                               | 認証設定時に例外                                                                                                     |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`       | —    | Google OAuth ログインを有効化                                                          | どちらか未設定ならログイン画面に表示しない。メール送信未設定時も既存ユーザーはログイン可能だが新規登録は完了できない |
| `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET` | —    | Microsoft OAuth ログインを有効化                                                       | どちらか未設定ならログイン画面に表示しない。メール送信未設定時も既存ユーザーはログイン可能だが新規登録は完了できない |
| `AUTH_EMAIL_FROM`                                 | —    | magic link の送信元アドレス                                                            | `EMAIL` binding と両方設定されるまでメールログインと新規登録を完了できない                                           |
| `EMAIL` binding                                   | —    | Cloudflare Email Service の送信 binding。production 設定例では `send_email` として宣言 | 未設定ならメールログインを表示しない                                                                                 |

`BETTER_AUTH_SECRET` は32文字以上のランダム文字列を使う。`AUTH_EMAIL_FROM` は表示名を含まない送信アドレスにし、`web/wrangler.production.jsonc.example` の `EMAIL` binding の `allowed_sender_addresses` と同じ値にする。送信アドレスは Email Service に登録したドメインに属する必要がある。ローカルの `web/wrangler.jsonc` には Email Service binding を設定しない。Wrangler の local simulator はメール本文をログとローカルファイルに保存するため、ローカルでは email magic link を無効にする。環境変数を追加・変更したら `web/.env.example` を同一コミットで更新する。

秘密情報をコードに直書きしないこと。`.env*` の読み取りは permissions.deny で禁止されている。

`dbml-studio/` に環境変数はない。

## ローカル実行

### web/

```bash
pnpm install
pnpm run db:migrate
pnpm run dev
```

`pnpm run db:migrate` は Wrangler のローカル D1 に `web/migrations/` の migration を適用する。ローカルデータは `.wrangler/` に保存される。`web/compose.yaml` はアプリコンテナのみを定義し、D1 は Wrangler がローカルでエミュレートする。

デプロイ用 D1 は別途 Cloudflare で作成し、返された ID を `web/wrangler.production.jsonc` に設定する。このファイルは Git 管理外である。デプロイ時は `wrangler deploy --config wrangler.production.jsonc` を使う。設定例では Worker preview URL を無効にし、本番 D1 をプレビュー実行から共有しない。プレビューを使う場合は専用 D1 を割り当てる。`web/wrangler.jsonc` のゼロ ID はローカル専用で、デプロイには使わない。

`web/` を変更したときはコンテナ内検証を行う（`AGENTS.md`）:

```bash
docker compose up --build
```

### dbml-studio/

```bash
pnpm install
pnpm run tauri:dev
```

## 検証コマンド

| 領域           | 型/静的検査      | Lint / 整形                         | テスト                                                                     |
| -------------- | ---------------- | ----------------------------------- | -------------------------------------------------------------------------- |
| `web/`         | `pnpm run check` | `pnpm run lint` / `pnpm run format` | `pnpm run test:unit --run` / `pnpm run test:e2e` / `pnpm run test`（両方） |
| `dbml-studio/` | `pnpm run check` | なし（lint・整形スクリプト未設定）  | `pnpm run test`                                                            |

コード変更後は **対象テスト → `pnpm run check` → `pnpm run lint` → 全テスト** をすべて通す。UI を変更した場合は日本語フォントを確認したうえで Playwright のスクリーンショットを撮る。

### テスト構成（web/）

Vitest は3プロジェクトに分かれる（`web/vite.config.ts`）。アサーションが1つもないテストは失敗する（`expect.requireAssertions`）。

| プロジェクト | 対象                                                                | 実行環境                        |
| ------------ | ------------------------------------------------------------------- | ------------------------------- |
| `client`     | `src/**/*.svelte.{test,spec}.{js,ts}`（`src/lib/server/**` を除外） | Playwright Chromium（headless） |
| `server`     | `src/**/*.{test,spec}.{js,ts}`（`*.svelte.*` を除外）               | Node                            |
| `storybook`  | `.storybook` の設定に基づくストーリー                               | Playwright Chromium（headless） |

E2E は Playwright（`**/*.e2e.{ts,js}`）。`pnpm run build && pnpm run preview`（`wrangler dev`、port 4173）を webServer として起動する。

ユニットテストは対象モジュールと同じディレクトリに `*.spec.ts`（Svelte コンポーネントは `*.svelte.spec.ts`）として置く。`src/lib/server/` の D1 を使うテストは、Wrangler の `getPlatformProxy` でメモリ上のローカル D1 を起動し、`web/migrations/meta/_journal.json` に載った migration をすべて適用してから実行する（`web/src/lib/server/db/local-d1-migrations.ts`）。

## ビルド・デプロイ

| 対象                   | コマンド                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| web ビルド             | `pnpm run build`（出力 `.svelte-kit/cloudflare/`）                                           |
| web ローカルプレビュー | `pnpm run preview`（`wrangler dev`、port 4173）                                              |
| Cloudflare 型生成      | `pnpm run gen`（`wrangler types`）。`pnpm run check` も先頭で実行する                        |
| studio ビルド          | `pnpm run tauri:build` / `tauri:build:mac`（`.app`）/ `tauri:build:windows`（`nsis`, `msi`） |
| Storybook              | `pnpm run storybook`（port 6006）/ `pnpm run build-storybook`                                |

`wrangler deploy` は permissions.deny で防御されている。デプロイは人間の承認を経て実施する。

## Git 運用

ベースブランチは `main`（保護対象）。作業ブランチは `<tool>/<topic>`。詳細は `.claude/rules/common/git-workflow.md`。
