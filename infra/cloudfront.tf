# ---------------------------------------------------------------------------
# フロントエンド配信用 CloudFront（S3 + OAC）
#   Angular SPA は history routing のため 403 を index.html にフォールバックする。
#   （既存リソースに合わせる: Logging 無効、403 のみフォールバック）
# ---------------------------------------------------------------------------

locals {
  # OAC: 既存の ID が指定されていればそれを使い、なければ新規作成する。
  cloudfront_oac_id = var.cloudfront_oac_id
}

resource "aws_cloudfront_origin_access_control" "web" {
  count = var.cloudfront_oac_id == null ? 1 : 0

  name                              = "${var.project_name}-web-oac"
  description                       = "OAC for ${var.project_name} web distribution"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_distribution" "web" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = "${var.project_name} mail web UI"
  default_root_object = "index.html"

  aliases = var.web_domain_name == null ? [] : [var.web_domain_name]

  origin {
    domain_name              = aws_s3_bucket.web.bucket_regional_domain_name
    origin_id                = "s3-${var.project_name}-web"
    origin_access_control_id = var.cloudfront_oac_id != null ? var.cloudfront_oac_id : aws_cloudfront_origin_access_control.web[0].id
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "s3-${var.project_name}-web"
    viewer_protocol_policy = "redirect-to-https"

    compress = true

    forwarded_values {
      query_string = false

      cookies {
        forward = "none"
      }
    }

    min_ttl     = 0
    default_ttl = 3600
    max_ttl     = 86400
  }

  # SPA のフォールバック（index.html を返す）
  #   既存リソースは 403 のみ設定（ADR 0004: 404 は追加しない）
  custom_error_response {
    error_code            = 403
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 10
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = var.web_domain_name == null
    acm_certificate_arn            = var.web_domain_name == null ? null : local.web_acm_certificate_arn
    ssl_support_method             = var.web_domain_name == null ? null : "sni-only"
    minimum_protocol_version       = var.web_domain_name == null ? null : "TLSv1.2_2021"
  }

  # Logging は既存リソースに合わせず無効（ADR 0004: 改善点「CloudFront Logging を有効化 → 不要」）

  tags = merge(var.tags, { Name = "${var.project_name}-web" })
}

resource "aws_route53_record" "web_alias_a" {
  count = var.web_domain_name == null || var.route53_zone_name == null ? 0 : 1

  zone_id = data.aws_route53_zone.this[0].zone_id
  name    = var.web_domain_name
  type    = "A"

  alias {
    name                   = aws_cloudfront_distribution.web.domain_name
    zone_id                = aws_cloudfront_distribution.web.hosted_zone_id
    evaluate_target_health = false
  }
}

resource "aws_route53_record" "web_alias_aaaa" {
  count = var.web_domain_name == null || var.route53_zone_name == null ? 0 : 1

  zone_id = data.aws_route53_zone.this[0].zone_id
  name    = var.web_domain_name
  type    = "AAAA"

  alias {
    name                   = aws_cloudfront_distribution.web.domain_name
    zone_id                = aws_cloudfront_distribution.web.hosted_zone_id
    evaluate_target_health = false
  }
}

# ---------------------------------------------------------------------------
# CloudFront ログバケット（現在未使用: Logging 無効）
#   将来的に Logging を有効化する場合は、distribution の logging_config を
#   再有効化し、以下のバケットポリシーを解除する。
# ---------------------------------------------------------------------------

# data "aws_iam_policy_document" "logs" {
#   statement {
#     sid       = "AllowCloudFrontLogDelivery"
#     effect    = "Allow"
#     actions   = ["s3:PutObject"]
#     resources = ["${aws_s3_bucket.logs.arn}/*"]
#
#     principals {
#       type        = "Service"
#       identifiers = ["cloudfront.amazonaws.com", "logs.${var.aws_region}.amazonaws.com"]
#     }
#
#     condition {
#       test     = "StringEquals"
#       variable = "AWS:SourceAccount"
#       values   = [data.aws_caller_identity.current.account_id]
#     }
#   }
# }
#
# resource "aws_s3_bucket_policy" "logs" {
#   bucket = aws_s3_bucket.logs.id
#   policy = data.aws_iam_policy_document.logs.json
# }