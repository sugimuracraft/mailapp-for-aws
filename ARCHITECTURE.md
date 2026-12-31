# Architecture

このドキュメントは、AI アシスタントや開発者がプロジェクト全体像を効率的に把握するための概要文書です。

## 目的

`example-mail.net` ドメイン用の**サーバーレス・メール（受信箱）サービス**。
AWS 上で動作し、Cognito 認証付きの Web UI から着信メールを閲覧・削除できる。

## アーキテクチャ全体像

```
外部メール ──> SES (example-mail.net 受信)
                 │ S3 に一時保存 (borrowing/) + SNS通知
                 ▼
            Lambda: handleReceiveSESMail
                 │ スパム/ウイルス判定 → users/<user>/new/ に振り分け
                 ▼
       S3 (メール本文) + DynamoDB (メタデータ)
                 │
                 └─ S3 イベント通知 (users/ prefix・ObjectCreated)
                      → Lambda: SlackNotify（設定済みなら）Slack 通知（best effort）──> Slack API
                 ▲                    ▲
API Gateway (Cognito Authorizer) ── Lambda API (list/retrieve/delete + settings/slack)
                 ▲                            │ settings テーブル（Slack 連携設定）
       Angular SPA フロントエンド ◀────────────┘
```

## ディレクトリ構成

| パス | 内容 |
|---|---|
| `front/core` | **フロントエンド**: Angular 19 + Material。`amazon-cognito-identity-js` で Cognito サインイン、`postal-mime` で MIME パース。サインイン/パスワード再設定/メール一覧（ページング付き）/メール詳細の画面構成 |
| `lambda-functions` | **Lambda 関数** (Node.js, ESM `.mjs`, AWS SDK v3) |
| `misc/0001-init` | 初期セットアップ手順 (`setup.md`)、初版 Lambda 実装 (`v1.js`) |
| `misc/sam-examples` | AWS SAM のサンプルコード（参考資料。本体のインフラ定義ではない） |
| `docker` | Angular 開発用 Dockerfile（`docker-compose.yml` でポート 14200 で起動） |

## Lambda 関数（`lambda-functions/`）

| ファイル | 名前 | 説明 |
|---|---|---|
| `handle-receive-ses-mail/index.mjs` | handleReceiveSESMail (SNS トリガー) | SES 受信通知を処理。ドメイン不一致・スパム/ウイルス検知のメールは `trash/` へ移動。正常メールは `users/<user>/new/<messageId>` として S3 にコピーし、DynamoDB にメタデータを Put。ユーザー名のエイリアスは `USERNAME_DELIMITER` で切り出し。**Slack 通知は行わない**（ADR-0011 D-3 改訂: 下記 SlackNotify Lambda が S3 イベントで担当） |
| `slack-notify/index.mjs` | `<project>-SlackNotify` (S3 トリガー) | メールバケットの `users/` プレフィックス ObjectCreated をトリガーに新規メールを通知（ADR-0011 D-3 改訂 / レビュー後修正 2026-12-31）。`users/<user>/new/<messageId>` 形式のみ処理し、settings が有効なら送信。S3 イベントと DynamoDB Put の競合に備え messageId を GSI `messageId-index` 経由でリトライ探索（1 秒間隔・最大 4 回。LastEvaluatedKey でページング継続 — DynamoDB は Limit をフィルターより先に適用するため主キーテーブル Query は古いメール 5 件以上のユーザーで使えない / レビュー後修正5）。`from` / `subject` は Slack mrkdwn をエスケープ（D-6）。best effort: 例外を投げず、失敗は通知の欠落・重複のみ（メール配信に影響しない） |
| `api/emails/list.mjs` | ExampleMailService-ListEmails | Cognito Authorizer の claims（AWS_PROXY 形式: `requestContext.authorizer.claims.email`）からユーザーを特定し、DynamoDB を Query（50件/降順、`k` クエリパラメータ = ExclusiveStartKey でページング） |
| `api/emails/retrieve.mjs` | ExampleMailService-RetrieveEmail | GSI `messageId-index` で検索 → S3 から本文取得 → 未読 (`new`) なら `read` にステータス更新＆S3 上移動（Copy+Delete） |
| `api/emails/delete.mjs` | ExampleMailService-DeleteEmail | DynamoDB レコードと S3 オブジェクトを削除 |
| `api/settings/slack.mjs` | example-mailMailService-SettingsSlack | Slack 連携設定の CRUD + テスト通知（ADR-0011 D-5）。`event.httpMethod` による内部ルーティング: GET（状態取得・トークンはマスク）/ PUT（`auth.test` 検証後に保存）/ DELETE（連携解除）/ POST `/test`（テスト通知）。Slack API は Node.js 20 組み込み `fetch` + AbortController（~5 秒）で呼ぶ。**「1 操作 = 1 関数」慣習からの意図的な逸脱**（同一リソースの CRUD で検証・マスク処理を共有するため） |

## データストア

### DynamoDB（`misc/0001-init/setup.md` 参照）

**mail テーブル**（メールメタデータ）:

- 主キー: `user` + `receivedAt`
- LSI: `status-index` (user, status)
- GSI: `messageId-index` (messageId)
- 属性: user, receivedAt, status (`new`/`read`), messageId, from, subject

**settings テーブル**（`<project_name>-settings`・ADR-0011 D-4。メール一覧の Query に混入させないため mail テーブルと分離）:

- 主キー: `user` (S) のみ（Cognito email のローカルパート。mail テーブルと同じキー方式）
- 属性: `slack` ネスト object（`enabled` / `botToken`（⚠️ 秘密・API レスポンスにはマスクのみ）/ `teamId` / `teamName` / `destinationType`（`dm` | `channel`）/ `destinationId` / `updatedAt`）。将来の通知種はネスト object 追加で拡張可能
- アクセス: api_lambda（Get/Put/Delete）/ notify_lambda（Get のみ。SlackNotify Lambda 用・ADR-0011 D-3 改訂）。機能ごとにネスト object とする

### S3

- バケット: `mailbox.example-mail.net`（SES からの PutObject のみ許可するバケットポリシー）
- キー構造: `users/<user>/{new|read}/<messageId>`（メール本文）、`trash/`（ゴミ箱）、`borrowing/`（SES の一時保存先）

### 環境変数（Lambda）

- `MAIL_DOMAIN_NAME`: 対象ドメイン（example-mail.net）
- `DYNAMODB_TABLE_NAME` / `S3_BUCKET_NAME` / `S3_REGION`
- `USERNAME_DELIMITER`: メールアドレスのエイリアス切り出し文字列
- `DYNAMODB_SETTINGS_TABLE_NAME` / `WEB_APP_URL`（Slack 通知リンク用。ADR-0011 D-6）/ `CORS_ALLOW_ORIGIN`（Lambda 側 CORS ヘッダ。ADR-0011 Phase 2 追修正）

## セキュリティモデル

- 全 API Lambda が Cognito Authorizer の claims（AWS_PROXY 形式: `requestContext.authorizer.claims.email`。旧マッピングテンプレート形式 `event.context.email` は後方互換フォールバックとして残存）でユーザーを特定
- `@example-mail.net` ドメイン検証と他ユーザーのメールへのアクセス拒否（ownership check）を実施
- settings テーブルは PK=user によりユーザー間分離（自分以外の設定を読めない。cross-access は設計上不可）
- Slack Bot Token は DynamoDB の SSE（at-rest）で保管し、API レスポンスにはマスクのみ返す（ADR-0011 D-4）。保存時は `xoxb-`（Bot Token）のみ受け付け、User Token（`xoxp-`）等による本人権限での投稿を防止（ADR-0011 D-2 改訂）
- Slack 通知の `from` / `subject` は mrkdwn エスケープを適用し、件名経由のメンション / 偽装リンクを無効化（ADR-0011 D-6 改訂）
- API エラー応答には内部例外の詳細を含めない（保存失敗 500 は固定メッセージのみ。テスト通知 400 は Slack エラーコード（小文字 snake_case）のみ透過）。詳細は CloudWatch Logs にのみ記録（ADR-0011 レビュー後修正2）
- フロントは `authGuard` + `auth.interceptor` で ID トークンを API Gateway に付与
- Cognito の email はメールアドレスそのもの（`<user>@example-mail.net`）で、ユーザー名は email のドメイン部を除いたもの

## フロントエンドの API 呼び出し（`EmailService` / `SettingsService`）

- `GET /emails/` — 一覧取得（`?k=<receivedAt>` でページング）
- `GET /emails/<messageId>/` — 詳細取得（本文含む）
- `DELETE /emails/<messageId>/` — 削除
- `GET /settings/slack` — Slack 連携状態の取得（マスク済みトークン / teamName / 送信先。未連携なら `{ configured: false }`）
- `PUT /settings/slack` — Slack 連携の作成 / 更新（`auth.test` 検証後に保存）
- `DELETE /settings/slack` — Slack 連携の解除
- `POST /settings/slack/test` — テスト通知の送信（ADR-0011 D-5）
- レスポンスは `{ statusCode, body: JSON.stringify(...) }` 形式なので、フロント側で `JSON.parse(response.body)` している点に注意

## センシティブ情報の扱い（git 管理外）

セキュリティ上の理由により、以下のファイルは **git リポジトリから除外**されている（`front/core/src/environments/.gitignore`）。クローン直後や AI 解析時はこれらが存在しない前提：

- `environment.ts` / `environment.development*.ts` / `environment.production*.ts` — 実ドメイン・Cognito ID 等の実環境設定を含むため（`front/core/src/environments/.gitignore` で除外）

リポジトリ内に残るのは **`environment.sample.ts`（ダミー値の雛形）のみ**。実環境の設定を再現する場合は、sample をコピーして実際の値（ドメイン、API URL、Cognito userPoolId / clientId 等）を入力する。このため、リポジトリ内の URL・ドメインはマスクされたダミー値と sample 値が混在しており、実値を参照する場合は各自の環境設定ファイルを確認すること。

### md ドキュメントに固有値を書かない（ドキュメント規約）

**git 管理下**の Markdown ドキュメント（ADR・README・scripts 配下の文書を含む、本ドキュメントも対象）に、実環境固有の値（以下「固有値」）を**書かない**:

- AWS アカウント ID（12 桁）およびそれを含む IAM プロファイル名
- 実プロジェクト名・実ドメイン名（旧プロジェクトの識別子を含む）
- Slack ワークスペース名・チーム ID・ユーザー / チャンネル ID 等
- Cognito user pool / client ID、CloudFront ディストリビューション ID 等の実リソース識別子
- プロジェクト名プレフィックス付きの実リソース名（DynamoDB テーブル名 / Lambda 関数名 / S3 バケット名等）
- ユーザー名（メールアドレス・S3 キー・IAM プリンシパルパス等）、ローカル絶対パス

代わりに**汎用プレースホルダ**を使う。本リポジトリの慣例は `example-mail` / `example-mail.net` と
アングルブラケット placeholder（`<aws-account-id>`・`<mailbox-bucket>`・`<user>` 等）。
（例: テーブル名 `example-mailMailService-settings`、ドメイン `mailapp.example-mail.net`、
環境バリアントは `environment.production-<project>.ts` の形）。実値は gitignore 対象のファイル
（`environment.*.ts`・`terraform.tfvars` 等）と実際の AWS リソース上にのみ置き、md では
カテゴリ名・プレースホルダで参照する。

> 注: 対象の基準は **git 管理下か否か**。git 管理外（gitignore 済み・例: `misc/env-list.md`）の
> ドキュメントには実値を置いてよい。コード / Terraform 設定は本規約の対象外（実値の source of
> truth）。git 管理下の既存文書はサニタイズ済み（2026-12-30）。

## インフラ構築方法

- **インフラはコンソール手動構築**（SAM/CDK/Terraform のテンプレートは未整備。`misc/sam-examples` は参考サンプルのみ）
- 詳細な手順は `misc/0001-init/setup.md`（S3 バケット、DynamoDB、IAM、Lambda、SNS、SES ドメイン検証・受信ルールまで記載）
- `misc/0001-init/v1.js` は初版の Lambda 実装（ハードコード版）。`lambda-functions/handle-receive-ses-mail.mjs` が環境変数化された発展版

## Terraform state の管理（S3 バックエンド）

Terraform によるインフラ管理（`infra/`）の state は **S3 バックエンド**で管理する（ADR 0010・2026-12-28 移行済み）。

- **保存先**: `s3://mailapp-terraform-state-<account-id>/terraform.tfstate`
- **ロック**: S3 ネイティブロック（`use_lockfile = true`）。DynamoDB ロックテーブルは不要。
  ロック残留時は `terraform force-unlock <LOCK_ID>`（LOCK_ID はエラーメッセージに記載）
- **保護**: バージョニング有効（旧バージョンから復旧可能）/ 公開ブロック全項目 true /
  デフォルト暗号化 SSE-S3（AES256）/ TLS のみバケットポリシー
- **backend 設定**: `infra/backend.tf`（サンプル `infra/backend.tf.example` からコピー・gitignore 済み）。
  state バケット自体は Terraform 管理外（bootstrap）で作成する
- **環境切り替え**: `AWS_PROFILE` + `infra/backend.tf` + `infra/terraform.tfvars` の **3 点セット**で行う
  （手順は ADR 0010 T-14。片方だけの切替は誤アカウント操作または init 失敗の原因になる）

### state の復旧手順（S3 の state が破損・紛失した場合）

1. 手動退避バックアップ `infra/terraform.tfstate.pre-s3-20261228`（gitignore 済み）から直接戻す:
   ```sh
   aws s3 cp infra/terraform.tfstate.pre-s3-20261228 \
     s3://mailapp-terraform-state-<aws-account-id>/terraform.tfstate
   ```
   （バージョニング有効のため S3 側の旧バージョンからも復元可能）
2. または `terraform state push -force infra/terraform.tfstate.pre-s3-20261228`
   ※ 移行時に lineage が再発行されているため **`-force` が必須**。push 前に state の内容照合を行うこと。

## 既知の留意点

- `front/core/misc/account.md` に平文のアカウント情報が残っている（`.gitignore` は `.DS_Store` のみ）
- `retrieve.mjs` / `delete.mjs` に空の `console.info();` という残骸あり
- IAM / DynamoDB / Lambda の詳細設定は `setup.md` 内の TODO が残っている箇所あり