# ---------------------------------------------------------------------------
# SES 受信通知用 SNS トリガー（標準トピック）
# ---------------------------------------------------------------------------

resource "aws_sns_topic" "ses_receive_mail" {
  name         = "SESReceiveMail"
  display_name = "SES Receive Mail"
  # ⚠️ kms_master_key_id は意図的に未設定

  tags = merge(var.tags, { Name = "Mail" })
}

# SES がメール受信通知を publish できるようにするトピックポリシー。
#
# 【経緯・実測済み事実】(2026-12-29 の受信障害調査より)
# - SES の SNS Publish はコンテキストに aws:SourceOwner を設定する
#   (aws:SourceAccount は設定されない。S3 PutObject とは異なる)。
#   AWS:SourceAccount 条件では publish が全滅した
#   (PublishFailure=3 / PublishExpired=3、PublishSuccess=0、Lambda 不起動)。
# - Principal "Service: ses.amazonaws.com" + aws:SourceOwner でも
#   publish は失敗した (12/29 04:20Z の受信 1 件で PublishFailure=1)。
# - 実証済みの動作構成はコンソールテンプレート形式の
#   Principal "*" + aws:SourceOwner 条件
#   (setup.md の手動構築ポリシーは正常に動作 PublishFailure=0)。
#   なお、サービスプリンシパル (ses.amazonaws.com) は S3 バケットポリシーでは
#   機能するが、SNS トピックポリシーでは SES の publish にマッチしない模様。
# - ここではその実証済み構成を再現する。aws:SourceOwner 条件で
#   同一アカウントからの publish に限定し、action も SNS:Publish のみに留める。
data "aws_iam_policy_document" "ses_receive_mail" {
  statement {
    sid       = "AllowSESPublish"
    effect    = "Allow"
    actions   = ["SNS:Publish"]
    resources = [aws_sns_topic.ses_receive_mail.arn]

    principals {
      type        = "AWS"
      identifiers = ["*"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceOwner"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

resource "aws_sns_topic_policy" "ses_receive_mail" {
  arn    = aws_sns_topic.ses_receive_mail.arn
  policy = data.aws_iam_policy_document.ses_receive_mail.json
}

# ---------------------------------------------------------------------------
# SES ドメイン検証 + DKIM
# ---------------------------------------------------------------------------

# SES ドメイン検証（DKIM は Easy DKIM で自動生成）
resource "aws_ses_domain_identity" "mail_domain" {
  domain = var.mail_domain_name
}

resource "aws_ses_domain_dkim" "mail_domain" {
  domain = aws_ses_domain_identity.mail_domain.domain
}

# DKIM の CNAME レコード（route53_zone_name 指定時のみ自動投入）
#   dkim_tokens は apply 後に決定されるため、count で制御するのではなく、
#   for_each を使うか、apply 後に手動で DNS に登録する必要がある。
#   ここでは outputs.tf で DKIM レコードを出力し、手動登録を想定する。
#   （自動投入する場合は、apply を 2回実行するか、-target を使う）
#
# resource "aws_route53_record" "ses_dkim" {
#   count = var.route53_zone_name == null ? 0 : length(aws_ses_domain_dkim.mail_domain.dkim_tokens)
#   ...
# }

# カスタム MAIL FROM ドメイン（smtp.<domain>）の検証用 TXT レコード
resource "aws_ses_domain_mail_from" "this" {
  domain           = aws_ses_domain_identity.mail_domain.domain
  mail_from_domain = "smtp.${var.mail_domain_name}"
}

resource "aws_route53_record" "mail_from_mx" {
  count = var.route53_zone_name == null ? 0 : 1

  zone_id = data.aws_route53_zone.this[0].zone_id
  name    = aws_ses_domain_mail_from.this.mail_from_domain
  type    = "MX"
  ttl     = 600
  records = ["10 feedback-smtp.${var.aws_region}.amazonses.com"]
}

resource "aws_route53_record" "mail_from_spf" {
  count = var.route53_zone_name == null ? 0 : 1

  zone_id = data.aws_route53_zone.this[0].zone_id
  name    = aws_ses_domain_mail_from.this.mail_from_domain
  type    = "TXT"
  ttl     = 600
  records = ["v=spf1 include:amazonses.com ~all"]
}

# ---------------------------------------------------------------------------
# SES 受信ルールセット / ルール（S3 一時保存 + SNS 通知）
# ---------------------------------------------------------------------------

resource "aws_ses_receipt_rule_set" "this" {
  rule_set_name = var.ses_receipt_rule_set_name
}

resource "aws_ses_active_receipt_rule_set" "this" {
  rule_set_name = aws_ses_receipt_rule_set.this.rule_set_name
}

resource "aws_ses_receipt_rule" "receive" {
  name          = var.ses_receipt_rule_name
  rule_set_name = aws_ses_receipt_rule_set.this.rule_set_name
  enabled       = true
  scan_enabled  = true # スパム / ウイルススキャン

  tls_policy = "Optional"

  s3_action {
    bucket_name       = aws_s3_bucket.mail.bucket
    object_key_prefix = "borrowing/"
    position          = 1
    topic_arn         = aws_sns_topic.ses_receive_mail.arn
  }

  depends_on = [aws_s3_bucket_policy.mail]
}

# ---------------------------------------------------------------------------
# 受信を可能にする MX / SPF レコード（<domain> 全体）
# ---------------------------------------------------------------------------

resource "aws_route53_record" "receive_mx" {
  count = var.route53_zone_name == null ? 0 : 1

  zone_id = data.aws_route53_zone.this[0].zone_id
  name    = var.mail_domain_name
  type    = "MX"
  ttl     = 600
  records = ["10 inbound-smtp.${var.aws_region}.amazonaws.com"]
}

resource "aws_route53_record" "receive_spf" {
  count = var.route53_zone_name == null ? 0 : 1

  zone_id = data.aws_route53_zone.this[0].zone_id
  name    = var.mail_domain_name
  type    = "TXT"
  ttl     = 600
  records = ["v=spf1 include:amazonses.com ~all"]
}

# SES 検証用の TXT レコード（route53_zone_name 指定時のみ自動投入）
#   既存ドメインは検証済み Success のため、apply で DNS が上書きされるリスクがある。
#   verification_token は computed のため ignore_changes では無視できないが、
#   records の上書きは apply 時に確認される。既存リソースを優先するため、
#   このレコード自体を無効化し、DNS は手動管理とする。
resource "aws_route53_record" "domain_verification" {
  count = var.route53_zone_name == null ? 0 : 1

  zone_id = data.aws_route53_zone.this[0].zone_id
  name    = "_amazonses.${var.mail_domain_name}"
  type    = "TXT"
  ttl     = 600
  records = [aws_ses_domain_identity.mail_domain.verification_token]

  # 既存ドメインは検証済みのため、DNS レコードの上書きを避ける
  lifecycle {
    ignore_changes = [records]
  }
}

# ---------------------------------------------------------------------------
# Route53 ゾーンの参照（route53_zone_name 指定時のみ）
# ---------------------------------------------------------------------------

data "aws_route53_zone" "this" {
  count = var.route53_zone_name == null ? 0 : 1

  name         = var.route53_zone_name
  private_zone = false
}