# ADR: AWS リソース構成（infra/ の中身）

- 日付: 2026-12-26
- 状態: 採用（`terraform validate` / `fmt` 成功済み。実 AWS への apply は未実施）

## 構成ファイル（すべて `infra/` 配下）

| ファイル | 内容 |
|---|---|
| `versions.tf` | terraform >= 1.5、AWS provider ~> 5.0、archive ~> 2.4。provider の default_tags（Project / ManagedBy） |
| `variables.tf` | 全変数定義。必須: `lambda_source_dir`（TF_VAR で注入）, `mail_domain_name`, `s3_bucket_name`, `cors_allow_origin`。任意: `aws_region`(us-west-2), `project_name`(<project-name>), `api_domain_name`, `web_domain_name`, `acm_certificate_arn`(us-east-1 の ACM), `route53_zone_name`, `username_delimiter`("+"), `cognito_callback_urls`, `cognito_logout_urls`, `cognito_domain_prefix`, `ses_receipt_rule_set_name`/`ses_receipt_rule_name`(既定 "receive"), `api_stage_name`("prod"), スロットリング値, `lambda_log_retention_days`(14), `tags` |
| `s3.tf` | メール本文バケット（ACL 無効・SSE-S3+Bucket Key・SES の PutObject のみ許可するバケットポリシー。条件は AWS:SourceAccount + AWS:SourceArn=受信ルール ARN）。フロント配用バケット（OAC 経由のみ）。CloudFront ログ用バケット（90 日 expire、`filter {}` 必須） |
| `dynamodb.tf` | テーブル `<project>-mail`、PAY_PER_REQUEST、PK=`user`(S)+SK=`receivedAt`(S)、LSI `status-index`(range: status)、GSI `messageId-index`(hash: messageId)、PITR 有効 |
| `iam.tf` | Lambda 共通ロール（AWSLambdaBasicExecutionRole）+ 2 つのインラインポリシー: handleReceiveSESMail 用（S3 RW + DynamoDB Get/Put/DeleteItem）、API 用（DynamoDB Query/Update/Delete + GSI `index/*` + S3 RW）。CloudFront→S3 のバケットポリシー |
| `ses.tf` | `aws_ses_domain_identity` + `aws_ses_domain_dkim`（Easy DKIM）+ `aws_ses_domain_mail_from`（smtp.<domain>）。受信ルールセット/ルール（scan_enabled=true, tls_policy=Optional, s3_action: borrowing/ + SNS）。Route53 レコード（DKIM CNAME ×3、MX、SPF、検証 TXT）は `route53_zone_name` 指定時のみ自動投入。未指定時は outputs.tf の DNS レコード出力を参照 |
| `lambda.tf` | `modules/lambda` を 4 回利用: handleReceiveSESMail（working_dir=handle-receive-ses-mail/, handler=index.handler, timeout 60）、ListEmails / RetrieveEmail / DeleteEmail（working_dir=api/emails/, handler=list/retrieve/delete.handler）。SNS→Lambda permission + subscription、APIGW→Lambda permission。環境変数: MAIL_DOMAIN_NAME / DYNAMODB_TABLE_NAME / S3_BUCKET_NAME / S3_REGION / USERNAME_DELIMITER |
| `cognito.tf` | User Pool（alias_attributes=["email"] のみ。username_attributes と排其他故注意）、COGNITO_DEFAULT メール送信、SRP + refresh token、アプリクライアント（generate_secret=false, openid/email scope）。hosted UI ドメインは `cognito_domain_prefix` 指定時のみ。**ユーザーは apply 後に CLI（admin-create-user）で作成する**（tf に平文パスワードを置かない） |
| `apigateway.tf` | REST API（REGIONAL）+ Cognito Authorizer（COGNITO_USER_POOLS）。GET /emails/（クエリ k）、GET/DELETE /emails/{messageId}/、OPTIONS ×2（CORS、Origin は `cors_allow_origin`）。AWS_PROXY 統合。stage + method_settings（スロットリング）+ access log。カスタムドメインは `api_domain_name` + `acm_certificate_arn`（us-east-1）指定時のみ |
| `cloudfront.tf` | S3 + OAC 配信、SPA フォールバック（403/404→index.html, 200）、ログは logs バケットへ。`web_domain_name` 指定時は ACM（us-east-1）+ Route53 alias |
| `outputs.tf` | front の environment.*.ts に書き込む値: cognito_user_pool_id / cognito_client_id / api_url / web_url、および DNS レコード群（DKIM CNAME, 検証 TXT, MAIL FROM MX/SPF, 受信 MX）、Lambda 関数名等 |
| `modules/lambda/` | archive_file で zip 化（出力先は `archive_output_dir` 変数、既定でルートモジュールが `${path.root}/.terraform-build` を渡す。lambda-functions/ は ro マウントのため書き込み不可）。nodejs20.x / arm64 / CloudWatch Logs |
| `.gitignore` | .terraform/, *.tfstate*, *.tfvars, .terraform-build/ 等を除外。**`.terraform.lock.hcl` はコミットすること**（現状 gitignore に入れているので外す or 運用判断） |

## lambda-functions の変更（このセッションで実施済み・コミット未）

- `handle-receive-ses-mail.mjs` → `handle-receive-ses-mail/index.mjs` に移動（git mv 済み）
- `handle-receive-ses-mail/package.json`, `api/emails/package.json` を新規作成
  （`"type": "module"` 宣言。AWS SDK v3 は Lambda ランタイム組み込みのため dependencies 不要）

## 未検証・留意点

- `plan` は変数注入・zip 生成まで確認済み。AWS 認証情報での完全な plan / apply は未実施。
- SES ドメイン検証は DNS 传播待ちがあるため、apply 後に verification_status を確認すること。
- S3 バケットポリシーの AWS:SourceArn は受信ルール ARN に依存するため、
  ルール名変更時は `infra/s3.tf` の `local.ses_receipt_rule_arn` も追従する。
- Cognito の `email_configuration` は COGNITO_DEFAULT（送信量制限あり）。
  本番でメール送信量が多い場合は SES 設定への切替を検討。