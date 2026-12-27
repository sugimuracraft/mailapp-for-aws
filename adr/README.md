# ADR

このディレクトリは Architecture Decision Record（設計判断の記録）です。
次のセッション（AI セッション含む）では、まずこのディレクトリを読むことで
プロジェクトの意思決定と作業状況を把握できる。

| # | タイトル | 状態 |
|---|---|---|
| [0001](./0001-terraform-in-docker.md) | Terraform は Docker コンテナ内で実行する | 採用（AWS CLI 部分は解決済み → 0003） |
| [0002](./0002-aws-resources.md) | AWS リソース構成（infra/ の中身） | 採用（apply 未実施） |
| [0003](./0003-terraform-docker-aws-cli.md) | Terraform コンテナへの AWS CLI 同梱 | **解決済み（2026-12-26）** |
| [0004](./0004-existing-resources-alignment.md) | 既存 AWS リソースとの整合と import 戦略 | **調査完了・tfvars 作成済み・plan 成功** |
| [0005](./0005-apply-readiness-review.md) | Terraform レシピ精査と apply 前確認 | **未実施（別セッションで対応）** |
| [0006](./0006-front-auth-gaps.md) | フロントエンドの未実装機能と既知の不具合（調査記録） | **調査完了・未対応** |
| [0007](./0007-angular-v22-upgrade.md) | Angular v19 → v22 アップグレード計画 | **未着手（TODOリスト作成済み）** |
| [0008](./0008-ui-redesign.md) | フロントエンド UI デザイン刷新（見栄え改善） | **未着手（TODOリスト作成済み）** |

## セッション引き継ぎ方

1. `ARCHITECTURE.md` でプロジェクト全体像を把握する。
2. このディレクトリの 0001〜0004 を読む。特に：
   - **0003**: Dockerfile 修正（AWS CLI の問題）→ **解決済み**
   - **0004**: 既存リソースとの差分と import 戦略（現在の作業状況の正）
3. `git status` で未コミットの変更を確認する（infra/, docker/terraform/, adr/,
   lambda-functions 再構成, docker-compose.yml, README.md）。

## 次のセッションでの作業手順（ADR 0004 / 0005 より）

1. ~~**Dockerfile 修正**（ADR 0003）~~ → **完了**
2. ~~**tfvars 作成**（既存リソースに合わせる）~~ → **完了**（`infra/terraform.tfvars.example`）
3. ~~**`terraform init` → `plan`** で差分確認~~ → **完了**（79 to add, 0 to change）
4. ~~**import 実行**~~ → **完了（20 リソース取り込み済み）**
5. ~~**`terraform plan` で差分確認**~~ → **完了（59 to add, 16 to change, 0 to destroy）**
6. **apply 前確認**（ADR 0005 のチェックリスト）:
   - AWS 認証情報の更新（ExpiredToken → `aws sts get-caller-identity` で確認）
   - 書き込み権限付き Profile の用意（apply に必要）
   - ADR 0005 の論点 A〜F の精査（API Gateway / IAM / CloudFront / Cognito / SES）
7. **`terraform apply`** → 差分ゼロ or 許容できる変更を確認してから実行