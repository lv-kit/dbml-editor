# DBML Studio（デスクトップアプリ）

`dbml-studio/`。Tauri 2 + SvelteKit の SPA。認証・サーバ・DB を持たず、ローカルファイルだけで完結する。

## アプリ構成

| 項目 | 値 |
|---|---|
| 製品名 / バージョン | `dbml-studio` / `0.1.0` |
| バンドル識別子 | `com.stargazy.dbml-studio` |
| ウィンドウ初期サイズ | 800 × 600、タイトル `dbml-studio` |
| フロントエンド | `@sveltejs/adapter-static`（`fallback: index.html`）、`ssr = false` の SPA |
| 開発 URL | `http://localhost:1420` |
| ビルド出力 | `../build` を `frontendDist` として参照 |
| CSP | 設定済み（下記「CSP」節） |

Rust 側（`src-tauri/src/lib.rs`）は `dialog` / `fs` / `process` / `updater` プラグインを登録するだけで、独自コマンドは実装していない。`process` と `updater` はデスクトップのみ登録する。

### Tauri 権限（`src-tauri/capabilities/default.json`）

`main` ウィンドウに対して以下を許可する。

- `core:default`
- `core:window:allow-destroy`（未保存確認を経てウィンドウを閉じるため）
- `dialog:default`
- `fs:allow-read-text-file`, `fs:allow-write-text-file`
- `updater:default`, `process:allow-restart`（アップデートの確認とインストール後の再起動）

ファイルシステムへのアクセスはテキストファイルの読み書きに限定する。`fs:default` と `fs:scope` は付与しない。読み書きできるパスは、dialog plugin の `open` / `save` が選択パスを fs スコープへ動的に追加したものだけで、再起動すると消える。

### CSP（`tauri.conf.json` の `app.security`）

- 本番（`csp`）: `default-src 'self'`、`script-src 'self'`、`style-src 'self' 'unsafe-inline'`（CodeMirror が style 要素を挿入するため）、`img-src 'self' data: blob:`、`font-src 'self' data:`、`connect-src 'self' ipc: http://ipc.localhost`、`object-src 'none'`、`base-uri 'self'`、`form-action 'none'`、`frame-ancestors 'none'`。ビルド時に Tauri がインラインスクリプトのハッシュを追加する。
- 開発（`devCsp`）: Vite / SvelteKit の開発サーバ用に `script-src` へ `'unsafe-inline'`、`connect-src` へ `ws://localhost:1420` / `ws://localhost:1421`（HMR）を追加する。
- 更新の確認とダウンロードは Rust 側（updater plugin）が行うため、WebView の `connect-src` に外部ホストは含めない。

## 画面

### 開始画面

- ヘッダー: アプリ名（`DBML Studio`）と設定ボタン
- 選択カード2枚（`<button>`。アイコン・見出し・説明）:
  | 選択肢 | 振る舞い |
  |---|---|
  | 新規作成 | テンプレート（`users` テーブル: `id integer [primary key]` / `email varchar [not null, unique]` / `created_at timestamp`）を投入して編集画面へ |
  | ファイルを開く | ネイティブダイアログで既存 `.dbml` を開く |
- エラーは閉じるボタン付きのアラートで表示する

### 編集画面

- ヘッダー左: 開始画面に戻るボタン、現在のファイル名（ホバーでパスを表示）、保存状態（保存済み / 未保存 / 保存中）、「DBMLエラー」バッジ
- ヘッダー右: 新規 / 開く / 名前を付けて保存 / エクスポート（いずれも控えめなボタン。幅 1280px 未満ではアイコンのみ）、ヘルプ、設定、保存（主ボタン。ショートカット表記付き）
- DBML が不正な場合、ヘッダー下に警告バナーでパースエラー内容を表示する
- 本体は左にコードエディタ、右にダイアグラムの可変分割。仕様（分割比率・保存ショートカット）は [dbml-editor.md](dbml-editor.md)
- 保存ショートカットは設定ダイアログ表示中は無効

ファイル操作中（`isBusy`）は新規・開く・保存・名前を付けて保存・エクスポートを無効化する。保存ボタンは未保存の変更があるときのみ有効。

## ファイル操作（`src/lib/file-system.ts`）

| 操作 | 振る舞い |
|---|---|
| 開く | ネイティブダイアログ（`.dbml` フィルタ、単一選択）→ `readTextFile`。キャンセル時は何もしない |
| 保存 | 現在のパスがあれば、そのパスを変えずに `writeTextFile`。パスが無ければ「名前を付けて保存」に委譲する |
| 名前を付けて保存 | 保存ダイアログ（既定ファイル名は現在のファイル名）→ 選択パスへ書き込み、作業中ファイルを選択パスに切り替える。キャンセル時は何もしない |
| エクスポート | 保存ダイアログ（既定ファイル名は現在のファイル名）→ 選択パスへ現在の内容のコピーを書き込む。作業中ファイルのパス・ファイル名・保存状態は変えない。キャンセル時は何もしない |

- 書き込み先は保存ダイアログが返したパスそのもの。拡張子は補完しない
- 保存ダイアログの既定ファイル名だけは `ensureDbmlExtension()` で拡張子が `.dbml` でなければ付与し、`.dbml` フィルタを指定する
- ファイル名はパスの区切り（`/` と `\` の両方）で分解して末尾を取る。空なら `untitled.dbml`
- 新規作成時のファイル名は `untitled.dbml`、パスは未設定

### 未保存の変更の確認

未保存の変更（`isEdited`）があるとき、次の操作の前に変更を破棄してよいか確認する。キャンセルすると操作を中止する。

| 操作 | 確認方法 |
|---|---|
| 新規作成（開始画面・編集画面） | Tauri では警告種別のネイティブ確認ダイアログ、それ以外は `window.confirm` |
| 開く（開始画面・編集画面） | 同上 |
| ウィンドウを閉じる | Tauri では `onCloseRequested` でネイティブ確認ダイアログを出し、承認時のみ閉じる。それ以外は `beforeunload` でブラウザ標準の確認を出す |

確認ダイアログの表示中は新規・開くなどのファイル操作を無効化する。Tauri で閉じる前の確認を登録できなかった場合は、その旨をエラーアラートに表示する。確認文言は現在のロケールに従う。

### Tauri 以外の実行環境（ブラウザで開発サーバを見る場合）

`isTauri()` が偽のとき「開く」は非表示の `<input type="file" accept=".dbml,text/plain">` にフォールバックする。読み込んだ内容はパスなし（`path: null`）として扱うため、以後の「保存」は必ず「名前を付けて保存」になる。保存・名前を付けて保存・エクスポートはネイティブダイアログとファイル書き込みを必要とするため、非 Tauri 環境ではネイティブ API を呼ばずに `Tauri環境ではないため、ネイティブファイルダイアログを使用できません` を投げ、共通ハンドラがエラーとして表示する。開く用のネイティブダイアログ関数を非 Tauri 環境で直接呼んだ場合も同じエラーを投げる。

### エラー表示

すべてのファイル操作は共通ハンドラを通し、失敗時に `{操作別の文言}: {エラーメッセージ}` をアラートに表示する。文言は現在のロケールに従う（例: `ファイルを開けませんでした` / `保存に失敗しました`）。`Error` でない例外は `不明なエラー`（ローカライズ済み）とする。

## 国際化（`src/lib/i18n.ts`）

- 対応ロケール: `ja` / `en` / `es`
- 決定順: `localStorage` の `locale` が有効値ならそれ → ブラウザ / OS 言語の言語部分（`ja-JP` → `ja`）が有効値ならそれ → **既定 `ja`**
- 変更時は `document.documentElement.lang` を更新し、`localStorage` に保存する
- メッセージは3ロケール分を同一構造で定義し、型で網羅性を担保する（`satisfies Record<Locale, Record<string, string>>`）
- 対象範囲: アプリ名、メニュー・ボタン、設定ダイアログ、ヘルプ、エラー文言、ダイアグラムの空状態・エラー見出し、テンプレートのコメント文

## テーマ（`src/lib/theme.ts`）

- 設定値: `light` / `dark` / `system`（既定 `system`）
- 保存キー: `themePreference`
- **旧キー `darkMode` からの移行**: `themePreference` が無効なとき、`darkMode === 'true'` なら `dark`、`'false'` なら `light`、それ以外は `system` とする。解決後の値は `themePreference` に書き戻す
- `system` のときは `prefers-color-scheme: dark` を購読し、OS 設定の変更に追従する（`light` / `dark` 固定時は追従しない）
- 適用は `<html>` の `dark` クラスのトグル。コードエディタとダイアグラムの配色にも連動する

## 設定ダイアログ

- 「一般」セクションに **言語** と **テーマ** の選択を持つ
- Tauri 実行時のみ **アップデート** の行を表示する（ブラウザでは非表示）。詳細は「アップデート」節
- 閉じると設定ボタンにフォーカスを戻す（`tick()` 後に `focus()`）
- 変更は即時反映され、`localStorage` に保存される

## アップデート（`src/lib/updater.ts`、`UpdateSection.svelte`）

設定ダイアログの「アップデート」行から手動で確認する。起動時の自動確認はしない。

| 状態 | 表示と操作 |
|---|---|
| 初期 | 「更新を確認」ボタン |
| 確認中 | 「確認中...」。ボタンは無効 |
| 最新 | 「最新バージョンです」 |
| 更新あり | 「バージョン {version} が利用できます」と「更新して再起動」ボタン |
| インストール中 | ダウンロード進捗（総量が分かるときは %）。ボタンは無効 |
| 失敗 | `role="alert"` で `{操作別の文言}: {エラーメッセージ}`。確認失敗は再度「更新を確認」、インストール失敗は再度「更新して再起動」で再試行できる |

- 更新情報は `tauri.conf.json` の `plugins.updater.endpoints`（`https://github.com/lv-kit/schemata-public/releases/latest/download/latest.json`）から取得する。Release は draft では `latest` にならないため、公開するまで配信されない。
- 更新ファイルは `plugins.updater.pubkey` の公開鍵で署名検証する。署名検証に失敗した更新はインストールしない。リポジトリの `pubkey` は空で、リリースビルドが Variable `TAURI_UPDATER_PUBKEY` から注入する（[environment-and-operations.md](environment-and-operations.md)）。`pubkey` が使われるのは署名検証だけなので、更新の確認の成否は `pubkey` に左右されない。配布先に公開済みの Release があり、`latest.json` に新しいバージョンがあれば「バージョン {version} が利用できます」と表示され、「更新して再起動」でダウンロードした後、署名検証でインストールに失敗する。公開済みの Release がなければ `latest.json` が 404 になり、確認が失敗する。
- 「更新して再起動」は、未保存の変更（`isEdited`）があるとき、インストール前に破棄してよいかを確認する（新規作成・開くと同じ確認）。キャンセルするとインストールしない。
- インストール中は設定ダイアログを閉じられない（Escape・背景クリック・閉じるボタンを無効にする）。あわせて背面のページを `inert` にし、フォーカスをダイアログへ戻す。確認後にエディタを編集して未保存の変更が再起動で消えるのを防ぐため。
- インストールに成功したら `relaunch()` でアプリを再起動する。失敗時は再起動しない。
- 非 Tauri 環境で `checkForUpdate()` を呼ぶと `Tauri環境ではないため、アップデートを確認できません` を投げる。

## 検証

`pnpm run check`（`svelte-kit sync` + `svelte-check`）、`pnpm run test`（Vitest）。ユニットテストは `dbml-validator` / `tauri-security`（CSP と fs 権限の設定検査）/ `file-system` / `unsaved-changes` / `updater` / `i18n` / `theme` / `dbml-diagram-parser` / `dbml-diagram-layout` に存在する。
