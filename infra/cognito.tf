# ---------------------------------------------------------------------------
# Cognito ユーザープール（メール受信箱 UI の認証）
#   ユーザーの email は <user>@<mail_domain_name> とし、
#   Lambda 側は event.context.email からユーザー名を復元する。
# ---------------------------------------------------------------------------

resource "aws_cognito_user_pool" "this" {
  name = "${var.project_name}-mail-users"

  # ユーザー名 = メールアドレスそのもの（ARCHITECTURE.md のセキュリティモデル）。
  # email を alias として扱い、メールアドレスでサインインできるようにする。
  #   ※ 既存リソースは username_attributes = ["email"]（alias_attributes なし）。
  #     import 時は username_attributes / alias_attributes の差分が出るため無視する。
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

  # メールアドレスでサインイン / パスワード再設定を行うため、検証メールは Cognito から送る
  #   ※ 既存リソースは SES (DEVELOPER) 経由（mailmaster@<domain>）。
  #     import 時は email_configuration の差分が出るため無視する（ADR 0004 優先度: 高）。
  email_configuration {
    email_sending_account = "COGNITO_DEFAULT"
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
      min_length = 3
      max_length = 256
    }
  }

  user_attribute_update_settings {
    attributes_require_verification_before_update = ["email"]
  }

  admin_create_user_config {
    allow_admin_create_user_only = false

    invite_message_template {
      email_message = "{username} さんの受信箱が作成されました。パスワードを設定してください: {####}"
      email_subject = "[${var.project_name}] 受信箱アカウント設定"
      sms_message   = "{username} さんの受信箱が作成されました。パスワード: {####}"
    }
  }

  tags = merge(var.tags, { Name = "${var.project_name}-mail-users" })

  # import 戦略（ADR 0004）:
  #   既存リソースとの差分が出る項目を無視し、apply を成功させる。
  #   後で段階的に差分を解消する（ADR 0004 の改善点リスト参照）。
  lifecycle {
    ignore_changes = [
      email_configuration,      # 既存: SES (DEVELOPER) / Terraform: COGNITO_DEFAULT
      admin_create_user_config, # 既存: allow_admin_create_user_only=true
    ]
  }
}

# フロントエンド (Angular SPA) 用のアプリクライアント。
# secret は発行しない（SPA のため）。ID トークンを API Gateway に付与する。
resource "aws_cognito_user_pool_client" "web" {
  name         = "${var.project_name}-web"
  user_pool_id = aws_cognito_user_pool.this.id

  generate_secret = false

  allowed_oauth_flows                  = ["code", "implicit"]
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_scopes                 = ["openid", "email"]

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

  access_token_validity  = 1  # hours
  id_token_validity      = 1  # hours
  refresh_token_validity = 30 # days

  token_validity_units {
    access_token  = "hours"
    id_token      = "hours"
    refresh_token = "days"
  }

  # import 戦略（ADR 0004）:
  #   既存リソースとの差分が出る項目を無視し、apply を成功させる。
  #   generate_secret は forces replacement のため ignore_changes に含める。
  lifecycle {
    ignore_changes = [
      generate_secret, # 既存: secret なし / Terraform: false（forces replacement）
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
# 既存リソースとの差分を無視する設定（import 戦略: ADR 0004）
#   既存リソースを import する際、Terraform 定義との差分が出る項目を
#   ignore_changes で無視し、apply を成功させる。
#   後で段階的に差分を解消する（ADR 0004 の改善点リスト参照）。
# ---------------------------------------------------------------------------

# SES ドメイン検証の verification_token は provider が自動生成するため、
#   import 時に差分が出る場合がある。ただし verification_token は
#   computed のため ignore_changes では無視できない（Terraform 1.5+ で警告）。
#   → import 後に verification_token の差分が出る場合は、DNS を再設定するか、
#     ignore_changes を使わずに plan で確認してから apply する。

# Cognito の email_configuration / alias_attributes / admin_create_user_config は
#   既存リソースとの差分が出るため、cognito.tf で ignore_changes を設定済み。

# API Gateway の endpoint_configuration は既存が EDGE のため、
#   apigateway.tf で ignore_changes を設定済み。

# ---------------------------------------------------------------------------
# ユーザーは apply 後に CLI で作成する（パスワードを tf に残したくないため）。
#   docker compose exec terraform aws cognito-idp admin-create-user \
#     --user-pool-id <userPoolId> --username alice@example-mail.net \
#     --user-attributes Name=email,Value=alice@example-mail.net \
#     --temporary-password '<初期パスワード>'
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# 既存リソースとの差分を無視する設定（import 戦略: ADR 0004）
#   既存リソースを import する際、Terraform 定義との差分が出る項目を
#   ignore_changes で無視し、apply を成功させる。
#   後で段階的に差分を解消する（ADR 0004 の改善点リスト参照）。
# ---------------------------------------------------------------------------

# SES ドメイン検証の verification_token は provider が自動生成するため、
#   import 時に差分が出る場合がある。ただし verification_token は
#   computed のため ignore_changes では無視できない（Terraform 1.5+ で警告）。
#   → import 後に verification_token の差分が出る場合は、DNS を再設定するか、
#     ignore_changes を使わずに plan で確認してから apply する。

# Cognito の email_configuration / alias_attributes / admin_create_user_config は
#   既存リソースとの差分が出るため、cognito.tf で ignore_changes を設定済み。

# API Gateway の endpoint_configuration は既存が EDGE のため、
#   apigateway.tf で ignore_changes を設定済み。