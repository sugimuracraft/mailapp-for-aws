# ADR: 未解決事項の統合リスト（Open Issues）

- 日付: 2026-12-27
- 状態: **作成**（ADR 0001〜0008 から未解決事項を抽出・統合。次のセッションでの作業バックログとして使用）

## 概要

`adr/` 0001〜0008 に散在する未解決事項（open issues）を抽出・統合した一覧。
次のセッション（AI セッション含む）で引き継げるよう、項目ごとに出典 ADR・優先度・現状を付与する。

- 優先度: **高** = デプロイのブロッカー / **中** = 早期対応推奨 / **低** = 余力に応じて
- 「保留」= 意図的に先送り（条件成熟時に再評価）

> 注: `adr/README.md` の状態テーブルは実態と乖離している（→ §4 D-2）。本書は各 ADR 本体の実況を反映する。

## サマリーテーブル

| # | 分類 | 項目 | 出典 | 優先度 | 状態 |
|---|---|---|---|---|---|
| I-1 | インフラ | `terraform apply` 未実施（差分詳細確認含む） | 0002/0003/0004/0005 | **高** | 済 |
| I-2 | インフラ | apply 後: Cognito ユーザー作成（CLI） | 0003 | 高 | 済 |
| I-3 | インフラ | apply 後: outputs を `front/.../environment.*.ts` に反映 | 0002/0003 | 高 | 済 |
| I-4 | インフラ | apply 後: SES ドメイン検証ステータス確認（DNS 传播待ち） | 0002/0003 | 中 | 済 |
| I-5 | インフラ | Cognito callback/logout URLs を tfvars に設定 | 0004 | 中 | 済 |
| I-6 | インフラ | `.terraform.lock.hcl` のコミット要否判断 | 0002/0003/0010 | 中 | **済（コミットしない・0010 T-4）** |
| I-7 | インフラ | DynamoDB hash/range key 非推奨警告 | 0004 | 低 | 保留（provider v6） |
| I-8 | インフラ | 既存ドリフト: API Gateway integration 3 件が AWS 側に存在しない（plan exit=2） | 0010 V-2 | 中 | apply実施済み、差分なし |
| F-1 | フロント | 4-d: bulkRead の過剰リクエスト → 既読化専用 API（バックエンド） | 0006 | 中 | 未着手（別 issue 推奨） |
| F-2 | フロント | 実 Cognito サインイン → 実データ目視確認（一覧/詳細/HTML iframe） | 0008 | 中 | 済 |
| F-3 | フロント | email-list ツールバー `{{ appName }}` の DOM 検証（認証必須） | 0008 | 低 | 済 |
| E-1 | 環境 | chromium の恒久化 → `docker/angular/Dockerfile` への追記 | 0008 | 中 | **済**（chromium + CHROME_BIN 同梱） |
| E-2 | 環境 | コンテナ内 `ng update` residual プロセス（sleep）の kill | 0008 | 低 | 済 |
| E-3 | 環境 | ルート `tsconfig.json` 整備（素の `tsc --noEmit` を通す） | 0008 | 低 | **済**（`types: ["jasmine"]`・EXIT 0） |
| E-4 | 環境 | バンドルサイズ ~968kB ≈ error budget(1mb) の 94.6%（余裕 ~32kB） | 0008 | 中 | **済**（詳細遅延ロードで 894kB・▲74kB） |
| D-1 | ドキュメント | Vite watcher の知見（編集後 ng serve 再起動必須）の記載 | 0008 | 中 | **済**（front/README.md） |
| D-2 | ドキュメント | `adr/README.md` の状態テーブル乖離 / 0005 リンク切れ | （0009 作成時発見） | 中 | **済**（README 修正） |

---

## 1. インフラ / Terraform

最大のブロッカーは **`terraform apply` の未実施**（I-1）。本章の他の項目は apply 待ちまたは判断材料。

### I-1. `terraform apply` 未実施（高）

- **出典**: 0002（状態: apply 未実施）, 0003（チェックリスト）, 0004（残作業・高）, 0005（残作業）
- **現状**: `terraform plan` 成功済み。直近の差分は **15 to add, 36 to change, 3 to destroy**（0005）。
  destroy 3 件は API Gateway integration の type 変更（AWS → AWS_PROXY）で不可避・動作改善。
- **必要作業**:
  1. AWS 認証情報の更新（ExpiredToken → `aws sts get-caller-identity` で確認）
  2. 書き込み権限付き Profile の用意（apply に必要）
  3. 差分の詳細確認: 更新予定 36 リソースの内容（タグ・環境変数等）に意図しない変更がないか検証（0005）
  4. `docker compose run --rm terraform apply` → 差分ゼロ or 許容できる変更を確認してから実行
- **注意**: API Gateway integration の再作成により、一時的に API が利用できなくなる可能性（0005）。

### I-2. apply 後: Cognito ユーザー作成（高・apply 待ち）

- **出典**: 0003（チェックリスト）, 0002
- **内容**: `allow_admin_create_user_only = true` のため self-signup 不可。apply 後、
  `aws cognito-idp admin-create-user --username <user>@<domain> ...` でユーザーを CLI 作成する運用。
- **備考**: 0006 で signup フローは「方針 A（管理者発行的）」として確定済み。インフラ変更なし。

### I-3. apply 後: outputs を front の environment に反映（高・apply 待ち）

- **出典**: 0003（チェックリスト）, 0002（outputs.tf）
- **内容**: `infra/outputs.tf` の値（`cognito_user_pool_id` / `cognito_client_id` / `api_url` / `web_url` 等）で
  `front/core/src/environments/environment.*.ts` を更新（sample は `environment.sample.ts`）。
- **注意**: environment.*.ts の多くは gitignore 対象（→ §5 留意点）。git に残るのは sample のみ。

### I-4. apply 後: SES ドメイン検証ステータス確認（中・apply 待ち）

- **出典**: 0002（未検証・留意点）, 0003
- **内容**: SES ドメイン検証は DNS 传播待ちがあるため、apply 後に `verification_status` を確認する。
  DKIM CNAME / MX / SPF / 検証 TXT の DNS レコードは outputs.tf（または `route53_zone_name` 自動投入）を参照。

### I-5. Cognito callback/logout URLs の tfvars 設定（中）

- **出典**: 0004（残作業・中）
- **内容**: フロントのデプロイ URL に合わせて `cognito_callback_urls` / `cognito_logout_urls` を tfvars に記述。
  フロントデプロイ先が確定していない場合は、デプロイ時に併せて設定する。

### I-6. `.terraform.lock.hcl` のコミット要否判断（中）→ **決定済み（2026-12-28）**

- **出典**: 0002, 0003（チェックリスト）, 0010（T-4 で再確認・決定）
- **内容**: 現状 `infra/.gitignore` で除外中。Terraform の provider バージョン固定の観点では
  コミットが推奨される（0002 にも「コミットすること」と記載）。判断して gitignore から外すか決定する。
- **決定（0010 T-4・2026-12-28）**: **コミットしない方針を維持**。`terraform.tfvars` と同じローカル管理を継続し、
  backend 化後も provider バージョンは `versions.tf` の `required_providers` 制約（`aws ~> 6.0` / `archive ~> 2.4`）で担保する。
  lock ファイルはローカル再現用として残す（0009 I-6 の「コミットしない」方針と整合）。

### I-7. DynamoDB hash/range key 非推奨警告（低・保留）

- **出典**: 0004（残作業・低）
- **内容**: `terraform validate` 時の非推奨警告のみ。provider v6 では `key_schema` ブロックが存在しないため当面現状維持。
  provider アップグレード時に再評価。

### I-8. 既存ドリフト: API Gateway integration 3 件が AWS 側に存在しない（中・要判断）

- **出典**: 0010（V-2 / T-11 の実測結果・Phase 2 から引き継ぎ）
- apply 実施済み、差分なし

---

## 2. フロントエンド

### F-1. 4-d: bulkRead の過剰リクエスト（中・別 issue 推奨）

- **出典**: 0006（残課題・4-d）, 0007（Phase 4 で影響なしと確認済み）
- **内容**: bulkRead は選択 ID 数ぶん `retrieve$()` を発火する（retrieve = 既読化をバックエンドが兼務）。
  50 件選択すると GET 50 リクエストになる。**既読化専用 API（PATCH 等）の追加**が望ましい。
- **備考**: バックエンド変更（`lambda-functions/api/emails/`）を伴うため、0006 の記載どおり別 issue 化を推奨。
  Angular v22 アップグレード（0007）はこの実装に影響しないことを確認済み。

### F-2. 実 Cognito サインイン → 実データ目視確認（中・認証情報必要）

- **出典**: 0008（Phase 2〜5 の残課題・M-2 / M-4）
- **内容**: 実 Cognito ユーザーでのサインイン → メール一覧・詳細の**実データ**での目視確認が未実施。
  特に **HTML メールの sandbox iframe 描画**（長いメールは 65vh 内スクロール）は実データでの最終確認を推奨。
- **現状の担保**: UI 構造・削除確認・iframe sandbox・`yyyy` 日付は spec（22 テスト）+ バンドルマーカーで担保済み。
  0008 のモック スクリーンショットはレイアウト / レスポンシブの担保であり、実データ描画の代替ではない。
- **前提**: I-1（apply）と I-3（environment 反映）が完了し、実 Cognito ユーザー＋実メールがある状態で実施。

### F-3. email-list ツールバー `{{ appName }}` の DOM 検証（低）

- **出典**: 0008（Phase 6 の残課題）
- **内容**: email-list ツールバーの `{{ appName }}` は認証が必要ため DOM 検証未実施（authGuard でサインインへリダイレクト）。
  認証画面と同一の補間パターンであり、ビルド・テスト・提供コード確認で担保済み。F-2 とセットで確認可能。

---

## 3. 開発環境 / ツーリング

### E-1. chromium の恒久化 → Dockerfile への追記（中）

- **出典**: 0008（Phase 2〜5 の残課題・複数回言及）
- **内容**: ユニットテスト（karma + ChromeHeadless）用の chromium は**コンテナ内にのみ** `apt-get install` 済み。
  `docker compose build` し直すと消えるため、恒久化するには `docker/angular/Dockerfile` への追記を検討する。
- **影響**: 再ビルドのたびにテスト実行前に chromium 再インストールが必要になる（手戻り）。

### E-2. コンテナ内 `ng update` residual プロセスの kill（低）

- **出典**: 0008（Phase 1 の残課題）
- **内容**: コンテナ `front` 内に `ng update @angular/cli@^20` の residual プロセス（sleep 状態、pts/0 にアタッチ）が
  残存確認済み。package.json 等には影響なしだが、不要なら kill する。

### E-3. ルート `tsconfig.json` の整備（低）

- **出典**: 0008（Phase 1 の残課題・V-1）
- **内容**: 素の `npx tsc --noEmit` は spec ファイルの jasmine 型エラー（`describe` / `it` / `expect` 解決不可）で
  既存時点から失敗。ルート `tsconfig.json` に `types` / `include` 未設定が原因。
  現状は `npx tsc --noEmit -p tsconfig.app.json`（エラー 0）+ karma（tsconfig.spec.json）で型を担保済み。
  素の `tsc --noEmit` を通すにはルート tsconfig の整備が必要（各 Phase スコープ外のため未対応）。

### E-4. バンドルサイズ budget の継続的留意（中）

- **出典**: 0008（Phase 3〜6 の残課題）
- **内容**: production ビルドの initial は **~968kB = error budget（1mb）の ~94.6%、余裕は約 32kB のみ**。
  （500kb warning は ADR 通り許容。）今後のモジュール追加時は budget 再確認が必須。
- **候補**: 余裕がなければ email-list の `MatSelectModule` 等の見直し、detail ルートの lazy load（`loadComponent`）を検討
  （0008 Phase 4 / 5 ログの提案）。MatDialog は budget 超過を嫌って Phase 4 で撤去済み（インライン確認バー採用）。
---

## 4. ドキュメント / README

### D-1. Vite watcher の知見を記載（中）

- **出典**: 0008（Phase 5 の残課題・🔴 環境知見）
- **内容**: Angular v22 の dev サーバーは Vite ベースで、その watcher（inotify）は
  **macOS Docker Desktop 上でホスト側ファイル変更を検知しない** → ホストで編集しても TS モジュールが
  stale のまま提供される（index.html のみリクエストごとに読み込み反映）。**編集後は `ng serve` の再起動が必須**。
  なお `pkill -f "ng serve"` は自分自身の sh -c にマッチしてセルフキルするため、パターンは `ng [s]erve` のように使う。
- **対応**: 0008 は「front の README または ADR-0006 への記載を推奨」としているが未実施。恒久化（ドキュメント化）する。

### D-2. `adr/README.md` の状態テーブル乖離 / 0005 リンク切れ（中）

- **出典**: 0009 作成時の調査で発見
- **内容**: `adr/README.md` が各 ADR の実態と乖離している。
  - **0005 のリンク切れ**: README は `[0005](./0005-apply-readiness-review.md)`（「Terraform レシピ精査と apply 前確認」・
    「未実施」）を参照するが、実ファイルは `0005-import-strategy.md`（「既存リソースの import と plan 差分の最小化」・
    「import 実施完了・差分最小化完了」）。ファイル名・タイトル・状態のすべてが不一致。
  - **論点 A〜F の行方不明**: README は「ADR 0005 の論点 A〜F の精査（API Gateway / IAM / CloudFront / Cognito / SES）」
    を参照するが、現在の `0005-import-strategy.md` に対応記述が存在しない。
  - **状態テーブルの陳腐化**: 0006「調査完了・未対応」→ 実態は**完了**（実装・動作確認済み）、
    0007「未着手」→ 実態は**完了**（Phase 0〜4）、0008「未着手」→ 実態は**完了**（Phase 1〜6）。
    また「import 実行 → 20 リソース」とあるが 0005 は **61 リソース**と記載。
- **対応**: README の状態テーブル・リンクを各 ADR 本体の実態に合わせて更新する（または本書 0009 を正とする旨を明記）。

---

## 5. 留意点 / 保守メモ（ブロッカーではない）

以下は未解決の「作業」ではなく、対応時に忘れないための保守メモ・設計上の留意点。

| 出典 | 留意点 |
|---|---|
| 0002 | S3 バケットポリシーの `AWS:SourceArn` は受信ルール ARN に依存するため、ルール名変更時は `infra/s3.tf` の `local.ses_receipt_rule_arn` も追従する。 |
| 0002 / 0004 | Cognito の `email_configuration` は 0002 時点 COGNITO_DEFAULT だったが、0004 で **DEVELOPER（SES 経由）** に変更済み。本番でメール送信量が多い場合は SES 設定への追加検討（現状は既に SES 経由）。 |
| 0005 | `ignore_changes` を使用しているリソース（IAM role の assume_role_policy / APIGW integration の credentials・request_templates / deployment の triggers / lambda permission の statement_id・source_arn 等）は、**Terraform 外で変更されても差分が検出されない**。 |
| 0008 Phase 6 | `environment.development.ts` / `environment.ts` / `environment.production*.ts` は gitignore 対象（既存設計）→ Phase 6 の変更はコミされず、git に残るのは `environment.sample.ts` のみ。新しい環境を作る際は sample（またはバリアント）をコピーする運用が従来通り有効。 |
| 0008 Phase 5 | `index.html` の `<meta name="theme-color" content="#005cbb">` は styles.scss の primary と同値。ブランドカラー変更時は**手動同期が必要**。 |
| 0003 | 「変更ファイル群のコミット」は完了済み（作業ツリーは clean・`development` ブランチにマージ済み。git log で terraform / angular-v22 / ui-redesign のマージを確認）。 |

---

## 対応記録（2026-12-27）

E-1 / E-3 / E-4 / D-1 / D-2 に対応済み。検証結果は以下の通り（front はコンテナ `front` 内で検証）。

| 項目 | 対応内容 | 検証結果 |
|---|---|---|
| E-1 | `docker/angular/Dockerfile` に `apt-get install -y chromium` + `ENV CHROME_BIN=/usr/bin/chromium` を追加 | イメージビルド成功（chromium 156.0.8078.159）。`docker compose run --rm front` で `CHROME_BIN=/usr/bin/chromium` を認識、karma テスト実行可能に |
| E-3 | ルート `tsconfig.json` の compilerOptions に `"types": ["jasmine"]` を追加（app/spec は各自 `types` を上書きするためビルド影響なし） | 素の `npx tsc --noEmit` → **EXIT_CODE=0**（jasmine 型エラー解消） |
| E-4 | `app.routes.ts` の `emails/:id` を `loadComponent` 遅延ロード化（postal-mime は detail のみ使用） | production ビルド初期バンドル **968.15kB → 894.08kB（▲74.07kB）**、余裕 ~32kB → ~106kB。遅延チャンク `email-detail-component` 76.97kB。error budget（1mb）内 |
| D-1 | `front/README.md`「開発環境の起動」に Vite watcher の注意（編集後 `ng serve` 再起動必須・`ng [s]erve` パターン）を追記 | — |
| D-2 | `adr/README.md` の状態テーブル（0005 リンク／タイトル／状態・0006〜0008 を完了化・0009 行追加）と「セッション引き継ぎ方」「作業手順」を実態に合わせて修正 | — |

**付随修正（E-1 の検証中に表面化）**: chromium 導入でテストが実行可能になり、`app.component.spec.ts` の
「service name as title」テストが失敗（`environment.mailAppName` が 'example-mail.net' に更新済みな一方、
spec のリテラルが 'example-mail.net' のまま）。`environment.ts` は gitignore 対象でデプロイ先ドメインにより
値が変わるため、リテラル固定を廃し `expect(app.title).toEqual(environment.mailAppName)`
（title が environment を反映する契約を検証）に修正。**テスト 22/22 SUCCESS**。

---

## 参照

- 各 ADR 本体: [0001](./0001-terraform-in-docker.md) 〜 [0008](./0008-ui-redesign.md)
- 推奨作業順（ブロッカー優先）: **I-1（apply）→ I-2 / I-3（apply 後セットアップ）→ F-2（実データ確認）**。
  並行して E-1（chromium 恒久化）・D-1 / D-2（ドキュメント整備）が低コストで片付く。