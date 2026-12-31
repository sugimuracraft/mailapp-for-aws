# ---------------------------------------------------------------------------
# メール本文用 S3 バケット（SES の PutObject のみ許可 / ACL 無効）
# ---------------------------------------------------------------------------

resource "aws_s3_bucket" "mail" {
  bucket        = var.s3_bucket_name
  force_destroy = true

  tags = merge(var.tags, { Name = "Mail" })
}

# ACL は使用しない（Object Ownership: BucketOwnerEnforced）
resource "aws_s3_bucket_ownership_controls" "mail" {
  bucket = aws_s3_bucket.mail.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "mail" {
  bucket = aws_s3_bucket.mail.id

  block_public_acls       = true
  block_public_policy     = false # SES からの PutObject を許可するバケットポリシーが必要なため
  ignore_public_acls      = true
  restrict_public_buckets = false
}

resource "aws_s3_bucket_server_side_encryption_configuration" "mail" {
  bucket = aws_s3_bucket.mail.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256" # SSE-S3
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_versioning" "mail" {
  bucket = aws_s3_bucket.mail.id

  versioning_configuration {
    status = "Disabled"
  }
}

# SES 受信ルールからの PutObject のみを許可する。
# 条件の AWS:SourceArn は受信ルールの ARN なので、ruleset / rule の ARN を組み立てる。
data "aws_caller_identity" "current" {}

locals {
  ses_receipt_rule_arn = "arn:aws:ses:${var.aws_region}:${data.aws_caller_identity.current.account_id}:receipt-rule-set/${var.ses_receipt_rule_set_name}:receipt-rule/${var.ses_receipt_rule_name}"
}

resource "aws_s3_bucket_policy" "mail" {
  bucket = aws_s3_bucket.mail.id
  policy = data.aws_iam_policy_document.mail.json

  # public access block の設定より後に適用する
  depends_on = [aws_s3_bucket_public_access_block.mail]
}

data "aws_iam_policy_document" "mail" {
  statement {
    sid       = "AllowSESPuts"
    effect    = "Allow"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.mail.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["ses.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [local.ses_receipt_rule_arn]
    }
  }
}

# 新規メール Slack 通知のトリガー（ADR-0011 D-3 改訂 / レビュー後修正 2026-12-31）
#   users/ プレフィックスの ObjectCreated で発火し、SlackNotify Lambda が通知を送る。
#   S3 フィルタルールではパス途中の "new" を表現できないため、read/ 以下などの
#   オブジェクトもイベントとしては届くが、Lambda 側で users/<user>/new/<messageId>
#   形式のみを処理しそれ以外はスキップする。SES の PutObject（borrowing/ 等）は
#   プレフィックス不一致のため発火しない。
resource "aws_s3_bucket_notification" "mail" {
  bucket = aws_s3_bucket.mail.id

  lambda_function {
    lambda_function_arn = module.slack_notify.function_arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "users/"
  }

  depends_on = [aws_lambda_permission.s3_invoke_slack_notify]
}

# ---------------------------------------------------------------------------
# フロントエンド配好用 S3 バケット（CloudFront 経由でのみ公開）
# ---------------------------------------------------------------------------

resource "aws_s3_bucket" "web" {
  bucket        = coalesce(var.web_bucket_name, "${var.project_name}-web-${data.aws_caller_identity.current.account_id}")
  force_destroy = true

  tags = merge(var.tags, { Name = "MailWeb" })
}

resource "aws_s3_bucket_ownership_controls" "web" {
  bucket = aws_s3_bucket.web.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "web" {
  bucket = aws_s3_bucket.web.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "web" {
  bucket = aws_s3_bucket.web.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# ---------------------------------------------------------------------------
# CloudFront のアクセスログ用 S3 バケット（現在未使用: Logging 無効）
#   将来的に Logging を有効化する場合は、cloudfront.tf の logging_config と
#   バケットポリシーを再有効化すること。
# ---------------------------------------------------------------------------

# resource "aws_s3_bucket" "logs" {
#   bucket        = "${var.project_name}-logs-${data.aws_caller_identity.current.account_id}"
#   force_destroy = true
#
#   tags = merge(var.tags, { Name = "MailLogs" })
# }
#
# resource "aws_s3_bucket_ownership_controls" "logs" {
#   bucket = aws_s3_bucket.logs.id
#
#   rule {
#     object_ownership = "BucketOwnerPreferred"
#   }
# }
#
# resource "aws_s3_bucket_public_access_block" "logs" {
#   bucket = aws_s3_bucket.logs.id
#
#   block_public_acls       = true
#   block_public_policy     = true
#   ignore_public_acls      = true
#   restrict_public_buckets = true
# }
#
# resource "aws_s3_bucket_lifecycle_configuration" "logs" {
#   bucket = aws_s3_bucket.logs.id
#
#   rule {
#     id     = "expire-logs"
#     status = "Enabled"
#
#     filter {}
#
#     expiration {
#       days = 90
#     }
#   }
# }