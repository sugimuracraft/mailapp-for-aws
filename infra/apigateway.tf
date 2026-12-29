# ---------------------------------------------------------------------------
# API Gateway (REST) + Cognito Authorizer
#   event.context.email / event.context.sub を Lambda に渡すため、
#   Authorizer は Cognito User Pool を直接使用する。
# ---------------------------------------------------------------------------

resource "aws_api_gateway_rest_api" "this" {
  name        = var.project_name
  description = "メール受信箱 API"

  endpoint_configuration {
    types = ["EDGE"]
  }

  tags = merge(var.tags, { Name = var.project_name })
}

# Cognito User Pool を検証する Authorizer
resource "aws_api_gateway_authorizer" "cognito" {
  name                             = "cognito"
  rest_api_id                      = aws_api_gateway_rest_api.this.id
  type                             = "COGNITO_USER_POOLS"
  provider_arns                    = [aws_cognito_user_pool.this.arn]
  authorizer_result_ttl_in_seconds = 300
}

resource "aws_api_gateway_resource" "emails" {
  rest_api_id = aws_api_gateway_rest_api.this.id
  parent_id   = aws_api_gateway_rest_api.this.root_resource_id
  path_part   = "emails"
}

resource "aws_api_gateway_resource" "email_by_id" {
  rest_api_id = aws_api_gateway_rest_api.this.id
  parent_id   = aws_api_gateway_resource.emails.id
  path_part   = "{messageId}"
}

# 個人設定（ADR-0011 D-5）: /settings/slack + /settings/slack/test
resource "aws_api_gateway_resource" "settings" {
  rest_api_id = aws_api_gateway_rest_api.this.id
  parent_id   = aws_api_gateway_rest_api.this.root_resource_id
  path_part   = "settings"
}

resource "aws_api_gateway_resource" "slack" {
  rest_api_id = aws_api_gateway_rest_api.this.id
  parent_id   = aws_api_gateway_resource.settings.id
  path_part   = "slack"
}

resource "aws_api_gateway_resource" "slack_test" {
  rest_api_id = aws_api_gateway_rest_api.this.id
  parent_id   = aws_api_gateway_resource.slack.id
  path_part   = "test"
}

# ---------------------------------------------------------------------------
# メソッド / 統合定義
# ---------------------------------------------------------------------------

locals {
  # Authorizer を通すメソッド定義。
  # request_parameters はメソッドごとにマップで持つ（ADR-0011 D-5 / T-8:
  # 旧実装の each.key == "list" 三項演算子分岐だと新メソッドに
  # method.request.path.messageId = true が誤適用され 400 になる）。
  api_methods = {
    list = {
      resource_id = aws_api_gateway_resource.emails.id
      http_method = "GET"
      lambda      = module.api_list_emails.invoke_arn
      request_parameters = {
        "method.request.querystring.k" = false
      }
    }
    retrieve = {
      resource_id = aws_api_gateway_resource.email_by_id.id
      http_method = "GET"
      lambda      = module.api_retrieve_email.invoke_arn
      request_parameters = {
        "method.request.path.messageId" = true
      }
    }
    delete = {
      resource_id = aws_api_gateway_resource.email_by_id.id
      http_method = "DELETE"
      lambda      = module.api_delete_email.invoke_arn
      request_parameters = {
        "method.request.path.messageId" = true
      }
    }
    settings_slack_get = {
      resource_id        = aws_api_gateway_resource.slack.id
      http_method        = "GET"
      lambda             = module.api_settings_slack.invoke_arn
      request_parameters = {}
    }
    settings_slack_put = {
      resource_id        = aws_api_gateway_resource.slack.id
      http_method        = "PUT"
      lambda             = module.api_settings_slack.invoke_arn
      request_parameters = {}
    }
    settings_slack_delete = {
      resource_id        = aws_api_gateway_resource.slack.id
      http_method        = "DELETE"
      lambda             = module.api_settings_slack.invoke_arn
      request_parameters = {}
    }
    settings_slack_test = {
      resource_id        = aws_api_gateway_resource.slack_test.id
      http_method        = "POST"
      lambda             = module.api_settings_slack.invoke_arn
      request_parameters = {}
    }
  }
}

resource "aws_api_gateway_method" "this" {
  for_each = local.api_methods

  rest_api_id   = aws_api_gateway_rest_api.this.id
  resource_id   = each.value.resource_id
  http_method   = each.value.http_method
  authorization = "COGNITO_USER_POOLS"
  authorizer_id = aws_api_gateway_authorizer.cognito.id

  request_parameters = each.value.request_parameters
}

resource "aws_api_gateway_integration" "this" {
  for_each = local.api_methods

  rest_api_id             = aws_api_gateway_rest_api.this.id
  resource_id             = each.value.resource_id
  http_method             = aws_api_gateway_method.this[each.key].http_method
  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = each.value.lambda

  # 既存リソースとの差分を最小化（AWS_PROXY のデフォルト値と一致）
  cache_key_parameters = []
  content_handling     = "CONVERT_TO_TEXT"
  passthrough_behavior = "WHEN_NO_TEMPLATES"
  request_parameters   = {}

  # 既存の credentials を保持（AWS_PROXY では不要だが、削除すると再作成される）
  lifecycle {
    ignore_changes = [credentials, request_templates]
  }
}

# ---------------------------------------------------------------------------
# CORS（OPTIONS メソッド）
# ---------------------------------------------------------------------------

locals {
  cors_resources = {
    emails         = aws_api_gateway_resource.emails.id
    email_by_id    = aws_api_gateway_resource.email_by_id.id
    settings_slack = aws_api_gateway_resource.slack.id
    slack_test     = aws_api_gateway_resource.slack_test.id
  }

  cors_allow_methods = {
    emails         = "'GET,OPTIONS'"
    email_by_id    = "'GET,DELETE,OPTIONS'"
    settings_slack = "'GET,PUT,DELETE,POST,OPTIONS'"
    slack_test     = "'GET,PUT,DELETE,POST,OPTIONS'"
  }

  # OPTIONS メソッドの request_parameters（メソッド別マップ。ADR-0011 T-8）。
  cors_request_parameters = {
    emails = {
      "method.request.querystring.k" = false
    }
    email_by_id = {
      "method.request.path.messageId" = true
    }
    settings_slack = {}
    slack_test     = {}
  }
}

resource "aws_api_gateway_method" "options" {
  for_each = local.cors_resources

  rest_api_id   = aws_api_gateway_rest_api.this.id
  resource_id   = each.value
  http_method   = "OPTIONS"
  authorization = "NONE"

  request_parameters = local.cors_request_parameters[each.key]
}

resource "aws_api_gateway_integration" "options" {
  for_each = local.cors_resources

  rest_api_id = aws_api_gateway_rest_api.this.id
  resource_id = each.value
  http_method = aws_api_gateway_method.options[each.key].http_method
  type        = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "options" {
  for_each = local.cors_resources

  rest_api_id = aws_api_gateway_rest_api.this.id
  resource_id = each.value
  http_method = aws_api_gateway_method.options[each.key].http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }

  response_models = {
    "application/json" = "Empty"
  }
}

resource "aws_api_gateway_integration_response" "options" {
  for_each = local.cors_resources

  rest_api_id = aws_api_gateway_rest_api.this.id
  resource_id = each.value
  http_method = aws_api_gateway_method.options[each.key].http_method
  status_code = aws_api_gateway_method_response.options[each.key].status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = local.cors_allow_methods[each.key]
    "method.response.header.Access-Control-Allow-Origin"  = "'${var.cors_allow_origin}'"
  }

  depends_on = [aws_api_gateway_integration.options]
}

# ---------------------------------------------------------------------------
# ステージ / デプロイ / スロットリング
# ---------------------------------------------------------------------------

resource "aws_api_gateway_deployment" "this" {
  rest_api_id = aws_api_gateway_rest_api.this.id

  # メソッド / 統合の変化をデプロイに反映する
  triggers = {
    methods      = join(",", [for m in aws_api_gateway_method.this : m.id])
    integrations = join(",", [for i in aws_api_gateway_integration.this : i.id])
  }

  depends_on = [
    aws_api_gateway_integration.this,
    aws_api_gateway_integration_response.options,
  ]

  lifecycle {
    create_before_destroy = true
    # NOTE: 以前は import 直後の triggers（known after apply）による再作成を避けるため
    #   ignore_changes = [triggers] を置いていたが、すると新メソッド追加時に
    #   デプロイが更新されずステージに反映されない（ADR-0011 T-8 で実際に発生）。
    #   import は完了済みなので ignore_changes を外し、メソッド / 統合の変化を
    #   デプロイに反映する（triggers のコメントの本来の意図）ようにした。
  }
}

resource "aws_cloudwatch_log_group" "api_access" {
  name              = "/aws/apigateway/${var.project_name}-${var.api_stage_name}"
  retention_in_days = var.lambda_log_retention_days

  tags = merge(var.tags, { Name = "${var.project_name}-access" })
}

resource "aws_api_gateway_stage" "this" {
  rest_api_id   = aws_api_gateway_rest_api.this.id
  deployment_id = aws_api_gateway_deployment.this.id
  stage_name    = var.api_stage_name

  # access_log_settings は CloudWatch Logs role ARN がアカウント設定に必要
  # aws_api_gateway_account リソースで設定するか、access_log_settings を削除して無効化
  # access_log_settings {
  #   destination_arn = aws_cloudwatch_log_group.api_access.arn
  #   format          = "$context.requestId $context.httpMethod $context.path $context.status $context.responseLatency"
  # }

  tags = merge(var.tags, { Name = "${var.project_name}-mail-api-${var.api_stage_name}" })

  lifecycle {
    # access_log_settings は CloudWatch Logs role ARN の設定が必要
    ignore_changes = [access_log_settings]
  }
}

resource "aws_api_gateway_method_settings" "this" {
  rest_api_id = aws_api_gateway_rest_api.this.id
  stage_name  = aws_api_gateway_stage.this.stage_name
  method_path = "*/*"

  settings {
    throttling_rate_limit  = var.api_throttle_rate_limit
    throttling_burst_limit = var.api_throttle_burst_limit
    metrics_enabled        = true
    # logging_level は CloudWatch Logs role ARN が必要
    # aws_api_gateway_account で設定後、"ERROR" や "INFO" に変更可能
    logging_level      = "OFF"
    data_trace_enabled = false
  }
}

# ---------------------------------------------------------------------------
# カスタムドメイン（api_domain_name 指定時のみ）
#   EDGE エンドポイント用なので ACM 証明書は us-east-1 に作成する。
# ---------------------------------------------------------------------------

resource "aws_api_gateway_domain_name" "this" {
  count = var.api_domain_name == null ? 0 : 1

  domain_name              = var.api_domain_name
  regional_certificate_arn = local.api_acm_certificate_arn

  endpoint_configuration {
    types = ["EDGE"]
  }

  tags = merge(var.tags, { Name = var.api_domain_name })

  lifecycle {
    # certificate_arn → regional_certificate_arn の移行による競合を回避
    # 既存リソースは certificate_arn を使用しているが、EDGE エンドポイントには regional_certificate_arn が必要
    ignore_changes = [certificate_arn]
  }
}

resource "aws_api_gateway_base_path_mapping" "this" {
  count = var.api_domain_name == null ? 0 : 1

  api_id      = aws_api_gateway_rest_api.this.id
  stage_name  = aws_api_gateway_stage.this.stage_name
  domain_name = aws_api_gateway_domain_name.this[0].domain_name

  lifecycle {
    # 既存の base_path_mapping を import してから適用
    # または、既存のマッピングを削除してから apply
    ignore_changes = [api_id, stage_name]
  }
}

resource "aws_route53_record" "api_alias_a" {
  count = var.api_domain_name == null || var.route53_zone_name == null ? 0 : 1

  zone_id = data.aws_route53_zone.this[0].zone_id
  name    = var.api_domain_name
  type    = "A"

  alias {
    name                   = aws_api_gateway_domain_name.this[0].cloudfront_domain_name
    zone_id                = aws_api_gateway_domain_name.this[0].cloudfront_zone_id
    evaluate_target_health = false
  }
}

resource "aws_route53_record" "api_alias_aaaa" {
  count = var.api_domain_name == null || var.route53_zone_name == null ? 0 : 1

  zone_id = data.aws_route53_zone.this[0].zone_id
  name    = var.api_domain_name
  type    = "AAAA"

  alias {
    name                   = aws_api_gateway_domain_name.this[0].cloudfront_domain_name
    zone_id                = aws_api_gateway_domain_name.this[0].cloudfront_zone_id
    evaluate_target_health = false
  }
}