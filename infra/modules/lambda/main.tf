variable "function_name" {
  description = "Lambda 関数名"
  type        = string
}

variable "description" {
  description = "Lambda 関数の説明"
  type        = string
  default     = ""
}

variable "working_dir" {
  description = <<-EOT
    Lambda のデプロイパッケージルート。配下の全ファイルが zip 化される。
    ESM (.mjs) を使う場合は package.json に "type": "module" が必要。
    AWS SDK v3 は Lambda ランタイム組み込みのため node_modules は不要。
  EOT
  type        = string
}

variable "archive_output_dir" {
  description = <<-EOT
    zip の出力先ディレクトリ。書き込み可能なパスを指定する
    （lambda-functions/ は read-only マウントのため）。
  EOT
  type        = string
}

variable "handler" {
  description = "Lambda ハンドラ（例: handle-receive-ses-mail.handler）"
  type        = string
}

variable "runtime" {
  description = "Lambda ランタイム"
  type        = string
  default     = "nodejs20.x"
}

variable "architectures" {
  description = "Lambda アーキテクチャ"
  type        = list(string)
  default     = ["arm64"]
}

variable "timeout" {
  description = "Lambda タイムアウト（秒）"
  type        = number
  default     = 30
}

variable "memory_size" {
  description = "Lambda メモリサイズ (MB)"
  type        = number
  default     = 256
}

variable "role_arn" {
  description = "Lambda 実行ロール ARN"
  type        = string
}

variable "environment_variables" {
  description = "Lambda 環境変数"
  type        = map(string)
  default     = {}
}

variable "log_retention_days" {
  description = "CloudWatch Logs の保持日数"
  type        = number
  default     = 14
}

variable "tags" {
  description = "付与するタグ"
  type        = map(string)
  default     = {}
}

# Lambda コードを zip 化する。working_dir 直下のファイルを相対パスで含める。
#   出力先は書き込み可能な archive_output_dir を使う
#   （lambda-functions/ は read-only マウントのため）。
data "archive_file" "this" {
  type        = "zip"
  source_dir  = var.working_dir
  output_path = "${var.archive_output_dir}/${var.function_name}.zip"
}

resource "aws_cloudwatch_log_group" "this" {
  name              = "/aws/lambda/${var.function_name}"
  retention_in_days = var.log_retention_days

  tags = merge(var.tags, { Name = var.function_name })
}

resource "aws_lambda_function" "this" {
  function_name = var.function_name
  description   = var.description
  role          = var.role_arn

  filename         = data.archive_file.this.output_path
  source_code_hash = data.archive_file.this.output_base64sha256

  runtime       = var.runtime
  architectures = var.architectures
  handler       = var.handler
  timeout       = var.timeout
  memory_size   = var.memory_size

  environment {
    variables = var.environment_variables
  }

  depends_on = [aws_cloudwatch_log_group.this]

  tags = merge(var.tags, { Name = var.function_name })
}