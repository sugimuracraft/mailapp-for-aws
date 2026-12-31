# front/

`example-mail.net` ドメイン用メールサービスのフロントエンド。Angular 19 SPA で、Cognito サインイン後、着信メールの一覧・詳細表示・削除を行う。

バックエンド全体像はリポジトリ直下の `ARCHITECTURE.md` を参照。

## 技術スタック

| 項目 | 内容 |
|---|---|
| フレームワーク | Angular 19（standalone components、`@angular-devkit/build-angular:application` ビルダー） |
| UI | Angular Material 19（テーマ: `azure-blue`）、SCSS |
| 認証 | `amazon-cognito-identity-js`（Cognito User Pool / SRP サインイン） |
| メールパース | `postal-mime`（MIME 解析 → HTML / テキスト表示） |
| 言語 | TypeScript ~5.8、RxJS ~7.8、zone.js ~0.15 |
| テスト | Karma + Jasmine（`ng test`） |
| フォーマッタ | Prettier（`.prettierrc.json`、`npm run format`） |
| パッケージ更新 | npm-check-updates（`ncu` / `ncu -u` → `npm install --legacy-peer-deps`） |

## ディレクトリ構成

```
front/
├── README.md            ← このファイル
├── README_1.md          ← 初期セットアップ時のメモ（ng new 手順など、歴史的記録）
├── package.json         ← @angular/cli のみ（front/ 直下は薄く、実体は core/ にある）
└── core/                ← Angular アプリ本体（node_modules / dist もここ）
    ├── angular.json     ← ビルド設定（production/development の fileReplacements あり）
    ├── package.json     ← アプリ本体の依存関係・npm scripts
    ├── misc/            ← ローカル作業用。`.git/info/exclude` で除外
    └── src/
        ├── main.ts / index.html / styles.scss
        ├── app/
        │   ├── app.component.*          # ルート（RouterOutlet のみ）
        │   ├── app.config.ts            # HttpClient + authInterceptor、Router（withComponentInputBinding）
        │   ├── app.routes.ts            # ルーティング定義
        │   ├── components/
        │   │   ├── auth/
        │   │   │   ├── signin/          # サインイン画面（Material card + reactive form）
        │   │   │   ├── signout/         # サインアウト（email-list に埋め込み使用）
        │   │   │   └── renew-password/  # 管理者発行的パスワード再設定（newPasswordRequired フロー）
        │   │   └── email/
        │   │       ├── email-list/      # メール一覧（Material table、一括既読/削除、ページング）
        │   │       └── email-detail/    # メール詳細（postal-mime で本文パース）
        │   ├── guards/auth/             # authGuard（未ログインなら / へリダイレクト）
        │   ├── interceptors/auth/       # authInterceptor（全 HTTP に Cognito ID トークンを付与）
        │   └── services/
        │       ├── auth/auth.service.ts # Cognito 認証（signin/newPassword/signout、Subject ベースのイベント）
        │       └── email/email.service.ts # API 呼び出し（一覧/ページング/詳細/削除、結果をキャッシュ）
        └── environments/                # 環境別設定（gitignore 対象、後述）
```

## 画面とルーティング

| パス | コンポーネント | 認証 | 説明 |
|---|---|---|---|
| `/` | SigninComponent | 不要 | サインイン。ログイン済みなら自動で `/emails` へ。管理者発行的ユーザーは `/renew-password` へ誘導 |
| `/renew-password` | RenewPasswordComponent | 不要 | 初回ログイン時の新パスワード設定（`completeNewPasswordChallenge`） |
| `/emails` | EmailListComponent | 必要（authGuard） | メール一覧。未読（`new`）は太字スタイル。チェックボックスで複数選択 → 一括既読 / 一括削除。`?k=` ベースのページング（「次のページを取得」ボタン） |
| `/emails/:id` | EmailDetailComponent | 必要（authGuard） | メール詳細。`postal-mime` で MIME パースし、HTML ありなら `innerHTML` で表示（※サニタイズなし）、なければテキスト表示。Delete ボタンで削除して戻る |

## 認証まわりの仕組み

- **AuthService**（`amazon-cognito-identity-js`）
  - `signin()` → 成功で `onSignIn$`、失敗で `onError$`、管理者発行的ユーザーは `onNewPasswordRequired$` を emit
  - `newPassword()` → `completeNewPasswordChallenge` で初回パスワード確定
  - `getCurrentUser$()` / `isSignedin$()` → セッション確認（guard・interceptor から使用）
  - イベントは RxJS `Subject` で公開し、各コンポーネントが subscribe する構成
- **authGuard**: `isSignedin$()` が false なら `/` へリダイレクト
- **authInterceptor**: Cognito の ID トークンを `Authorization` ヘッダーに付与。セッションがなければ Unauthorized エラー
- Cognito のユーザー名はメールアドレス（`<user>@example-mail.net`）。バックエンドは `event.context.email` でユーザーを特定する

## API 呼び出し（EmailService）

API は API Gateway 経由の Lambda。レスポンスは `{ statusCode, body: "<JSON文字列>" }` 形式のため、フロント側で `JSON.parse(response.body)` している。

| メソッド | エンドポイント | 説明 |
|---|---|---|
| GET | `{api.url}/emails/` | 一覧取得（DynamoDB 50件/回、降順）。`?k=<receivedAt>` で ExclusiveStartKey ページング |
| GET | `{api.url}/emails/<messageId>/` | 詳細取得（本文含む）。未読ならバックエンド側で `read` に更新される |
| DELETE | `{api.url}/emails/<messageId>/` | メール削除 |

EmailService は取得済みの一覧をインスタンス変数にキャッシュする（`list$()` は 2 回目以降 API を叩かない。`stored` / `hasNext` / `lastEvaluatedKey` で状態管理）。

## 環境別設定（environments/）

`environment.ts` は gitignore されており（`src/environments/.gitignore`）、リポジトリには `environment.sample.ts` のみ残る。**クローン直後は sample をコピーして実値を入力する**。

| ファイル | 用途 |
|---|---|
| `environment.sample.ts` | 雛形（ダミー値）。cognito.userPoolId / clientId、api.url を定義 |
| `environment.ts` | 実運用設定（gitignore）。development/production ビルド時に fileReplacements で上書きされる |
| `environment.development.ts` | 開発用（dev 環境の Cognito / API） |
| `environment.production-*.ts` | 本番ドメイン向け。git 管理外 |

ビルド設定（`angular.json`）:
- `ng serve` → development 設定が適用（sourceMap あり、最適化なし）
- `ng build` → production がデフォルト。`environment.production.ts` に置換されるが、リポジトリには存在しないため実運用では上記 production-* ファイルを `environment.production.ts` として配置する運用と推測される
- budgets: initial 500kb 警告 / 1mb エラー

## 開発環境の起動

### Docker（リポジトリ標準）

ルート直下の `docker-compose.yml` の `front` サービスを使う。`front/core` がコンテナ内 `/code` にマウントされ、ポート **14200 → 4200** で公開される（Dockerfile: `docker/angular/Dockerfile`、node:20-slim）。

```sh
# リポジトリルートで
docker compose build front
docker compose up -d front

# 新規クローン直後（front/core/node_modules が無い場合）は、まずコンテナ内で依存をインストールする
docker compose exec front npm install --legacy-peer-deps

# コンテナ内で起動（working dir は /code = front/core）
docker compose exec front npm start   # = ng serve --host 0.0.0.0
```

ブラウザは `http://localhost:14200/` を開く。

> **⚠️ 依存関係はイメージに入っていない**: Dockerfile（`docker/angular/Dockerfile`）と
> Compose の起動手順は npm 依存をインストールしない（Chromium のみ）。`front/core` は
> ボリュームマウント（`/code`）のため、イメージ側に node_modules を置いてもマウントで隠れる。
> したがって**新規クローン後は必ず上記の `npm install --legacy-peer-deps`（コンテナ内で実行）が必須**。
> これを怠ると `ng` 自体が起動せず、`npm start` / `npm test` / `npm run build` がすべて失敗する。

### テスト・ビルドはコンテナ内で完結させる（ホストに Node をインストールしない）

karma + ChromeHeadless に必要な Chromium はイメージ内に恒久インストール済み
（`docker/angular/Dockerfile`、`CHROME_BIN=/usr/bin/chromium`、ADR-0009 E-1）。
ただし **npm 依存はイメージに入っていない**ため、`front/core/node_modules` は
コンテナ（Linux）用バイナリ前提で**各自がインストールする**（下記手順参照）。
node_modules はコンテナ（Linux）用バイナリ前提のため、
**テスト・ビルドは必ず front コンテナ内で実行する**（infra/ の Terraform と同じ運用方針）。

```sh
# リポジトリルートで
# 新規クローン直後（front/core/node_modules が無い場合）は、まずコンテナ内で依存をインストールする。
# Dockerfile / Compose の起動手順は依存をインストールしないため、これを怠ると ng が起動できない。
docker compose exec front npm install --legacy-peer-deps

docker compose exec front npm test -- --watch=false --configuration ci   # ユニットテスト（karma）
docker compose exec front npm run build                                  # プロダクションビルド
```

> node_modules が既に存在する場合はインストール手順は不要
> （`ls front/core/node_modules/.bin/ng` で確認できる。ホスト側に Windows / 別プラットフォーム用の
> node_modules がある場合も、コンテナ内でインストールし直すこと）。

> **⚠️ ホスト側（macOS）で直接 `ng test` / `ng build` を実行しないこと。**
> node_modules のプラットフォームバイナリ（sass-embedded / esbuild）が Linux 用のため、
> ホストではビルドが失敗する（"Dispatcher closed before compilation completed" 等）。

> **⚠️ Vite watcher に注意（macOS Docker Desktop）**: Angular v22 の dev サーバーは Vite ベースで、
> その watcher（inotify）は macOS Docker Desktop 上で**ホスト側ファイル変更を検知しない**。
> ホストで `front/core` を編集しても、コンテナ内の `ng serve` は stale なモジュールを供給し続ける
> （`index.html` のみリクエストごとにディスクから読み込み反映）。**ソース編集後は必ず `ng serve` を再起動すること。**
> なお `pkill -f "ng serve"` は自分自身の sh -c コマンドラインにマッチしてセルフキルするため、
> 再起動パターンは `pkill -f "ng [s]erve"` のように使う。（出典: ADR-0008 Phase 5 / ADR-0009 D-1）

### ローカル（Node.js 直）

```sh
cd front/core
npm install --legacy-peer-deps   # peer deps 冲突があるため legacy flag が必要（ncu 更新後の手順）
npm start                        # ng serve --host 0.0.0.0 → http://localhost:4200/
```

## npm scripts（front/core/package.json）

| script | 内容 |
|---|---|
| `start` | `ng serve --host 0.0.0.0`（開発サーバー） |
| `build` | `ng build`（production デフォルト、出力先 `dist/core`） |
| `watch` | `ng build --watch --configuration development` |
| `test` | `ng test`（Karma） |
| `format` | `npx prettier --write .` |

## 既知の留意点

- **新規クローンには `front/core/node_modules` が無い**: Dockerfile / Compose は依存をインストールしないため、
  `npm start` / `npm test` / `npm run build` の前にコンテナ内で `docker compose exec front npm install --legacy-peer-deps` を実行すること（上記「開発環境の起動」参照）
- `environment.*.ts` 群は gitignore のため、リポジトリには実値（Cognito ID・API URL）が入っていない前提
- `email-detail` は HTML メールを `[innerHTML]` でそのまま描画しており、サニタイズ（DomSanitizer 等）されていない
- `email-list` の一括既読は「詳細取得 API を ID 数分呼ぶ」実装（retrieve = 既読化をバックエンドが兼務）
- `app.routes.ts` にコメントアウトされた children ルート（`emails/:id` のネスト版）が残っている。現状はフラットな `emails/:id`
- `README_1.md` はプロジェクト生成時のメモ（`ng new core --no-standalone ...` と実際のコードが standalone で不一致など、歴史的記録として残置）
- `signout` コンポーネントは独立ルートを持たず、`email-list` 画面内に埋め込んで使用