# ADR: Terraform は Docker コンテナ内で実行する

- 日付: 2026-12-26
- 状態: 採用（一部未完了。残作業は [0003](./0003-terraform-docker-aws-cli.md) 参照）

## 背景

`example-mail.net`（実ドメインは saintsouth.net / sugimuracraft.com）のサーバーレスメールサービス
（ARCHITECTURE.md 参照）のインフラを Terraform で管理したい。
ホストに Terraform をインストールせず、**Terraform Docker イメージからコンテナを起動し、
その中で `infra/` をマウントして `docker compose exec terraform ...` で実行する**方針。

## 決定

1. Terraform 定義は `infra/` に置く（ルートモジュール + `infra/modules/lambda`）。
2. `docker-compose.yml` に `terraform` サービスを追加する。
   - イメージ: `docker/terraform/Dockerfile`（`hashicorp/terraform:1.17` ベース）
   - マウント: `./infra` → `/code`（working_dir）、`./lambda-functions` → `/lambda-functions:ro`、
     `~/.aws` → `/root/.aws:ro`
   - 環境変数: AWS 認証系（AWS_PROFILE / AWS_REGION / AWS_ACCESS_KEY_ID 等）をホストから引き継ぐ
3. Lambda ソースのパスは `TF_VAR_lambda_source_dir=/lambda-functions` で注入する
   （infra/ だけをマウントするため、コンテナ内の相対パス `../lambda-functions` では解決できない）。
4. 実行方法:
   ```sh
   docker compose build terraform
   docker compose run --rm terraform init
   docker compose run --rm terraform plan
   docker compose run --rm terraform apply
   # またはコンテナを起動したまま:
   docker compose up -d terraform
   docker compose exec terraform init
   ```
5. バックエンドはローカル state（`infra/terraform.tfstate`）。S3 バックエンドへの切替は
   `infra/versions.tf` のコメント参照。

## 結果

- Terraform 1.17.3 + AWS Provider v5.100.0 で `terraform init` / `validate` / `fmt -check` が成功。
- `plan` は変数注入まで確認済み（AWS 認証情報未設定のため STS 検証は未達。実環境で再実行すること）。
- **残作業**: AWS CLI の同梱方法に修正が必要 → [0003](./0003-terraform-docker-aws-cli.md)