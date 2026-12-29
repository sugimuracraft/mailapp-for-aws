# ---------------------------------------------------------------------------
# Lambda 用 IAM ロール（SES 受信処理用 / API 用で分離）
#   既存リソースのロール名に合わせる（tfvars: ses_lambda_role_name / api_lambda_role_name）。
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "lambda_assume_role" {
  statement {
    effect = "Allow"

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }

    actions = ["sts:AssumeRole"]
  }
}

# SES 受信処理用ロール（既存: LambdaHandleReceiveSESMail）
resource "aws_iam_role" "ses_lambda" {
  name               = coalesce(var.ses_lambda_role_name, "${var.project_name}-lambda-ses")
  path               = "/service-role/"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume_role.json

  tags = merge(var.tags, { Name = coalesce(var.ses_lambda_role_name, "${var.project_name}-lambda-ses") })

  lifecycle {
    # SNS サービスプリンシパルを既存の assume_role_policy に残す
    ignore_changes = [assume_role_policy]
  }
}

resource "aws_iam_role_policy_attachment" "ses_lambda_basic_execution" {
  role       = aws_iam_role.ses_lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# API Lambda 用ロール（既存: LambdaHandleServiceAsAPIBackend）
resource "aws_iam_role" "api_lambda" {
  name               = coalesce(var.api_lambda_role_name, "${var.project_name}-lambda-api")
  assume_role_policy = data.aws_iam_policy_document.lambda_assume_role.json

  tags = merge(var.tags, { Name = coalesce(var.api_lambda_role_name, "${var.project_name}-lambda-api") })
}

resource "aws_iam_role_policy_attachment" "api_lambda_basic_execution" {
  role       = aws_iam_role.api_lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# ---------------------------------------------------------------------------
# handleReceiveSESMail 用 IAM ポリシー（S3 + DynamoDB）
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "handle_receive_ses_mail" {
  statement {
    sid       = "S3ReadWrite"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.mail.arn}/*"]
  }

  statement {
    sid       = "S3ListBucket"
    effect    = "Allow"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.mail.arn]
  }

  statement {
    sid       = "DynamoDBReadWrite"
    effect    = "Allow"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
    resources = [aws_dynamodb_table.mail.arn]
  }

  # 個人設定（Slack 通知）の読み取り。新規メール受信時の通知判定に使用（ADR-0011 D-5）。
  statement {
    sid       = "SettingsTableRead"
    effect    = "Allow"
    actions   = ["dynamodb:GetItem"]
    resources = [aws_dynamodb_table.settings.arn]
  }
}

resource "aws_iam_role_policy" "handle_receive_ses_mail" {
  name   = "${var.project_name}-handle-receive-ses-mail"
  role   = aws_iam_role.ses_lambda.id
  policy = data.aws_iam_policy_document.handle_receive_ses_mail.json
}

# ---------------------------------------------------------------------------
# API Lambda 用 IAM ポリシー（DynamoDB + S3）
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "api_lambda" {
  statement {
    sid     = "DynamoDBQueryAndUpdate"
    effect  = "Allow"
    actions = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:DeleteItem"]
    resources = [
      aws_dynamodb_table.mail.arn,
      "${aws_dynamodb_table.mail.arn}/index/*",
    ]
  }

  # 個人設定（Slack 通知）テーブル。SettingsSlack Lambda の CRUD に使用（ADR-0011 D-5）。
  statement {
    sid     = "SettingsTableReadWrite"
    effect  = "Allow"
    actions = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
    resources = [
      aws_dynamodb_table.settings.arn,
    ]
  }

  statement {
    sid       = "S3ReadWrite"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.mail.arn}/*"]
  }
}

resource "aws_iam_role_policy" "api_lambda" {
  name   = "${var.project_name}-api-lambda"
  role   = aws_iam_role.api_lambda.id
  policy = data.aws_iam_policy_document.api_lambda.json
}

# ---------------------------------------------------------------------------
# CloudFront が S3 を読むための OAC (Origin Access Control)
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "cloudfront_s3" {
  statement {
    sid       = "AllowCloudFrontServicePrincipalReadOnly"
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.web.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.web.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "web" {
  bucket = aws_s3_bucket.web.id
  policy = data.aws_iam_policy_document.cloudfront_s3.json
}