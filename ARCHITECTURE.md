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
                 ▲
API Gateway (Cognito Authorizer) ── Lambda API (list/retrieve/delete)
                 ▲
       Angular SPA フロントエンド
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
| `handle-receive-ses-mail.mjs` | handleReceiveSESMail (SNS トリガー) | SES 受信通知を処理。ドメイン不一致・スパム/ウイルス検知のメールは `trash/` へ移動。正常メールは `users/<user>/new/<messageId>` として S3 にコピーし、DynamoDB にメタデータを Put。ユーザー名のエイリアスは `USERNAME_DELIMITER` で切り出し |
| `api/emails/list.mjs` | ExampleMailService-ListEmails | Cognito の `event.context.email` からユーザーを特定し、DynamoDB を Query（50件/降順、`k` クエリパラメータ = ExclusiveStartKey でページング） |
| `api/emails/retrieve.mjs` | ExampleMailService-RetrieveEmail | GSI `messageId-index` で検索 → S3 から本文取得 → 未読 (`new`) なら `read` にステータス更新＆S3 上移動（Copy+Delete） |
| `api/emails/delete.mjs` | ExampleMailService-DeleteEmail | DynamoDB レコードと S3 オブジェクトを削除 |

## データストア

### DynamoDB（`misc/0001-init/setup.md` 参照）

- 主キー: `user` + `receivedAt`
- LSI: `status-index` (user, status)
- GSI: `messageId-index` (messageId)
- 属性: user, receivedAt, status (`new`/`read`), messageId, from, subject

### S3

- バケット: `mailbox.example-mail.net`（SES からの PutObject のみ許可するバケットポリシー）
- キー構造: `users/<user>/{new|read}/<messageId>`（メール本文）、`trash/`（ゴミ箱）、`borrowing/`（SES の一時保存先）

### 環境変数（Lambda）

- `MAIL_DOMAIN_NAME`: 対象ドメイン（example-mail.net）
- `DYNAMODB_TABLE_NAME` / `S3_BUCKET_NAME` / `S3_REGION`
- `USERNAME_DELIMITER`: メールアドレスのエイリアス切り出し文字列

## セキュリティモデル

- 全 API Lambda が `event.context.email`（Cognito → API Gateway マッピング）でユーザーを特定
- `@example-mail.net` ドメイン検証と他ユーザーのメールへのアクセス拒否（ownership check）を実施
- フロントは `authGuard` + `auth.interceptor` で ID トークンを API Gateway に付与
- Cognito の email はメールアドレスそのもの（`<user>@example-mail.net`）で、ユーザー名は email のドメイン部を除いたもの

## フロントエンドの API 呼び出し（`EmailService`）

- `GET /emails/` — 一覧取得（`?k=<receivedAt>` でページング）
- `GET /emails/<messageId>/` — 詳細取得（本文含む）
- `DELETE /emails/<messageId>/` — 削除
- レスポンスは `{ statusCode, body: JSON.stringify(...) }` 形式なので、フロント側で `JSON.parse(response.body)` している点に注意

## センシティブ情報の扱い（git 管理外）

セキュリティ上の理由により、以下のファイルは **git リポジトリから除外**されている（`front/core/src/environments/.gitignore`）。クローン直後や AI 解析時はこれらが存在しない前提：

- `environment.ts` / `environment.development*.ts` / `environment.production*.ts` — 実ドメイン・Cognito ID 等の実環境設定を含むため（`front/core/src/environments/.gitignore` で除外）

リポジトリ内に残るのは **`environment.sample.ts`（ダミー値の雛形）のみ**。実環境の設定を再現する場合は、sample をコピーして実際の値（ドメイン、API URL、Cognito userPoolId / clientId 等）を入力する。このため、リポジトリ内の URL・ドメインはマスクされたダミー値と sample 値が混在しており、実値を参照する場合は各自の環境設定ファイルを確認すること。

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