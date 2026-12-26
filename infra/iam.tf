# ---------------------------------------------------------------------------
# Lambda 用 IAM ロール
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

resource "aws_iam_role" "lambda" {
  name               = "${var.project_name}-lambda"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume_role.json

  tags = merge(var.tags, { Name = "${var.project_name}-lambda" })
}

resource "aws_iam_role_policy_attachment" "lambda_basic_execution" {
  role       = aws_iam_role.lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# ---------------------------------------------------------------------------
# handleReceiveSESMail 用 IAM ロール（SNS トリガー + S3 + DynamoDB）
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
}

resource "aws_iam_role_policy" "handle_receive_ses_mail" {
  name   = "${var.project_name}-handle-receive-ses-mail"
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.handle_receive_ses_mail.json
}

# ---------------------------------------------------------------------------
# API Lambda 用 IAM ロール（DynamoDB + S3）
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

  statement {
    sid       = "S3ReadWrite"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.mail.arn}/*"]
  }
}

resource "aws_iam_role_policy" "api_lambda" {
  name   = "${var.project_name}-api-lambda"
  role   = aws_iam_role.lambda.id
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