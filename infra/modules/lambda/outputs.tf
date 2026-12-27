output "function_name" {
  description = "Lambda 関数名"
  value       = aws_lambda_function.this.function_name
}

output "function_arn" {
  description = "Lambda 関数 ARN"
  value       = aws_lambda_function.this.arn
}

output "invoke_arn" {
  description = "Lambda 呼び出し用 ARN（API Gateway 統合に使用）"
  value       = aws_lambda_function.this.invoke_arn
}

output "qualified_arn" {
  description = "修飾付き Lambda ARN"
  value       = aws_lambda_function.this.qualified_arn
}