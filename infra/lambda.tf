# ---------------------------------------------------------------------------
# Lambda 関数（lambda-functions/ をそのままデプロイする）
# ---------------------------------------------------------------------------

locals {
  # Lambda ソースのルート。infra/ とリポジトリルートが別々の関係になるため、
  # コンテナ内（infra/ のみマウント）でも解決できるよう絶対パスで受け取る。
  #   docker-compose.yml の TF_VAR_lambda_source_dir で注入する。
  lambda_source_dir = var.lambda_source_dir

  archive_output_dir = "${path.root}/.terraform-build"

  # DynamoDB テーブル名（未指定時は <project_name>-mail）
  dynamodb_table_name = coalesce(var.dynamodb_table_name, "${var.project_name}-mail")

  # ACM 証明書（api / web で別証明書を許可。未指定時は acm_certificate_arn にフォールバック）
  api_acm_certificate_arn = coalesce(var.api_acm_certificate_arn, var.acm_certificate_arn)
  web_acm_certificate_arn = coalesce(var.web_acm_certificate_arn, var.acm_certificate_arn)

  common_environment = {
    MAIL_DOMAIN_NAME    = var.mail_domain_name
    DYNAMODB_TABLE_NAME = local.dynamodb_table_name
    S3_BUCKET_NAME      = aws_s3_bucket.mail.bucket
    S3_REGION           = var.aws_region
    USERNAME_DELIMITER  = var.username_delimiter
  }
}

# SES 受信メール処理（SNS トリガー）
module "handle_receive_ses_mail" {
  source = "./modules/lambda"

  function_name = "handleReceiveSESMail"
  description   = "SES 受信通知を処理し、S3 / DynamoDB に振り分ける"

  working_dir        = "${local.lambda_source_dir}/handle-receive-ses-mail"
  handler            = "index.handler"
  archive_output_dir = local.archive_output_dir

  runtime               = var.lambda_runtime
  role_arn              = aws_iam_role.ses_lambda.arn
  environment_variables = local.common_environment
  log_retention_days    = var.lambda_log_retention_days
  timeout               = var.lambda_timeout_ses

  tags = merge(var.tags, { Name = "handleReceiveSESMail" })
}

# SNS トリガーの許可（SES → SNS → Lambda）
resource "aws_lambda_permission" "sns_invoke" {
  statement_id  = "AllowExecutionFromSNS"
  action        = "lambda:InvokeFunction"
  function_name = module.handle_receive_ses_mail.function_name
  principal     = "sns.amazonaws.com"
  source_arn    = aws_sns_topic.ses_receive_mail.arn

  lifecycle {
    # 既存の statement_id を保持（SNS が自動生成したもの）
    ignore_changes = [statement_id]
  }
}

resource "aws_sns_topic_subscription" "ses_receive_mail" {
  topic_arn = aws_sns_topic.ses_receive_mail.arn
  protocol  = "lambda"
  endpoint  = module.handle_receive_ses_mail.function_arn

  # Lambda 側の permission が先に必要
  depends_on = [aws_lambda_permission.sns_invoke]
}

# API: メール一覧
module "api_list_emails" {
  source = "./modules/lambda"

  function_name = "${var.project_name}-ListEmails"
  description   = "自分のメール一覧を DynamoDB から取得する"

  working_dir        = "${local.lambda_source_dir}/api/emails"
  archive_output_dir = local.archive_output_dir
  handler            = "list.handler"

  runtime               = var.lambda_runtime
  role_arn              = aws_iam_role.api_lambda.arn
  environment_variables = local.common_environment
  log_retention_days    = var.lambda_log_retention_days
  timeout               = var.lambda_timeout_api

  tags = merge(var.tags, { Name = "${var.project_name}-ListEmails" })
}

# API: メール詳細取得（未読なら既読化して read/ へ移動）
module "api_retrieve_email" {
  source = "./modules/lambda"

  function_name = "${var.project_name}-RetrieveEmail"
  description   = "メール本文を S3 から取得し、未読なら既読化する"

  working_dir        = "${local.lambda_source_dir}/api/emails"
  archive_output_dir = local.archive_output_dir
  handler            = "retrieve.handler"

  runtime               = var.lambda_runtime
  role_arn              = aws_iam_role.api_lambda.arn
  environment_variables = local.common_environment
  log_retention_days    = var.lambda_log_retention_days
  timeout               = var.lambda_timeout_api

  tags = merge(var.tags, { Name = "${var.project_name}-RetrieveEmail" })
}

# API: メール削除
module "api_delete_email" {
  source = "./modules/lambda"

  function_name = "${var.project_name}-DeleteEmail"
  description   = "DynamoDB のレコードと S3 のオブジェクトを削除する"

  working_dir        = "${local.lambda_source_dir}/api/emails"
  archive_output_dir = local.archive_output_dir
  handler            = "delete.handler"

  runtime               = var.lambda_runtime
  role_arn              = aws_iam_role.api_lambda.arn
  environment_variables = local.common_environment
  log_retention_days    = var.lambda_log_retention_days
  timeout               = var.lambda_timeout_api

  tags = merge(var.tags, { Name = "${var.project_name}-DeleteEmail" })
}

# ---------------------------------------------------------------------------
# Lambda 呼び出し許可（API Gateway → Lambda）
# ---------------------------------------------------------------------------

resource "aws_lambda_permission" "api_gateway" {
  for_each = {
    list     = module.api_list_emails.function_name
    retrieve = module.api_retrieve_email.function_name
    delete   = module.api_delete_email.function_name
  }

  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = each.value
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.this.execution_arn}/*/*"

  # 既存 APIGW には既に同様の permission が存在する場合があるため、
  # statement_id の差分で conflict になるケースを避ける。
  lifecycle {
    ignore_changes = [source_arn, statement_id]
  }
}