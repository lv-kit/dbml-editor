# 環境変数と運用

## 環境変数（web/）

正本は `web/.env.example`。認証設定は `src/env.ts` で宣言した環境変数（`$app/env/private`）と Worker の変数・secret から読み、ローカル Cloudflare D1 は `web/wrangler.jsonc` の `DB` binding から各リクエストで取得する。デプロイ設定は `web/wrangler.production.jsonc.example` を元に作り、D1 ID と Email Service の sender address を実環境に合わせて設定する。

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

`dbml-studio/` の実行時に環境変数はない。リリースビルドの Secrets / Variables は「リリース（dbml-studio）」節を参照。

## ローカル実行

### web/

```bash
pnpm install
pnpm run db:migrate
pnpm run dev
```

`pnpm run db:migrate` は Wrangler のローカル D1 に `web/migrations/` の migration を適用する。ローカルデータは `.wrangler/` に保存される。`web/compose.yaml` はアプリコンテナのみを定義し、D1 は Wrangler がローカルでエミュレートする。

デプロイ用 D1 は別途 Cloudflare で作成し、返された ID を `web/wrangler.production.jsonc` に設定する。このファイルは Git 管理外である。デプロイ時は **必ず** `WRANGLER_CONFIG=wrangler.production.jsonc pnpm run build` でビルドし（未設定だと `wrangler.jsonc` のローカル用 D1 ID でビルドされる）（アダプターが `main` と `assets` を含むデプロイ設定を `.svelte-kit/cloudflare/worker/wrangler.json` に生成し、`.wrangler/deploy/config.json` から参照させる）、続けて `wrangler deploy` を使う。設定例では Worker preview URL を無効にし、本番 D1 をプレビュー実行から共有しない。プレビューを使う場合は専用 D1 を割り当てる。`web/wrangler.jsonc` のゼロ ID はローカル専用で、デプロイには使わない。

`web/` を変更したときはコンテナ内検証を行う（`.agents/rules/testing-verification.md`）:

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
| `dbml-studio/` | `pnpm run check` | なし（lint・整形スクリプト未設定）  | `pnpm run test` / `pnpm run test:e2e`                                      |

コード変更後は **対象テスト → `pnpm run check` → `pnpm run lint` → 全テスト** をすべて通す。UI を変更した場合は日本語フォントを確認したうえで Playwright のスクリーンショットを撮る。

### テスト構成（web/）

Vitest は3プロジェクトに分かれる（`web/vite.config.ts`）。アサーションが1つもないテストは失敗する（`expect.requireAssertions`）。

| プロジェクト | 対象                                                                | 実行環境                        |
| ------------ | ------------------------------------------------------------------- | ------------------------------- |
| `client`     | `src/**/*.svelte.{test,spec}.{js,ts}`（`src/lib/server/**` を除外） | Playwright Chromium（headless） |
| `server`     | `src/**/*.{test,spec}.{js,ts}`（`*.svelte.*` を除外）               | Node                            |
| `storybook`  | `.storybook` の設定に基づくストーリー                               | Playwright Chromium（headless） |

E2E は e2e-dev（`web/e2e/**/*.e2e.ts`、設定は `web/e2e.config.ts`）。`pnpm run dev --port 3300` を起動し（起動済みなら再利用）、`E2E_BASE_URL` を指定すると外部 URL を対象にする。`dbml-studio/` も同様に `e2e/**/*.e2e.ts`（port 3310）を `pnpm run test:e2e` で実行する。

ユニットテストは対象モジュールと同じディレクトリに `*.spec.ts`（Svelte コンポーネントは `*.svelte.spec.ts`）として置く。`src/lib/server/` の D1 を使うテストは、Wrangler の `getPlatformProxy` でメモリ上のローカル D1 を起動し、`web/migrations/meta/_journal.json` に載った migration をすべて適用してから実行する（`web/src/lib/server/db/local-d1-migrations.ts`）。

## ビルド・デプロイ

| 対象                   | コマンド                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| web ビルド             | `pnpm run build`（出力 `.svelte-kit/cloudflare/`）                                           |
| web ローカルプレビュー | `pnpm run build` のあと `pnpm run preview`（`wrangler dev`、port 4173）                     |
| Cloudflare 型生成      | `pnpm run gen`（`wrangler types`）。`pnpm run check` も先頭で実行する                        |
| studio ビルド          | `pnpm run tauri:build` / `tauri:build:mac`（`.app`）/ `tauri:build:windows`（`nsis`, `msi`） |
| Storybook              | `pnpm run storybook`（port 6006）/ `pnpm run build-storybook`                                |

`wrangler deploy` は permissions.deny で防御されている。デプロイは人間の承認を経て実施する。

## Git 運用

ベースブランチは `main`（保護対象）。作業ブランチは `<tool>/<topic>`。詳細は `.claude/rules/common/git-workflow.md`。

## リリース（dbml-studio）

`.github/workflows/release-studio.yml` が、タグ `studio-vMAJOR.MINOR.PATCH` の push で mac（universal）と Windows をビルド・署名し、配布専用リポジトリ `lv-kit/schemata-public` に **draft の Release**（タグ `vMAJOR.MINOR.PATCH`）として成果物と `latest.json` を作る。lint・テストだけの CI は設けない。

### 手順

1. `dbml-studio/package.json`、`dbml-studio/src-tauri/tauri.conf.json`、`dbml-studio/src-tauri/Cargo.toml` の version を同じ値にして main へマージする。
2. main のコミットにタグ `studio-vX.Y.Z` を付けて push する。Environment `release` に承認者を設定していれば、承認後にジョブが進む。
3. ワークフローが次を検証する。
   - タグ形式、タグのコミットが `origin/main` に含まれること、3ファイルの version がタグと一致すること。失敗したら draft Release を作らない
   - GitHub App の資格情報が設定されていること。未設定なら draft Release を作らずに失敗する
   - 署名に必要な Secrets / Variables がすべて設定されていること。この検査は draft Release の作成後、ビルドジョブの先頭で行う。未設定なら署名なしで続行せず失敗し、不足名をログに出す（値は出さない）。`macOS` と `Windows` はジョブが独立している（一方が失敗しても他方は続行する）ため、失敗したジョブのプラットフォームの成果物だけが欠けた draft Release が `schemata-public` に残る。両方失敗した場合は空の draft が残る。欠けたプラットフォームの `latest.json` エントリも入らないので、そのまま公開しない
   - Secrets / Variables の不足で失敗した場合は、設定を直して同じタグのワークフローを再実行する。既存の draft Release を再利用する
   - タグ形式、`origin/main` への包含、version の不一致で失敗した場合は、再実行しても同じコミットを検査するため直らない。修正を main へマージし、タグを削除して新しいコミットに付け直す
   - 不要になった draft は手動で削除する
4. `lv-kit/schemata-public` の draft Release に、mac の `.dmg` / `.app.tar.gz` と Windows の `.exe`（NSIS）/ `.msi`、各 `.sig`、`latest.json` が揃っていることを確認し、動作確認してから手動で公開する。公開済みのタグには上書きしない。

### 事前準備（人間が行う）

| 準備 | 内容 |
|---|---|
| Environment | このリポジトリに `release` を作る。Deployment の対象を「タグ `studio-v*`」に限定し、必要なら承認者を付ける。以下の Secrets / Variables はすべてここに置く（リポジトリ全体には置かない） |
| GitHub App | `lv-kit/schemata-public` だけにインストールし、権限は Repository permissions の Contents: Read and write のみ。ワークフローが実行ごとに短命トークンを発行する |
| updater 鍵 | `pnpm tauri signer generate` で生成する。秘密鍵とパスワードは Secrets、公開鍵は Variable。**鍵を紛失・変更すると、配布済みアプリは更新できなくなる** |
| Apple | Developer ID Application 証明書（`.p12`）、公証用の Apple ID と app-specific password、Team ID |
| Azure Artifact Signing | アカウントと Certificate Profile を作り、署名権限を持つサービスプリンシパルを用意する |

### Secrets（Environment `release`）

| 名前 | 用途 |
|---|---|
| `RELEASE_APP_PRIVATE_KEY` | GitHub App の秘密鍵（PEM） |
| `TAURI_SIGNING_PRIVATE_KEY` | updater 署名の秘密鍵 |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 同パスワード |
| `APPLE_CERTIFICATE` | `.p12` を base64 にした値 |
| `APPLE_CERTIFICATE_PASSWORD` | `.p12` のパスワード |
| `APPLE_ID` | 公証に使う Apple ID |
| `APPLE_PASSWORD` | app-specific password |
| `AZURE_TENANT_ID` / `AZURE_CLIENT_ID` / `AZURE_CLIENT_SECRET` | Artifact Signing を呼ぶサービスプリンシパル |

### Variables（Environment `release`）

| 名前 | 用途 |
|---|---|
| `RELEASE_APP_CLIENT_ID` | GitHub App の Client ID |
| `TAURI_UPDATER_PUBKEY` | updater の公開鍵（`.pub` の中身） |
| `APPLE_SIGNING_IDENTITY` | 例: `Developer ID Application: 会社名 (TEAMID)` |
| `APPLE_TEAM_ID` | Apple Team ID |
| `AZURE_ARTIFACT_SIGNING_ENDPOINT` | 例: `https://jpe.codesigning.azure.net`（アカウントのリージョンに合わせる） |
| `AZURE_ARTIFACT_SIGNING_ACCOUNT` | Artifact Signing のアカウント名 |
| `AZURE_ARTIFACT_SIGNING_PROFILE` | Certificate Profile 名 |

### 構成の要点

- 署名用 Secrets は、確認ステップと `tauri-apps/tauri-action` のステップにだけ渡す。ログには出さない。
- 権限は `permissions: {}` を既定にし、チェックアウトするジョブだけ `contents: read` を付ける。サードパーティ Action はコミット SHA で固定する。
- `schemata-public` への書き込みには GitHub App の短命トークンだけを使う。`GITHUB_TOKEN` はこのリポジトリにしか書けない。
- Windows の `signCommand` と updater の公開鍵は、ビルド時に生成する `src-tauri/tauri.release.conf.json`（コミットしない）で上書きする。`signCommand` に入れる値は英数字と `.` `_` `:` `/` `-` に限定する。
- 配布先 Release の公開は手動。署名と公証が正しいことを確認する前に `releases/latest` を更新しない。
