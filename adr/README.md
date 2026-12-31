# ADR

このディレクトリは Architecture Decision Record（設計判断の記録）です。
次のセッション（AI セッション含む）では、まずこのディレクトリを読むことで
プロジェクトの意思決定と作業状況を把握できる。

| # | タイトル | 状態 |
|---|---|---|
| [0001](./0001-terraform-in-docker.md) | Terraform は Docker コンテナ内で実行する | 採用（AWS CLI 部分は解決済み → 0003） |
| [0002](./0002-aws-resources.md) | AWS リソース構成（infra/ の中身） | 採用（apply 済み → 0009 I-1） |
| [0003](./0003-terraform-docker-aws-cli.md) | Terraform コンテナへの AWS CLI 同梱 | **解決済み（2026-12-26）** |
| [0004](./0004-existing-resources-alignment.md) | 既存 AWS リソースとの整合と import 戦略 | **完了（import・apply 済み）** |
| [0005](./0005-import-strategy.md) | 既存リソースの import と plan 差分の最小化 | **完了（import 61 リソース・差分最小化済み）** |
| [0006](./0006-front-auth-gaps.md) | フロントエンドの未実装機能と既知の不具合（調査記録） | **完了（実装・動作確認済み。4-d のみ別 issue）** |
| [0007](./0007-angular-v22-upgrade.md) | Angular v19 → v22 アップグレード計画 | **完了（Phase 0〜4 実施済み）** |
| [0008](./0008-ui-redesign.md) | フロントエンド UI デザイン刷新（見栄え改善） | **完了（Phase 1〜6 実施済み）** |
| [0009](./0009-open-issues.md) | 未解決事項の統合リスト（Open Issues） | **作成（作業バックログ。未解決項目の正）** |
| [0010](./0010-terraform-s3-backend.md) | Terraform state の S3 バックエンド化と AWS_PROFILE 運用 | **採用（Phase 4 完了・2026-12-28。残課題: V-2 ドリフト → 0009 I-8 / 第 2 プロファイル リハーサル）** |
| [0011](./0011-personal-settings-slack-notification.md) | 個人設定（メニュー）と Slack 通知機能 + マニュアルページ | **採用（Phase 1〜5 実施済み・T-16 E2E 実測完了・2026-12-30。2026-12-31 改訂（レビュー後修正）+ apply 後再検証 完了）** |

## セッション引き継ぎ方

1. `ARCHITECTURE.md` でプロジェクト全体像を把握する。
2. **現在の作業状況（未解決事項）の正は [0009](./0009-open-issues.md)**。
   0001〜0008 の残課題を統合し、優先度・出典付きで整理したもの。
3. ADR 0001〜0010 は完了済み。詳細な経緯は各ファイルの作業ログを参照。
   **0011 は Phase 1〜5 + T-16 E2E 実測まで完了済み（2026-12-30）。
   2026-12-31 改訂（レビュー後修正）+ apply 後再検証も完了済み**。

## 作業状況（2026-12-31 時点）

- **個人設定 + Slack 通知機能（2026-12-30 実装 + E2E 検証完了・2026-12-31 改訂 + 再検証完了）**: [0011](./0011-personal-settings-slack-notification.md)
  Phase 1〜5 を実施済み。状態は「採用」。実装内容:
  - ツールバーメニュー（`AppMenuComponent`・設定 / Slack マニュアル / サインアウト）+ `/settings` / `/help/slack` ルート
  - Slack 連携バックエンド（`example-mailMailService-settings` DynamoDB テーブル・
    `example-mailMailService-SettingsSlack` Lambda（GET/PUT/DELETE/test・httpMethod ルーティング）・
    新規メール時の Slack 通知（best effort・例外を投げない。2026-12-31 改訂で
    `handleReceiveSESMail` から S3 トリガーの `SlackNotify` Lambda へ分離・下記参照））
  - Phase 2 実装後に APIGW イベント形式（AWS_PROXY）不一致・CORS ヘッダ・`{statusCode, body}` エンベロープ
    の 3 不具合を修正済み（0011 の「Phase 2 実装後の修正」参照）
  - **本番ログイン不具合（2026-12-30 修正・再デプロイ済み）**: 本番ビルドが旧環境の
    Cognito 設定（`environment.production.ts`）を含めていたためサインインが 400 になっていた。
    現環境の値に修正して再ビルド・再デプロイ済み（0011 の「Phase 5 実施時の修正」参照）
  - **T-16 E2E 実測完了（2026-12-30・ユーザー実測）**: V-1〜V-8 を確認済み。
    検証中にバックエンド不具合 2 件（ルーティングのフィールド名誤り → 404 / App-level Token
    によるチーム情報欠如 → 502）を発見・修正済み（0011「Phase 5 実施時の修正」参照）
  - **2026-12-31 改訂（レビュー後修正 1〜5）+ apply 後再検証 完了**:
    Slack 通知を S3 イベントトリガーの別 Lambda（`SlackNotify`）に分離（メール処理経路との
    失敗分離）/ `xoxb-` Bot Token 限定 / API エラー応答の固定化（内部例外詳細を除く）/
    設定画面の競合ガード + 取得失敗の独立状態（再取得操作）/ メタデータ検索を GSI
    `messageId-index` + LastEvaluatedKey ページングへ（古いメール 5 件以上でも通知欠落しない）。
    `terraform apply` + フロント再デプロイ後、V-1（`xoxp-` 拒否）/ V-2 / V-3 / V-5 / V-9 を
    ユーザー実測で確認済み（2026-12-31・0011「レビュー後修正」節および「検証すべき点」参照）

- **Terraform state**: **S3 バックエンドへ移行済み（0010 / Phase 4 完了・2026-12-28）**。
  保存先は `s3://mailapp-terraform-state-<aws-account-id>/terraform.tfstate`（S3 ネイティブロック・
  バージョニング有効）。環境切り替えは `AWS_PROFILE` + `infra/backend.tf` + `infra/terraform.tfvars`
  の 3 点セット（0010 T-14）。残課題は V-2 の既存ドリフト解消（→ 0009 I-8）。
- **Terraform / AWS**: 既存リソースの import・`terraform apply` 済み（0009 I-1〜I-5）。
  Cognito ユーザー作成・front の environment 反映済み。`.terraform.lock.hcl` はコミットしない方針（I-6・0010 T-4 で再確認）。
- **フロントエンド**: Angular v22 アップグレード（0007）・UI 刷新（0008）・認証まわりの不具合修正（0006）完了。
  chromium の Dockerfile 恒久化（E-1）・tsconfig 整備（E-3）・バンドル軽量化（E-4）も対応済み。
- **残る未解決事項は [0009](./0009-open-issues.md) を参照**。実質的に残るのは
  F-1「bulkRead の過剰リクエスト（別 issue 推奨）」、I-7「DynamoDB 非推奨警告（provider v6 まで保留）」、
  I-8「API Gateway integration の既存ドリフト（0010 V-2・要判断）」のみ。