# ---------------------------------------------------------------------------
# メールメタデータ用 DynamoDB テーブル
#   主キー: user (HASH) + receivedAt (RANGE)
#   LSI   : status-index  (user, status)
#   GSI   : messageId-index (messageId)
# ---------------------------------------------------------------------------

resource "aws_dynamodb_table" "mail" {
  name         = local.dynamodb_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user"
  range_key    = "receivedAt"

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
    name            = "messageId-index"
    hash_key        = "messageId"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  tags = merge(var.tags, { Name = "Mail" })
}