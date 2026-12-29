# ---------------------------------------------------------------------------
# メールメタデータ用 DynamoDB テーブル
#   主キー: user (HASH) + receivedAt (RANGE)
#   LSI   : status-index  (user, status)
#   GSI   : messageId-index (messageId)
# ---------------------------------------------------------------------------

resource "aws_dynamodb_table" "mail" {
  name         = local.dynamodb_table_name
  billing_mode = "PAY_PER_REQUEST"

  # NOTE: hash_key / range_key は provider v6 で非推奨警告が出るが、
  #   key_schema ブロックは GSI 内でのみ使用可能。テーブルレベルでは继续使用。
  hash_key  = "user"
  range_key = "receivedAt"

  attribute {
    name = "user"
    type = "S"
  }

  attribute {
    name = "receivedAt"
    type = "S"
  }

  attribute {
    name = "status"
    type = "S"
  }

  attribute {
    name = "messageId"
    type = "S"
  }

  # LSI: (user, status) — hash key は主キーの hash key を継承する
  local_secondary_index {
    name               = "status-index"
    range_key          = "status"
    projection_type    = "ALL"
    non_key_attributes = ["messageId", "from", "subject"]
  }

  # GSI: messageId-index — retrieve / delete Lambda から参照される
  global_secondary_index {
    name = "messageId-index"
    key_schema {
      attribute_name = "messageId"
      key_type       = "HASH"
    }
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  tags = merge(var.tags, { Name = "Mail" })
}

# ---------------------------------------------------------------------------
# 個人設定用 DynamoDB テーブル（ADR-0011 D-4）
#   主キー: user (HASH) ← mail テーブルと同じキー方式（Cognito email のローカルパート）
#   Item 例: { user, slack: { enabled, botToken, teamId, teamName,
#              destinationType, destinationId, updatedAt } }
#   mail テーブルに混在させない理由: メール一覧は Query(user = ...) であり、
#   同一 PK の設定 item が Query 結果に混入して既存の list 動作を壊れるため。
# ---------------------------------------------------------------------------

resource "aws_dynamodb_table" "settings" {
  name         = local.dynamodb_settings_table_name
  billing_mode = "PAY_PER_REQUEST"

  # NOTE: mail テーブルと同じく provider v6 の非推奨警告が出るが继续使用。
  hash_key = "user"

  attribute {
    name = "user"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }

  tags = merge(var.tags, { Name = "Settings" })
}