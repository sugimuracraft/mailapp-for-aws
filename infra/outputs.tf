# ---------------------------------------------------------------------------
# 出力（front/core/src/environments/ に書き込む値）
#   terraform output -json で取得し、environment.*.ts に反映する。
# ---------------------------------------------------------------------------

output "cognito_user_pool_id" {
  description = "Cognito User Pool ID（environment.cognito.userPoolId）"
  value       = aws_cognito_user_pool.this.id
}

output "cognito_client_id" {
  description = "Cognito アプリクライアント ID（environment.cognito.clientId）"
  value       = aws_cognito_user_pool_client.web.id
}

output "api_url" {
  description = "API Gateway のベース URL（environment.api.url）"
  value       = var.api_domain_name == null ? "https://${aws_api_gateway_rest_api.this.id}.execute-api.${var.aws_region}.amazonaws.com/${var.api_stage_name}" : "https://${var.api_domain_name}"
}

output "web_url" {
  description = "フロントエンドの URL（environment.userdata.url）"
  value       = var.web_domain_name == null ? "https://${aws_cloudfront_distribution.web.domain_name}" : "https://${var.web_domain_name}"
}

output "cloudfront_distribution_id" {
  description = "CloudFront ディストリビューション ID（フロントのデプロイに使用）"
  value       = aws_cloudfront_distribution.web.id
}

output "cloudfront_distribution_domain_name" {
  description = "CloudFront ドメイン名"
  value       = aws_cloudfront_distribution.web.domain_name
}

output "mail_bucket_name" {
  description = "メール本文保存用 S3 バケット名"
  value       = aws_s3_bucket.mail.bucket
}

output "web_bucket_name" {
  description = "フロントエンド配信用 S3 バケット名（ng build の出力をここへアップロードする）"
  value       = aws_s3_bucket.web.bucket
}

output "dynamodb_table_name" {
  description = "メールメタデータ DynamoDB テーブル名"
  value       = aws_dynamodb_table.mail.name
}

output "sns_topic_arn" {
  description = "SES 受信通知 SNS トピック ARN"
  value       = aws_sns_topic.ses_receive_mail.arn
}

output "ses_dkim_cname_records" {
  description = <<-EOT
    SES DKIM の CNAME レコード。route53_zone_name を指定していない場合、
    手動で DNS に登録する必要がある。
  EOT
  value = [
    for token in aws_ses_domain_dkim.mail_domain.dkim_tokens : {
      name  = "${token}._domainkey.${var.mail_domain_name}"
      type  = "CNAME"
      value = "${token}.dkim.amazonses.com"
      ttl   = 600
    }
  ]
}

output "ses_verification_txt_record" {
  description = "SES ドメイン検証用の TXT レコード（DNS 手動登録時）"
  value = {
    name  = "_amazonses.${var.mail_domain_name}"
    type  = "TXT"
    value = aws_ses_domain_identity.mail_domain.verification_token
    ttl   = 600
  }
}

output "ses_mail_from_mx_record" {
  description = "カスタム MAIL FROM ドメインの MX レコード（DNS 手動登録時）"
  value = {
    name  = "smtp.${var.mail_domain_name}"
    type  = "MX"
    value = "10 feedback-smtp.${var.aws_region}.amazonses.com"
    ttl   = 600
  }
}

output "ses_mail_from_spf_record" {
  description = "カスタム MAIL FROM ドメインの SPF レコード（DNS 手動登録時）"
  value = {
    name  = "smtp.${var.mail_domain_name}"
    type  = "TXT"
    value = "v=spf1 include:amazonses.com ~all"
    ttl   = 600
  }
}

output "receive_mx_record" {
  description = "ドメイン全体の受信用 MX レコード（DNS 手動登録時）"
  value = {
    name  = var.mail_domain_name
    type  = "MX"
    value = "10 inbound-smtp.${var.aws_region}.amazonses.com"
    ttl   = 600
  }
}

output "lambda_function_names" {
  description = "作成された Lambda 関数名"
  value = {
    handle_receive_ses_mail = module.handle_receive_ses_mail.function_name
    list_emails             = module.api_list_emails.function_name
    retrieve_email          = module.api_retrieve_email.function_name
    delete_email            = module.api_delete_email.function_name
  }
}

output "iam_role_names" {
  description = "Lambda 実行ロール名"
  value = {
    ses_lambda = aws_iam_role.ses_lambda.name
    api_lambda = aws_iam_role.api_lambda.name
  }
}