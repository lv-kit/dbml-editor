# DBML Editor

DBML をテキストと ER 図の双方向で編集する Web アプリ。SvelteKit + Cloudflare Workers で動作し、Cloudflare D1 にプロジェクトを保存する。

デスクトップ版は `../dbml-studio/`。仕様の正本は `../docs/` を参照する。

- 全体像: [../docs/overview.md](../docs/overview.md)
- 認証・サインアップ: [../docs/authentication.md](../docs/authentication.md)
- 組織とメンバー権限: [../docs/organizations-and-members.md](../docs/organizations-and-members.md)
- プロジェクトとファイル連携: [../docs/projects.md](../docs/projects.md)
- エディタ・ダイアグラム: [../docs/dbml-editor.md](../docs/dbml-editor.md)
- DB スキーマ: [../docs/schema.md](../docs/schema.md)

## 認証の設定

認証は **Better Auth**（Google / Microsoft / メール magic link）で行う。セッションと認証情報は Cloudflare D1 に保存し、メールは Cloudflare Email Service の `EMAIL` binding から送信する。業務ユーザーの認可は Better Auth user ID によって行い、メールアドレス一致だけでは業務アカウントを紐付けない。

起動前に認証用の環境変数を設定する（雛形は `.env.example`）。ローカル D1 binding は `wrangler.jsonc` で設定する。Cloudflare へデプロイする場合は `wrangler.production.jsonc.example` を `wrangler.production.jsonc` にコピーし、Cloudflare で作成した D1 の ID を設定して、その config を明示して使う。

必須:

- `BETTER_AUTH_SECRET` — Better Auth の署名鍵（32文字以上のランダム文字列）
- `BETTER_AUTH_URL` — アプリの公開 URL

任意（ログイン方法の有効・無効）:

- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — Google OAuth を有効にする
- `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` — Microsoft OAuth を有効にする
- `AUTH_EMAIL_FROM` と Cloudflare `EMAIL` binding — メール magic link を有効にする

Cloudflare の Email binding 名は `EMAIL` とする。production 設定例には `send_email` binding と送信元 allowlist があるため、Email Service に登録した送信アドレスへ置き換える。ローカルの `wrangler.jsonc` には binding を設定しないため、ローカルではメールログインは無効になる。Wrangler local simulator が magic link をログに出すことを避けるためである。ログイン画面には設定済みの方式だけが表示される。

OAuth のリダイレクト URI は Better Auth の callback URL を各プロバイダへ登録する。メールリンクのコールバックはアプリ内の `/login/email-callback` を使う。登録済みメンバーは登録メール宛ての magic link を完了した場合だけ初回リンクされる。

## 利用方法

```sh
# install dependencies package
pnpm install
pnpm run db:migrate

pnpm run dev

# or start the server and open the app in a new browser tab
pnpm run dev -- --open
```

ローカル D1 にスキーマを適用するには `pnpm run db:migrate` を使う。D1 のローカルデータは Wrangler の `.wrangler/` 配下に保存される。アプリをコンテナで検証する場合は `docker compose up --build` を使う。

## 検証

```sh
pnpm run check      # wrangler types + svelte-kit sync + svelte-check
pnpm run lint       # prettier --check + oxlint
pnpm run test:unit --run
pnpm run test:e2e
```

`pnpm run check` は先に `wrangler types` で `worker-configuration.d.ts`（gitignore 対象）を生成するため、クリーンな clone でもそのまま実行できる。

コマンドの一覧と環境変数の詳細は [../docs/environment-and-operations.md](../docs/environment-and-operations.md) を参照する。
