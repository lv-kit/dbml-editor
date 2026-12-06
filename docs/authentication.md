# 認証とサインアップ

対象は `web/` のみ。`dbml-studio/` に認証はない。認証基盤は Better Auth、認証データは Cloudflare D1 に保存する。

## ログイン方式

| ID          | 表示名    | 実装                   | ログイン有効条件                                              | 新規登録有効条件                     |
| ----------- | --------- | ---------------------- | ------------------------------------------------------------- | ------------------------------------ |
| `google`    | Google    | Better Auth OAuth      | `GOOGLE_CLIENT_ID` と `GOOGLE_CLIENT_SECRET` が設定済み       | OAuth設定と Email Service が設定済み |
| `microsoft` | Microsoft | Better Auth OAuth      | `MICROSOFT_CLIENT_ID` と `MICROSOFT_CLIENT_SECRET` が設定済み | OAuth設定と Email Service が設定済み |
| `email`     | Email     | Better Auth magic link | `EMAIL` binding と `AUTH_EMAIL_FROM` が設定済み               | 同左                                 |

ログイン画面はログイン可能な方式だけを表示する。OAuth は既存ユーザーのログイン用にメール送信未設定でも利用できるが、新規登録にはメール所有確認が必要なため、メール送信未設定なら新規登録は完了できない。認証 API は `/api/auth/*`。

メールリンクは Cloudflare Email Service の `EMAIL.send()` から送信する。メールアドレスの所有を検証するため、magic link は一度限りで有効期限付きとする。Google と Microsoft の profile は、プロバイダーが返す `email_verified` にかかわらず未確認として扱う。OAuth の email 一致や `emailVerified` だけでは業務ユーザーを紐付けない。

メール所有確認前は業務アカウントを作成できない。OAuth で登録を開始した user は、`/signup` からそのメール宛ての magic link を要求し、確認後に登録を続ける。未リンク業務メンバーと同じ email の OAuth session には登録メール宛ての magic link を案内する。

メール確認時に Better Auth が未確認 user の OAuth account と session を削除する。確認済みsessionから `/login/email-callback` で Google または Microsoft のアカウントを明示的に連携できる。Google / Microsoft のemail一致による暗黙連携は無効で、providerを連携するには現在の確認済みsessionが必要である。

認証失敗のcallbackは `/login` に遷移する。期限切れ・使用済みリンク、OAuth失敗、連携失敗は、エラーコードを表示せず固定メッセージで案内する。

## セッションと業務ユーザー

Better Auth が発行する HTTP-only Cookie を `hooks.server.ts` で検証し、Better Auth user と session を `locals` に設定する。`BETTER_AUTH_SECRET` または `BETTER_AUTH_URL` が未設定の場合と、session の取得に失敗した場合は未ログインとして扱う。認可は業務 `user.auth_user_id` と Better Auth user ID の一致で判定する。メールアドレスだけで業務データへのアクセスを許可しない。

組織メンバー管理で追加された業務ユーザーは、認証 user ID が未設定のまま `member` として作成する。登録メールアドレスに送信した magic link の検証が成功した場合だけ、未リンクの業務ユーザーと Better Auth user を初回のみ原子的に紐付ける。OAuth ログイン、検証状態だけの確認、別アカウント、既にリンク済みの行、削除済みの行からは紐付けない。管理者・オーナー権限はメール確認後に付与する。紐付け後の認可は Better Auth user ID のみで行う。

magic link の検証が成功すると、そのメールアドレスの Better Auth user の `session_epoch` を 1 増やし、同じ世代だった OAuth account も新しい世代へ更新する。同時に古い世代の session を削除するため、他の端末の session は以後のリクエストで未ログインとして扱われる。削除前に読み込まれた古い世代の session も認証 API で無効と判定され、`/get-session` は Cookie を削除して `null` を返す。OAuth callback と provider 連携は、開始時の session と同じ世代の account でなければ account の作成・更新や session の発行を行わない。同じメールアドレスに対する magic link 検証・OAuth account 作成・session 発行は `auth_email_lock` で直列化し、処理中の重複リクエストは拒否する。

新しい業務ユーザーの登録では、emailVerified が true の Better Auth session だけを受け入れ、認証済み user ID を業務ユーザー行へ直接保存する。未確認のOAuth sessionでは組織作成や業務アカウント登録を行えない。

## 画面遷移と認可（web/）

| ルート                                 | 未認証                         | 業務ユーザー未リンク                                    | 業務ユーザー登録済み             |
| -------------------------------------- | ------------------------------ | ------------------------------------------------------- | -------------------------------- |
| `/`                                    | → `/login`                     | → `/signup`                                             | → `/projects`                    |
| `/login`                               | ログイン画面                   | → `returnTo`（既定 `/projects`）                        | → `returnTo`（既定 `/projects`） |
| `/signup`                              | → `/login?returnTo=/signup`    | emailVerified=falseなら確認リンク、trueなら利用形態選択 | → `/projects`                    |
| `/signup/organization`                 | → `/login?returnTo=<現在パス>` | email確認後に組織情報入力                               | 同左                             |
| `/signup/account`                      | → `/login?returnTo=<現在パス>` | email確認後にアカウント情報入力                         | → `/projects`                    |
| `/projects`, `/projects/[id]`          | → `/login`                     | → `/signup`                                             | 表示                             |
| `/organizations`, `/organizations/new` | → `/login?returnTo=<現在パス>` | → `/signup`（一覧のみ）                                 | 表示                             |
| `/doc`, `/doc/*`                       | 表示（公開）                   | 表示（公開）                                            | 表示（公開）                     |
| `/invitations`                         | → `/login?returnTo=<現在パス>` | 空の一覧                                                | 自分宛ての招待を表示             |

業務ユーザー未登録の判定は、`auth_user_id` が Better Auth user ID に一致する有効な `user` 行がないこと。

### returnTo のオープンリダイレクト対策

ログイン済みで `/login` を開いた場合でも、次のときは遷移せずログイン画面を表示する。

- `error` パラメータがある（認証失敗の案内を表示する）
- session の email が未リンクの業務ユーザーと一致する（登録メール宛ての magic link を案内する）

`/login` の `returnTo` は `/` で始まり `//` で始まらない相対パスだけを許可する。空、不正、プロトコル相対 URL、外部オリジンの場合、ログイン済みの遷移では `/projects`、ログイン画面からのログイン後の遷移先では `/signup` を使う。使用時は `pathname + search + hash` のみを使う。

## サインアップフロー

```
/signup（メール所有確認。emailVerified=falseの場合は確認リンクを送信）
↓ 確認済みsession
利用形態の選択
├── 個人利用 → /signup/account?userType=personal
└── 法人利用 → /signup/organization → /signup/account?userType=corporate
                                    → /projects
```

### `/signup/organization`（法人の組織情報入力）

- 入力: 組織名 `name`、スラッグ `slug`
- 検証: `name` 必須（trim 後非空）、`slug` 必須、`slug` は `/^[a-z0-9-]+$/`
- `slug` が既存の組織（論理削除済みを含む）と重複する場合は `409 このスラッグは既に使用されています`
- この段階では組織を作成しない。trim 済みの `name` と `slug` を、Better Auth user ID とともに署名付き Cookie `pending_organization`（HttpOnly、Secure、SameSite=Lax、有効期限10分）に保存し、`/signup/account?userType=corporate` へ遷移する
- 途中で登録をやめても組織は残らない

### `/signup/account`（業務ユーザー登録）

- 入力: 名前 `name`、`userType`（`personal` / `corporate`）
- email は認証セッションの値を正規化して使い、フォーム値は使わない
- Better Auth user ID を `auth_user_id` に保存する
- emailVerified が true のBetter Auth sessionを必須とする
- 個人ユーザーは組織に所属しない `member` として作成する
- 法人ユーザーは `pending_organization` Cookie が必須。Cookie が無い・改ざん・期限切れ・別の Better Auth user ID 宛ての場合は `403 組織登録の手続きが無効です。最初からやり直してください`
- 法人ユーザーは、Cookie の組織と、その組織の `owner` となる業務ユーザーを1つの D1 batch で作成する。どちらかが失敗すれば両方とも作成しない。成功したら Cookie を削除する
- Cookie 発行後に同じ `slug` の組織が作られていた場合は `409 このスラッグは既に使用されています。法人情報の入力からやり直してください`
- 登録済み判定は Better Auth user ID の一致で行う。論理削除された業務ユーザーと同じ Better Auth user ID でも、新しい業務ユーザーとして登録できる
- 同じ Better Auth user ID の業務ユーザーが既にあれば `/projects` へ遷移する。同じメールアドレスの業務ユーザーが既にあれば `403 登録済みのメールアドレスです。登録メール宛てのログインリンクで認証してください。` を返す。事前確認の後に同時の登録で DB の一意制約に違反した場合も、同じ結果にする

組織の管理者・オーナー権限は、メール確認が完了して業務ユーザーが Better Auth user ID に紐付いた後にだけ設定できる。確認前の招待行は `member` 権限で保持する。

## ログアウト

Better Auth の `/api/auth/sign-out` API でセッションを失効させる。共通ヘッダーのアカウントメニューの「ログアウト」から `authClient.signOut()` を呼び、成功したらロード結果を無効化して `/login` へ遷移する。失敗時はメニュー内に `ログアウトに失敗しました。もう一度お試しください。` を表示し、ボタンを再度押せる状態に戻す。

## 共通ヘッダー（web/）

ログイン済みで、次のいずれにも当たらないページに表示する（判定は `web/src/lib/app-navigation.ts`）。

- `/login`、`/signup`、`/demo`、`/doc` 配下（`/doc` は専用ヘッダーを持つ公開ドキュメント）
- エディタ画面 `/projects/<id>`（専用ツールバーを持つ）

内容はロゴ（`/projects` へのリンク）、ナビゲーション（プロジェクト / 組織。現在のセクションに `aria-current="page"`）、テーマ切替、アカウントメニュー（名前・メールアドレス・ログアウト）。アカウントメニューは Escape またはメニュー外のクリックで閉じる。
