variable "lambda_source_dir" {
  description = <<-EOT
    lambda-functions/ の絶対パス。infra/ だけをマウントしたコンテナで実行するため、
    相対パスでは解決できない。docker-compose.yml の TF_VAR_lambda_source_dir で注入する。
      docker compose exec terraform init   # TF_VAR_lambda_source_dir は自動で効く
  EOT
  type        = string

  validation {
    condition     = length(trimspace(var.lambda_source_dir)) > 0
    error_message = "lambda_source_dir は必須です（TF_VAR_lambda_source_dir を指定してください）。"
  }
}

variable "aws_region" {
  description = "AWS リージョン"
  type        = string
  default     = "us-west-2"
}

variable "project_name" {
  description = "プロジェクト名（タグに使用）"
  type        = string
  default     = "webmail"
}

variable "mail_domain_name" {
  description = <<-EOT
    メールの送受信に使うドメイン。SES のドメイン検証 / 受信ルール、
    Lambda の MAIL_DOMAIN_NAME に使われる。
  EOT
  type        = string
}

variable "s3_bucket_name" {
  description = <<-EOT
    メール本文を保存する S3 バケット名。グローバル一意識別子のため、
    ドメインに依存しない名前を指定する（例: webmail-mailbox）。
  EOT
  type        = string
}

variable "api_domain_name" {
  description = <<-EOT
    API Gateway のカスタムドメイン名（例: mailapi.example.com）。
    未指定時は execute-api デフォルトドメインを使う。
  EOT
  type        = string
  default     = null
}

variable "web_domain_name" {
  description = <<-EOT
    フロントエンド (CloudFront) のカスタムドメイン名（例: mail.example.com）。
    未指定時は CloudFront デフォルトドメインを使う。
  EOT
  type        = string
  default     = null
}

variable "acm_certificate_arn" {
  description = <<-EOT
    api_domain_name / web_domain_name で使う ACM 証明書の ARN。
    カスタムドメインを使う場合は必須（us-east-1 に作成した証明書）。
    api と web で別証明書を使う場合は api_acm_certificate_arn /
    web_acm_certificate_arn を指定する（未指定時はこちらにフォールバック）。
  EOT
  type        = string
  default     = null
}

variable "api_acm_certificate_arn" {
  description = <<-EOT
    API Gateway カスタムドメイン用の ACM 証明書 ARN（us-east-1）。
    未指定時は acm_certificate_arn を使う。api と web で証明書が別々の場合のみ指定。
  EOT
  type        = string
  default     = null
}

variable "web_acm_certificate_arn" {
  description = <<-EOT
    CloudFront (web_domain_name) 用の ACM 証明書 ARN（us-east-1）。
    未指定時は acm_certificate_arn を使う。api と web で証明書が別々の場合のみ指定。
  EOT
  type        = string
  default     = null
}

variable "ses_lambda_role_name" {
  description = <<-EOT
    SES 受信処理 Lambda の実行ロール名。既存リソースは LambdaHandleReceiveSESMail。
    未指定時は <project_name>-lambda-ses が使われる。
  EOT
  type        = string
  default     = null
}

variable "api_lambda_role_name" {
  description = <<-EOT
    API Lambda の実行ロール名。既存リソースは LambdaHandleServiceAsAPIBackend。
    未指定時は <project_name>-lambda-api が使われる。
  EOT
  type        = string
  default     = null
}

variable "cognito_user_pool_name" {
  description = <<-EOT
    Cognito User Pool 名。既存リソースは "users"。
    未指定時は <project_name>-mail-users が使われる。
  EOT
  type        = string
  default     = null
}

variable "cognito_client_name" {
  description = <<-EOT
    Cognito アプリクライアント名。既存リソースは "mailapp"。
    未指定時は <project_name>-web が使われる。
  EOT
  type        = string
  default     = null
}

variable "cloudfront_oac_id" {
  description = <<-EOT
    CloudFront の Origin Access Control (OAC) ID。既存の OAC を指定する場合に使用
    （例: E1L9M7YG4R8KAT）。未指定時は Terraform で新規 OAC を作成する。
  EOT
  type        = string
  default     = null
}

variable "web_bucket_name" {
  description = <<-EOT
    フロントエンド配信用 S3 バケット名。グローバル一意識別子のため、
    ドメインに依存しない名前を指定する（例: mailapp.example.com）。
    未指定時は <project_name>-web-<account_id> が使われる。
  EOT
  type        = string
  default     = null
}

variable "lambda_runtime" {
  description = <<-EOT
    Lambda ランタイム。既存リソースは nodejs24.x を使用中。
    AWS provider v6 以降で nodejs24.x がサポートされる（v5.100 では未対応）。
  EOT
  type        = string
  default     = "nodejs20.x"
}

variable "lambda_timeout_ses" {
  description = <<-EOT
    SES 受信処理 Lambda のタイムアウト（秒）。既存リソースは 3。
  EOT
  type        = number
  default     = 60
}

variable "lambda_timeout_api" {
  description = <<-EOT
    API Lambda のタイムアウト（秒）。既存リソースは 3。
  EOT
  type        = number
  default     = 30
}

variable "lambda_timeout_notify" {
  description = <<-EOT
    Slack 通知 Lambda（S3 トリガー）のタイムアウト（秒）。
    mail メタデータのリトライ探索（~4 秒）+ Slack 呼び出し（最大 ~10 秒）を収める値。
  EOT
  type        = number
  default     = 30
}

variable "notify_lambda_role_name" {
  description = <<-EOT
    Slack 通知 Lambda の実行ロール名。未指定時は <project_name>-lambda-notify が使われる。
  EOT
  type        = string
  default     = null
}

variable "dynamodb_table_name" {
  description = <<-EOT
    メールメタデータ用 DynamoDB テーブル名。
    未指定時は <project_name>-mail が使われる。
  EOT
  type        = string
  default     = null
}

variable "dynamodb_settings_table_name" {
  description = <<-EOT
    個人設定（Slack 通知連携など）用 DynamoDB テーブル名。
    mail テーブルとは別テーブルにする（ADR-0011 D-4: メール一覧の Query 結果への混入防止）。
    未指定時は <project_name>-settings が使われる。
  EOT
  type        = string
  default     = null
}

variable "route53_zone_name" {
  description = <<-EOT
    DNS レコードを自動投入する Route53 ホストゾーン名（例: example.com）。
    null の場合は DNS レコードを出力するのみで、投入は行わない。
  EOT
  type        = string
  default     = null
}

variable "username_delimiter" {
  description = "メールアドレスのエイリアス切り出し文字列（例: '+'）"
  type        = string
  default     = "+"
}

variable "lambda_log_retention_days" {
  description = "CloudWatch Logs の保持日数"
  type        = number
  default     = 14
}

variable "api_stage_name" {
  description = "API Gateway ステージ名"
  type        = string
  default     = "prod"
}

variable "api_throttle_rate_limit" {
  description = "API Gateway の稳定状態でのスループット (rps)"
  type        = number
  default     = 200
}

variable "api_throttle_burst_limit" {
  description = "API Gateway のバースト許容リクエスト数"
  type        = number
  default     = 500
}

variable "ses_receipt_rule_set_name" {
  description = "SES 受信ルールセット名"
  type        = string
  default     = "receive"
}

variable "ses_receipt_rule_name" {
  description = "SES 受信ルール名"
  type        = string
  default     = "receive"
}

variable "cognito_callback_urls" {
  description = "Cognito アプリクライアントのコールバック URL（フロントエンド）"
  type        = list(string)
  default     = []
}

variable "cognito_logout_urls" {
  description = "Cognito アプリクライアントのログアウト URL（フロントエンド）"
  type        = list(string)
  default     = []
}

variable "cognito_domain_prefix" {
  description = <<-EOT
    Cognito hosted UI のドメインプレフィックス。
    未指定の場合はランダムサフィックスが採番される。
  EOT
  type        = string
  default     = null
}

variable "cors_allow_origin" {
  description = <<-EOT
    API Gateway の CORS で許可する Origin。
    フロントエンドのデプロイ URL（例: https://mail.example.com）。
  EOT
  type        = string
}

# CloudFront Logging 無効のため未使用（将来有効化する場合は再有効化すること）
# variable "web_distribution_log_prefix" {
#   description = "CloudFront アクセスログのオブジェクトキー接頭辞"
#   type        = string
#   default     = "cloudfront/"
# }

variable "tags" {
  description = "全リソースに付与する追加タグ"
  type        = map(string)
  default     = {}
}