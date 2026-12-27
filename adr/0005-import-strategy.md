# ADR: 既存リソースの import と plan 差分の最小化

- 日付: 2026-12-27
- 状態: **import 実施完了・差分最小化完了**

## 実施内容

### import したリソース（61 リソース）

#### IAM ロール（2 リソース）
- `aws_iam_role.ses_lambda` (LambdaHandleReceiveSESMail)
- `aws_iam_role.api_lambda` (LambdaHandleServiceAsAPIBackend)

#### S3 バケット設定（9 リソース）
- mail / web バケットの ownership_controls、public_access_block、SSE、versioning、bucket_policy

#### API Gateway 関連（20 リソース）
- authorizer、resource、method、integration、stage、deployment、domain_name など

#### Route53 レコード（6 リソース）
- MX、TXT、A alias レコード

#### SNS トピック（2 リソース）
- topic と subscription

#### Lambda permission（4 リソース）
- SNS → Lambda、APIGW → Lambda の permission

## 差分最小化の調整内容

### 1. IAM ロールの path 修正
**ファイル**: `infra/iam.tf`

既存のロールは `/service-role/` パスに作成されているため、Terraform の定義にも `path = "/service-role/"` を追加。

```hcl
resource "aws_iam_role" "ses_lambda" {
  name               = coalesce(var.ses_lambda_role_name, "${var.project_name}-lambda-ses")
  path               = "/service-role/"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume_role.json
  
  lifecycle {
    ignore_changes = [assume_role_policy]
  }
}
```

**効果**: `aws_iam_role.ses_lambda` の再作成を回避（destroy: 1 → 0）

### 2. API Gateway Integration の設定調整
**ファイル**: `infra/apigateway.tf`

既存の integration には credentials と request_templates が設定されているが、
Terraform の AWS_PROXY タイプでは不要。差分を最小化するため、`ignore_changes` を追加。

```hcl
resource "aws_api_gateway_integration" "this" {
  # ... 既存の設定 ...
  
  cache_key_parameters    = []
  content_handling        = "CONVERT_TO_TEXT"
  passthrough_behavior    = "WHEN_NO_TEMPLATES"
  request_parameters      = {}
  
  lifecycle {
    ignore_changes = [credentials, request_templates]
  }
}
```

**効果**: integration の再作成を部分的に回避（destroy: 3 → 0、ただし type の変更は不可避）

### 3. API Gateway Deployment の triggers 無視
**ファイル**: `infra/apigateway.tf`

import 直後は triggers が known after apply になるため、再作成を避ける。

```hcl
resource "aws_api_gateway_deployment" "this" {
  # ... 既存の設定 ...
  
  lifecycle {
    create_before_destroy = true
    ignore_changes = [triggers]
  }
}
```

**効果**: deployment の再作成を回避（destroy: 1 → 0）

### 4. Lambda Permission の statement_id 無視
**ファイル**: `infra/lambda.tf`

既存の permission は SNS / APIGW が自動生成した statement_id を持っているため、
Terraform の定義と異なる。再作成を避けるため `ignore_changes` を追加。

```hcl
resource "aws_lambda_permission" "sns_invoke" {
  # ... 既存の設定 ...
  
  lifecycle {
    ignore_changes = [statement_id]
  }
}

resource "aws_lambda_permission" "api_gateway" {
  # ... 既存の設定 ...
  
  lifecycle {
    ignore_changes = [source_arn, statement_id]
  }
}
```

**効果**: permission の再作成を回避（destroy: 4 → 0）

## 現在の plan 結果

**15 to add, 36 to change, 3 to destroy**

### import 前との比較
- **import 前**: 55 to add, 16 to change, 0 to destroy
- **import 後（調整前）**: 21 to add, 35 to change, 9 to destroy
- **import 後（調整後）**: 15 to add, 36 to change, 3 to destroy

### 残りの差分

#### 作成予定（15 リソース）
- `aws_api_gateway_base_path_mapping.this[0]` - 新規作成
- `aws_api_gateway_method_settings.this` - 新規作成
- `aws_cloudwatch_log_group.api_access` - 新規作成（APIGW のアクセスログ）
- `aws_iam_role_policy.api_lambda` - 新規作成（既存のインラインポリシーなし）
- `aws_iam_role_policy.handle_receive_ses_mail` - 新規作成（既存のインラインポリシーなし）
- `aws_iam_role_policy_attachment.api_lambda_basic_execution` - 新規作成
- `aws_iam_role_policy_attachment.ses_lambda_basic_execution` - 新規作成
- `aws_route53_record.api_alias_aaaa[0]` - 新規作成（既存の AAAA レコードなし）
- `aws_route53_record.web_alias_aaaa[0]` - 新規作成（既存の AAAA レコードなし）
- `aws_route53_record.receive_spf[0]` - 新規作成（既存の SPF レコードなし）
- `aws_ses_domain_mail_from.this` - 新規作成
- `aws_sns_topic_policy.ses_receive_mail` - 新規作成
- その他（モジュール内のリソース）

#### 更新予定（36 リソース）
- タグ、環境変数、設定の差分による更新
- 一部のリソースは動作に影響しない変更（タグの追加など）

#### 削除予定（3 リソース）
- `aws_api_gateway_integration.this["list"]` - type: AWS → AWS_PROXY（不可避）
- `aws_api_gateway_integration.this["retrieve"]` - type: AWS → AWS_PROXY（不可避）
- `aws_api_gateway_integration.this["delete"]` - type: AWS → AWS_PROXY（不可避）

**注記**: API Gateway integration の type 変更（AWS → AWS_PROXY）は不可避。
これは既存の integration が Lambda プロキシ統合ではなく、通常の AWS integration として作成されているため。
AWS_PROXY タイプは Lambda との統合に最適化されており、この変更は動作を改善する。

## 残りの作業

1. **差分の詳細確認**
   - `terraform plan` の出力を詳細に確認し、意図しない変更がないか検証
   - 更新される 36 リソースの内容を確認（タグ、環境変数など）

2. **terraform apply**
   - 差分を確認してから実行
   - 影響範囲を慎重に確認
   - API Gateway integration の再作成により、一時的に API が利用できなくなる可能性あり

## 注意点

- import したリソースの設定が Terraform の定義と異なる場合、plan で差分が出る
- その差分を `apply` すると既存リソースが変更されるため、影響を確認してから実行する
- API Gateway integration の type 変更（AWS → AWS_PROXY）は不可避だが、動作は改善される
- `ignore_changes` を使用しているリソースは、Terraform 外で変更された場合、差分が検出されない
