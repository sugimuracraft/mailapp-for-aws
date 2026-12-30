# ADR: 既存 AWS リソースとの整合と import 戦略

- 日付: 2026-12-26（更新: 2026-12-27）
- 状態: **方針転換完了・terraform レシピ修正済み・plan 結果 `Plan: 55 to add, 16 to change, 0 to destroy.`**

## 背景

example-mail.net のメールサービスは既に AWS 上で稼働しており、Terraform で管理する前に
既存リソースとの差分を把握し、import または再作成の戦略を決定する必要がある。
このステップでは、あくまで既存リソースを保持する。
terraform レシピ側の terraform.tfvars を既存リソースに合わせる。（命名規則違反もあるが、既存リソース側を優先）

## 方針転換（2026-12-27）

**以前**: 「import or 差異があればリストアップして次のステップで対応」
**現在**: 「既存リソースに合うよう terraform レシピを修正」

具体的には:
1. 既存リソースの命名・設定に terraform レシピを合わせる（変数化して tfvars で指定）
2. `ignore_changes` は最小限に抑え、可能な限り差分を解消する
3. 既存リソースの削除・再作成は行わない

## terraform レシピ修正内容（2026-12-27）

### 変数の追加（`infra/variables.tf`）
| 変数名 | 説明 | デフォルト |
|---|---|---|
| `ses_lambda_role_name` | SES 受信処理 Lambda の実行ロール名 | `<project_name>-lambda-ses` |
| `api_lambda_role_name` | API Lambda の実行ロール名 | `<project_name>-lambda-api` |
| `cognito_user_pool_name` | Cognito User Pool 名 | `<project_name>-mail-users` |
| `cognito_client_name` | Cognito アプリクライアント名 | `<project_name>-web` |
| `cloudfront_oac_id` | CloudFront OAC ID（既存指定用） | `null`（新規作成） |

### IAM ロールの分離（`infra/iam.tf`）
- 旧: `aws_iam_role.lambda`（共通ロール 1 つ）
- 新: `aws_iam_role.ses_lambda` + `aws_iam_role.api_lambda`（SES 用 / API 用で分離）
- 既存ロール名に変換: `LambdaHandleReceiveSESMail`, `LambdaHandleServiceAsAPIBackend`

### Cognito の修正（`infra/cognito.tf`）
- `name` を `coalesce(var.cognito_user_pool_name, ...)` に変更
- `email_configuration` を `DEVELOPER`（SES 経由）に変更
- `admin_create_user_config.allow_admin_create_user_only = true` に変更
- `ignore_changes` を削除（差分を解消）

### API Gateway の修正（`infra/apigateway.tf`）
- `name` を `var.project_name` に変更（既存: `example-mailMailService`）
- `endpoint_configuration.types = ["EDGE"]` に変更（既存に合わせる）
- `ignore_changes` を削除
- Route53 エイリアスを `cloudfront_domain_name` / `cloudfront_zone_id` に変更

### CloudFront の修正（`infra/cloudfront.tf`）
- `logging_config` を削除（既存: Logging 無効）
- 404 エラーレスポンスを削除（既存: 403 のみ）
- OAC を `var.cloudfront_oac_id` で既存 ID 指定可能に

### Lambda の修正（`infra/lambda.tf`）
- SES 用: `aws_iam_role.ses_lambda.arn` を参照
- API 用: `aws_iam_role.api_lambda.arn` を参照
- `aws_lambda_permission.api_gateway` に `ignore_changes = [source_arn]` を追加

### SES の修正（`infra/ses.tf`）
- `aws_route53_record.domain_verification` に `ignore_changes = [records]` を追加
  （既存ドメインは検証済みのため DNS 上書きを防止）

### S3 の修正（`infra/s3.tf`）
- `aws_s3_bucket.logs` 以下をコメントアウト（Logging 無効のため不要）

### tfvars の更新（`infra/terraform.tfvars`）
```hcl
project_name = "example-mailMailService"

ses_lambda_role_name = "LambdaHandleReceiveSESMail"
api_lambda_role_name = "LambdaHandleServiceAsAPIBackend"

cognito_user_pool_name = "users"
cognito_client_name    = "mailapp"

cloudfront_oac_id = "E1L9M7YG4R8KAT"
```

## 検証結果

- `terraform validate` → **Success**（DynamoDB の非推奨警告のみ）

## 残りの作業

### 優先度: 高
1. **terraform plan の実行**（差分確認）
   - `docker compose run --rm terraform plan -var-file=terraform.tfvars`
2. **import の実行**（段階的に）
3. **terraform apply**（差分ゼロを確認してから）

### 優先度: 中
4. **API Gateway の resource/method/integration の import**
   - 既存 APIGW には既にリソースが存在する。import しないと conflict になる可能性
5. **Cognito callback/logout URLs の設定**
   - フロントのデプロイ URL に合わせて tfvars に記述

### 優先度: 低
6. **DynamoDB の hash_key/range_key 非推奨警告**
   - provider v6 では `key_schema` ブロックが存在しないため、当面は現状維持
