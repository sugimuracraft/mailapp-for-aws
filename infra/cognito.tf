# ---------------------------------------------------------------------------
# Cognito ユーザープール（メール受信箱 UI の認証）
#   ユーザーの email は <user>@<mail_domain_name> とし、
#   Lambda 側は event.context.email からユーザー名を復元する。
# ---------------------------------------------------------------------------

resource "aws_cognito_user_pool" "this" {
  name = coalesce(var.cognito_user_pool_name, "${var.project_name}-mail-users")

  # ユーザー名 = メールアドレスそのもの（ARCHITECTURE.md のセキュリティモデル）。
  # email を alias として扱い、メールアドレスでサインインできるようにする。
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  password_policy {
    minimum_length                   = 8
    require_lowercase                = true
    require_numbers                  = true
    require_symbols                  = false
    require_uppercase                = true
    temporary_password_validity_days = 7
  }

  # メールアドレスでサインイン / パスワード再設定を行うため、検証メールは SES から送る
  #   （既存リソースに合わせる: mailmaster@<domain> 経由）
  email_configuration {
    email_sending_account = "DEVELOPER"
    source_arn            = "arn:aws:ses:${var.aws_region}:${data.aws_caller_identity.current.account_id}:identity/${var.mail_domain_name}"
    from_email_address    = "mailmaster@${var.mail_domain_name}"
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  schema {
    name                     = "email"
    attribute_data_type      = "String"
    mutable                  = true
    required                 = true
    developer_only_attribute = false

    string_attribute_constraints {
      min_length = 0
      max_length = 2048
    }
  }

  user_attribute_update_settings {
    attributes_require_verification_before_update = ["email"]
  }

  admin_create_user_config {
    allow_admin_create_user_only = true

    invite_message_template {
      email_message = "{username} さんの受信箱が作成されました。パスワードを設定してください: {####}"
      email_subject = "[${var.project_name}] 受信箱アカウント設定"
      sms_message   = "{username} さんの受信箱が作成されました。パスワード: {####}"
    }
  }

  tags = merge(var.tags, { Name = coalesce(var.cognito_user_pool_name, "${var.project_name}-mail-users") })
}

# フロントエンド (Angular SPA) 用のアプリクライアント。
# secret は発行しない（SPA のため）。ID トークンを API Gateway に付与する。
resource "aws_cognito_user_pool_client" "web" {
  name         = coalesce(var.cognito_client_name, "${var.project_name}-web")
  user_pool_id = aws_cognito_user_pool.this.id

  generate_secret = false

  # OAuth flow は callback_urls が空の場合、code/implicit フローは使用不可
  # tfvars で cognito_callback_urls を設定するまで、明示的に無効化
  allowed_oauth_flows                  = length(var.cognito_callback_urls) > 0 ? ["code", "implicit"] : []
  allowed_oauth_flows_user_pool_client = length(var.cognito_callback_urls) > 0 ? true : false
  allowed_oauth_scopes                 = length(var.cognito_callback_urls) > 0 ? ["openid", "email"] : []

  explicit_auth_flows = [
    "ALLOW_USER_SRP_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
  ]

  callback_urls                = var.cognito_callback_urls
  logout_urls                  = var.cognito_logout_urls
  default_redirect_uri         = length(var.cognito_callback_urls) > 0 ? var.cognito_callback_urls[0] : null
  supported_identity_providers = ["COGNITO"]

  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true

  # token_validity_units は既存リソースに合わせて minutes を使用
  access_token_validity  = 60 # minutes
  id_token_validity      = 60 # minutes
  refresh_token_validity = 5  # days

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }

  # generate_secret は forces replacement のため ignore_changes に含める。
  lifecycle {
    ignore_changes = [
      generate_secret,
    ]
  }
}

# Cognito hosted UI のドメイン（サインイン画面の URL を生成するために必要）
resource "aws_cognito_user_pool_domain" "this" {
  count = var.cognito_domain_prefix == null ? 0 : 1

  domain       = var.cognito_domain_prefix
  user_pool_id = aws_cognito_user_pool.this.id
}

# ---------------------------------------------------------------------------
# ユーザーは apply 後に CLI で作成する（パスワードを tf に残したくないため）。
#   docker compose exec terraform aws cognito-idp admin-create-user \
#     --user-pool-id <userPoolId> --username alice@example-mail.net \
#     --user-attributes Name=email,Value=alice@example-mail.net \
#     --temporary-password '<初期パスワード>'
# ---------------------------------------------------------------------------