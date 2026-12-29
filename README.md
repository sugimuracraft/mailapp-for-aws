# Backend

API Gateway (with Cognito Auth) + Lambda + DynamoDB, S3.

プロジェクト全体の概要は [ARCHITECTURE.md](./ARCHITECTURE.md) を参照。

* [DynamoDB SDK for JavaScript (v3)](https://docs.aws.amazon.com/ja_jp/sdk-for-javascript/v3/developer-guide/javascript_dynamodb_code_examples.html)
* [S3 SDK for JavaScript (v3)](https://docs.aws.amazon.com/ja_jp/sdk-for-javascript/v3/developer-guide/javascript_s3_code_examples.html)

# API Gateway (with Cognito Auth)
[Integrating the REST API with the Amazon Cognito user pool](https://docs.aws.amazon.com/ja_jp/apigateway/latest/developerguide/apigateway-enable-cognito-user-pool.html)
[Cognito info Mapping](https://docs.aws.amazon.com/ja_jp/apigateway/latest/developerguide/api-gateway-mapping-template-reference.html)

# Lambda
cognito info can get following.

```js
event.context.email  // cognito user's email
event.context.sub  // cognito user's id
```

[new Error](https://docs.aws.amazon.com/ja_jp/lambda/latest/dg/typescript-exceptions.html)

# DynamoDB
* [Query Description](https://docs.aws.amazon.com/ja_jp/amazondynamodb/latest/developerguide/GettingStarted.Query.html)
  * [Query Docs](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/Package/-aws-sdk-lib-dynamodb/Class/QueryCommand/)

# S3

# Terraform state

Terraform state は **S3 バックエンド**（`s3://mailapp-terraform-state-<account-id>/terraform.tfstate`・
S3 ネイティブロック）で管理しています。環境切り替えは `AWS_PROFILE` + `infra/backend.tf` +
`infra/terraform.tfvars` の 3 点セットで行います。

詳細（bootstrap 手順・復旧手順・リスク）は [adr/0010-terraform-s3-backend.md](./adr/0010-terraform-s3-backend.md)
および [ARCHITECTURE.md](./ARCHITECTURE.md) の「Terraform state の管理」を参照。

