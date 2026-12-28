# ADR: Terraform state の S3 バックエンド化と AWS_PROFILE によるアカウント切り替え

- 日付: 2026-12-28
- 状態: **採用（Phase 4 完了・2026-12-28）**。
  - 残課題（本書スコープ外・0009 に引き継ぎ済み）:
    - V-5 / V-11 の第 2 プロファイル（`sugimuracraft-prod-ses-sender`）リハーサル → 認証情報未設定のため保留
  - 進捗: **Phase 1 完了（2026-12-28）** / **Phase 2 完了（2026-12-28）** /
    **Phase 3 完了（2026-12-28）**: AWS_PROFILE 運用の正式化（T-13〜T-16）。
    docker-compose.yml の AWS 環境変数をリスト形式パススルーへ改善（未設定時の空文字渡し・警告を解消）、
    3 点セット切替手順と環境・プロファイル対応表を T-14 に記載、tfvars.example に backend 注意を追記。
    切り替え前に Phase 1 手順の実施が必要（T-14 の注参照）。
    Phase 2 では `<aws-account-id>_AdministratorAccess` の state を
    `s3://mailapp-terraform-state-<aws-account-id>/terraform.tfstate` へ移行済み（V-1 / V-3 / V-4 検証済み）。
    ※ V-2 の plan は**既存ドリフト**（AWS 側から消えた `aws_api_gateway_integration.this` 3 リソース）により
    `exit=2`。backend 移行とは無関係（state は移行前後でバイト一致。詳細は T-11 / V-2 の実測結果参照）。
    **Phase 4 完了（2026-12-28）**: 仕上げ（T-17〜T-19）実施済み。状態を「採用」へ更新。

## 背景 / 目的

現状 Terraform state はローカル（`infra/terraform.tfstate`、serial 134 / 77 リソース / Terraform 1.17.3）に保存されている。
これを **S3 バックエンド**へ移行し、state の共有・永続化・ロックを AWS 側で担保する。

あわせて、AWS アカウントの切り替えは **環境変数 `AWS_PROFILE`** で行う運用を正式化する。
ただし固有名称などの値（`project_name` / バケット名 / ドメイン / ACM ARN など）は
**`infra/terraform.tfvars.example` をベースにしたローカル管理の `infra/terraform.tfvars`**（gitignore 済み）で引き続き管理する。

### 現状の前提（2026-12-28 調査時点）

| 項目 | 現状 |
|---|---|
| backend | `infra/versions.tf` に `backend` ブロックなし（ローカル state）。2026-12-28 に `backend.tf.example` を追加・gitignore 対応済み（T-8） |
| state ファイル | `infra/terraform.tfstate`（184KB）+ `terraform.tfstate.backup`。`infra/.gitignore` で `*.tfstate*` 除外済み |
| Terraform | Docker コンテナ内 `hashicorp/terraform:1.17`（→ S3 ネイティブロック `use_lockfile` が利用可能） |
| AWS 認証 | `docker-compose.yml` の terraform サービスが `AWS_PROFILE` / `AWS_REGION` をホストから引き継ぎ、`~/.aws` を ro マウント |
| tfvars | `infra/terraform.tfvars`（ローカル・gitignore 済み）。`*.tfvars.example` のみコミット |
| プロファイル | `~/.aws/config` に `[default]` / `sugimuracraft-prod-ses-sender` 等。詳細は T-3 の対応表（2026-12-28 更新） |
| リージョン | `var.aws_region` の既定は `us-west-2`（tfvars では未指定 = 既定値を使用） |

## 決定事項

1. **state バックエンドは S3 + ネイティブロック**（`use_lockfile = true`）。
   Terraform 1.17 は DynamoDB ロックテーブル不要の S3 ネイティブロックに対応しているため、
   **DynamoDB のロックテーブルは新設しない**（リソース・運用コストを増やさない）。
2. **state 用の S3 バケットは本 Terraform 管理外（bootstrap）で作成する**。
   backend ブロックは `terraform apply` より前に評価されるため、state バケットを同一 state で管理すると
   循環参照になる。AWS CLI（terraform コンテナ同梱の awscli v1）で手動作成する。
3. **backend の値は変数を使わずハードコードする**（`var.project_name` 等は参照不可）。
   backend 設定は `infra/backend.tf`（サンプルファイルからコピー・gitignore）で管理する（決定事項 7）。
   バケット名は `mailapp-terraform-state-<account-id>`（決定事項 6）。
4. **AWS アカウント切り替えは `AWS_PROFILE` の環境変数のみ**で行う。
   provider / backend ともにデフォルトの認証情報チェーン（環境変数 → `~/.aws/config`）に任せる。
   `provider "aws"` に `profile` / `assume_role` は書かない。
5. **tfvars の運用は変えない**。`terraform.tfvars.example` をコピーした `infra/terraform.tfvars` を
   ローカル管理し続ける（コミットしない）。backend 設定とは関心事を分離する。
6. **state バケットは AWS アカウント（AWS_PROFILE）ごとに作成し、名前は
   `mailapp-terraform-state-<account-id>` とする**。
   代表アカウントに state を集約せず、各アカウントが自アカウントのバケットで自前の state を管理する。
   `<account-id>` は bootstrap 実行アカウントの 12 桁アカウント ID（`aws sts get-caller-identity` で取得）。
   S3 バケット名は全 AWS アカウント横断でグローバル一意だが、account-id サフィックスにより
   アカウント間の `BucketAlreadyExists` 競合を回避できる。(V-6 参照)
7. **`backend.tf` はサンプルファイル `infra/backend.tf.example` からのコピーで管理する**
   （`terraform.tfvars` と同じ運用パターン・命名も倣う）。
   - サンプル `infra/backend.tf.example` は git にコミットする。
     `backend.tf` は `infra/.gitignore` に追加済みでローカル管理（コミットしない）。
   - 環境ごとに `cp infra/backend.tf.example infra/backend.tf` して bucket / key / region を調整する。
   - `versions.tf` は `required_version` / `required_providers` / `provider "aws"` のみを保持し、
     `backend "s3"` ブロックは `backend.tf` 側に置く。

   > ⚠️ **検証済みの制約（2026-12-28 / Terraform 1.17.3 実測）**: Terraform はモジュールディレクトリの
   > **全 `*.tf` を読み込む**ため、サンプルファイル名が `.tf` で終わる（例: `backend.sample.tf`）と、
   > `backend.tf` を作成した瞬間に
   > `Error: Duplicate 'backend' configuration block` となり `init` が失敗する。
   > → サンプルは **`backend.tf.example`**（`.tf` で終わらない）とする。
   > 実測済み: `backend.tf.example` と `backend.tf` の共存時に duplicate エラーは発生せず、
   > `init` は backend 接続段階まで進行する（V-11）。
8. **環境切り替えは `AWS_PROFILE` + `backend.tf` + `terraform.tfvars` の 3 点セットで行う**。

   | ファイル / 環境変数 | 役割 | 切り替え単位 |
   |---|---|---|
   | `AWS_PROFILE`（環境変数） | AWS アカウント（backend / provider 両方の認証情報） | アカウントごと |
   | `infra/backend.tf` | state の保存先（bucket / key / region） | アカウント / 環境ごと |
   | `infra/terraform.tfvars` | リソース固有の値（project_name / ドメイン / ACM ARN 等） | 環境ごと |

   整合不変条件（3 点を同時に切り替えたときのみ成立する）:
   - `backend.tf` の bucket 名の `<account-id>` == `AWS_PROFILE` のアカウント ID
   - `backend.tf` の `region` == `terraform.tfvars` の `aws_region`（または既定 `us-west-2`）
   - `terraform.tfvars` の ACM ARN 等に埋め込まれたアカウント ID == `AWS_PROFILE` のアカウント ID

   3 点のいずれか片方だけでは `init` / `plan` が失敗する、または誤アカウントを操作する
   （→ リスク表 / V-11 のネガティブテスト）。

## 移行後の想定 backend 設定（`infra/backend.tf`）

```hcl
# infra/backend.tf.example（サンプル・コミット対象）を infra/backend.tf へコピーして使う。
# ※ backend.tf は gitignore 済み（環境ごとにローカル管理）。
terraform {
  backend "s3" {
    bucket = "mailapp-terraform-state-<account-id>"  # 運用中 AWS_PROFILE のアカウント ID
    key    = "terraform.tfstate"
    region = "us-west-2"                             # var.aws_region と必ず一致させる

    use_lockfile = true   # S3 ネイティブロック（Terraform >= 1.6）。DynamoDB ロックテーブルは不要
    encrypt      = true   # SSE（KMS を使う場合は kms_key_id も指定）
  }
}
```

> 注: `versions.tf` に backend ブロックは追加しない（`required_version` / `required_providers` /
> `provider "aws"` のみを保持）。既存の「S3 切替時」コメントは ADR 0010 参照の記述に更新済み（T-8 実施済み）。
> `region` は backend 側でも指定が必要（backend は変数・tfvars を読めない）。
> バケットはアカウントごとに bootstrap（T-5）で作成済みであることが前提
> （`terraform init` より前に存在する必要がある）。

## TODO リスト

### Phase 0: 事前準備（判断・調査）

- [x] **T-1. state バケット名を決める** → **決定: `mailapp-terraform-state-<account-id>`（決定事項 6）**。
      account-id サフィックスによりグローバル一意が保証され、アカウント間の `BucketAlreadyExists` 競合は起きない。
      残作業: 各プロファイルのアカウント ID を取得し（`aws sts get-caller-identity`）、backend.tf に反映する。
- [x] **T-2. state バケットを置くアカウントとリージョンを決める** → **決定: AWS アカウント（AWS_PROFILE）ごとに作成**。
      リージョンは `var.aws_region`（既定 `us-west-2`）に一致させる。代表アカウントへの集約はしない。
- [x] **T-3. AWS_PROFILE とアカウントの対応表・bootstrap 手順を明文化する（2026-12-28 実施済み）**。
      state バケットはアカウントごとに作成するため、bootstrap（T-5 / T-6）は
      **運用する各プロファイル（アカウント）ごとに実行**する必要がある。

      #### AWS_PROFILE ↔ アカウント対応表（2026-12-28 / `aws sts get-caller-identity` 実測）

      | AWS_PROFILE | アカウント ID | 身元（Arn / UserId） | リージョン | state バケット | 備考 |
      |---|---|---|---|---|---|
      | `<aws-account-id>_AdministratorAccess` | `<aws-account-id>` | `assumed-role/AWSReservedSSO_AdministratorAccess_a6ec066d5b1eb5a1/kohei` | `us-west-2`（docker-compose の `AWS_REGION` 既定） | `mailapp-terraform-state-<aws-account-id>` | **今回の移行対象（新規環境）**。バケットは**作成済み**（2026-12-28 に T-5〜T-7 実施・保護設定/タグ適用済み） |
      | `sugimuracraft-prod-ses-sender` | （未取得） | `Unable to locate credentials`（2026-12-28 実測） | `us-west-2`（`~/.aws/config`） | — | 認証情報未設定（SSO ログイン等の前提）。今回の移行対象外 |
      | `default` / `dks` / `localstack` / `fastapi-sandbox` 等 | — | 本プロジェクトの運用対象外（他プロジェクト / localstack 用） | — | — | 本プロジェクトの操作には使用しない（リスク表「AWS_PROFILE 未設定」参照） |

      > ⚠️ **`<aws-account-id>_AdministratorAccess` は `~/.aws/credentials` のみで定義**されている
      > （AWS SSO 発行の一時的な認証情報・session token 付き）。`~/.aws/config` に region 設定がないため、
      > リージョンは docker-compose の `AWS_REGION`（既定 `us-west-2`）または CLI の `--region` で明示する。
      > また一時的認証情報のため**失効する**ので、bootstrap 実行前に `sts get-caller-identity` で有効性を確認すること。

      #### bootstrap 手順（プロファイルごとに実行）

      1. `export AWS_PROFILE=<プロファイル>` → `aws sts get-caller-identity` でアカウント ID・認証有効性を確認
      2. `us-west-2` に `mailapp-terraform-state-<account-id>` を作成（T-5）
      3. 保護設定（バージョニング / 公開ブロック / 暗号化）とタグを適用（T-6 / T-7）
      4. `cp infra/backend.tf.example infra/backend.tf` → `<account-id>` を手順 1 のアカウント ID に置換
      5. `terraform init`（state 移行は T-10）

- [x] **T-4. バージョン管理との関係を再確認する（2026-12-28 決定）**。
      `.terraform.lock.hcl` は **git 管理せず、`terraform.tfvars` と同じローカル管理を継続**する。
      - 現状確認済み: `infra/.gitignore` 3 行目が `.terraform.lock.hcl` を ignore 済み
        （`git check-ignore -v` で実測）。ファイル自体はローカルに存在（2026-12-26 生成）。**変更不要**。
      - backend 化後も provider バージョンは `versions.tf` の `required_providers` 制約
        （`aws ~> 6.0` / `archive ~> 2.4`）で担保される。lock ファイルはローカル再現用として残す。
      - 0009 I-6 の「コミットしない」方針と整合（T-18 で 0009 へ反映）。

### Phase 1: state バケットの bootstrap（Terraform 管理外）

- [x] **T-5. バケットを作成する（運用する各 AWS アカウント / プロファイルごとに実行）**（2026-12-28 実施済み）。
      **`<aws-account-id>_AdministratorAccess` → `mailapp-terraform-state-<aws-account-id>` を `us-west-2` に作成済み**
      （terraform コンテナ同梱の AWS CLI v1 で実行。作成前に `head-bucket` → 404 を確認、
      `create-bucket` + `LocationConstraint=us-west-2` で作成成功）。他プロファイルは未実施。
      terraform コンテナ内の AWS CLI v1 を使用する。
      ※ terraform サービスの entrypoint は `terraform` のため、aws CLI を実行する場合は
        `--entrypoint aws`（または `--entrypoint sh`）でオーバーライドする。
      ```sh
      export AWS_PROFILE=<対象アカウントのプロファイル>
      ACCOUNT_ID=$(docker compose run --rm --entrypoint aws terraform \
        sts get-caller-identity --query Account --output text)
      docker compose run --rm --entrypoint aws terraform \
        s3api create-bucket \
          --bucket "mailapp-terraform-state-${ACCOUNT_ID}" \
          --region us-west-2 \
          --create-bucket-configuration LocationConstraint=us-west-2
      ```
      ※ `us-east-1` 以外では `LocationConstraint` が必須。
- [x] **T-6. バケットの保護設定を適用する**（apply 前に手動で済ませる）（2026-12-28 実施済み・`get-*` で実効確認済み）。
      - [x] バージョニング有効化（`put-bucket-versioning --versioning-configuration Status=Enabled`）
        → state の誤上書きからの復旧手段として必須
      - [x] 公開ブロック全項目 true（`put-public-access-block`）
      - [x] デフォルト暗号化 SSE-S3（AES256 + `BucketKeyEnabled=true`。KMS は不使用）
      - [x] TLS のみのバケットポリシー（`DenyInsecureTransport`: `aws:SecureTransport = false` を deny）
      - [x] Lifecycle: **決定 → 旧バージョン 90 日で削除**（`NoncurrentVersionExpiration=90`）+
        未完了マルチパートアップロードは 7 日で破棄（`AbortIncompleteMultipartUpload=7`）。
        ルール ID: `state-old-versions-cleanup`
- [x] **T-7. バケット自体のタグを付ける**（2026-12-28 実施済み）。
      `Project=SaintSouthMailService`（`terraform.tfvars` の `project_name` と一致）/
      `ManagedBy=manual-bootstrap` を `put-bucket-tagging` で付与・`get-bucket-tagging` で確認済み。

### Phase 2: backend 定義の追加と state 移行

- [x] **T-8. backend サンプルファイルの作成と gitignore 対応（2026-12-28 実施済み）**。
      - `infra/backend.tf.example` を作成（コミット対象）。**ファイル名は `.tf` で終わらない**
        （検証済み: `.tf` 末尾だと `backend.tf` 作成時に
        `Duplicate 'backend' configuration block` となり `init` が失敗する → 決定事項 7 の ⚠️）。
      - `infra/.gitignore` に `backend.tf` を追加済み（`git check-ignore` で確認済み）。
      - `versions.tf` の古い「S3 切替時」コメントを ADR 0010 参照の記述に更新済み。
      - 残作業: 実移行時の `cp infra/backend.tf.example infra/backend.tf` + 値の調整（T-10）。
- [x] **T-9. 移行前の退避バックアップを取得する**（2026-12-28 実施済み）。
      ```sh
      cp infra/terraform.tfstate /tmp/terraform.tfstate.pre-s3-$(date +%Y%m%d)
      ```
      実測: `/tmp/terraform.tfstate.pre-s3-20261228`（serial 134 / lineage `38175b52-...` / 77 リソース）。
      `/tmp` は再起動で消えるため、恒久保管として `infra/terraform.tfstate.pre-s3-20261228` にもコピー済み
      （`*.tfstate.*` で gitignore 済み・`git check-ignore` で確認）。
      あわせて移行前 `terraform state list` のベースラインを 87 アドレス分取得し、V-1 の照合に使用した。
- [x] **T-10. `terraform init` で state を移行する**（2026-12-28 実施済み）。
      ```sh
      export AWS_PROFILE=<aws-account-id>_AdministratorAccess
      # 前提: infra/backend.tf の bucket = mailapp-terraform-state-<aws-account-id> に設定済み
      docker compose run --rm terraform init -migrate-state -force-copy
      ```
      実測: `Successfully configured the backend "s3"!` で移行成功。
      `-force-copy` は「既存 state をコピーするかの確認プロンプトの自動承認」であり、
      それ以外の機能は変えない（Terraform ドキュメント）。コンテナ内から S3 へ到達し認証も通った（V-9 にも関連）。
      ※ `-reconfigure` は **state をコピーしない**ので使わない（ローカル state が孤児化する）。
- [x] **T-11. 移行後の整合性を検証する**（2026-12-28 実施済み。詳細は各検証項目の「実測結果」参照）。
      - V-1 ✓: `state list` 移行前 87 = 移行後 87（diff ゼロ）。S3 state の 77 リソース・outputs は
        移行前ローカル state と**バイト単位で完全一致**（python で全件照合）。
      - V-2 △: `plan -detailed-exitcode` → **exit=2（3 to add, 0 to change, 0 to destroy）**。差分は
        `aws_api_gateway_integration.this["delete"/"list"/"retrieve"]` のみで、**AWS 側に該当 integration が
        存在しない既存ドリフト**（`apigateway get-integration` → `NotFoundException` で実測）。
        state は移行前後でバイト一致するため backend 移行とは無関係。ドリフト解消は Phase 2 スコープ外。
      - V-3 ✓（※1）: S3 に state オブジェクト存在・AES256 暗号化・バージョニング有効を確認。
        ※1 移行後 state は `serial=1`・lineage 再発行（Terraform が移行時に再ラップする仕様上の挙動。
        コンテンツは完全一致）。詳細は V-3 の実測結果参照。
      - V-4 ✓: 同時実行で `Error acquiring the state lock`（S3 PutObject 412）。`.tflock` の作成→解放を確認。
        DynamoDB ロックテーブルは未作成（アプリ用の `mailbox` のみ）。ロック残留なし。
      - V-5 延期: 第 2 プロファイル（`sugimuracraft-prod-ses-sender`）は認証情報未設定のため Phase 3 で実施。
- [x] **T-12. 旧ローカル state の扱いを決める**（2026-12-28 決定）。
      まず実測の挙動（本書元の想定と一部異なる）:
      - `infra/terraform.tfstate` は**削除されず 0 バイトになる**（S3 backend が有効なため空ファイルは参照されない）。
      - 移行前の state は `infra/terraform.tfstate.backup` へ**自動リネームで退避**される
        （serial 134 / lineage `38175b52-...`。古い `.backup` は上書きされる）。

      決定:
      - **保管先**: `infra/terraform.tfstate.backup`（自動退避分）と
        `infra/terraform.tfstate.pre-s3-20261228`（T-9 の手動退避）を host 側に保持する。
        いずれも gitignore 済み（`*.tfstate*`）。**保管期間: 当面無期限**（各 184KB。
        S3 側でもバージョニングにより旧バージョンが保持されるため、復旧手段は二重化されている）。
      - **0 バイトの `infra/terraform.tfstate` はそのまま放置**（S3 backend 使用のため無害）。
      - **復旧手順**（S3 の state が破損・紛失した場合）:
        1. 直接の上書き:
           `aws s3 cp infra/terraform.tfstate.pre-s3-20261228 s3://mailapp-terraform-state-<aws-account-id>/terraform.tfstate`
           （バージョニング有効のため S3 側の旧バージョンからも復元可能）
        2. または `terraform state push -force infra/terraform.tfstate.pre-s3-20261228`
           ※ 移行時に lineage が再発行されているため（V-3 実測結果参照）、lineage 不一致で
           **`-force` が必須**。push 前に V-1 の手順で内容照合ること。
      - **ロック残留時**: `terraform force-unlock <LOCK_ID>`
        （LOCK_ID は `Error acquiring the state lock` のエラーメッセージに記載される Lock ID）。

### Phase 3: AWS_PROFILE 運用の正式化

- [x] **T-13. `docker-compose.yml` の AWS 環境変数引き継ぎを確認・改善する（2026-12-28 実施済み）**。
      - 現状確認（実測）: `AWS_PROFILE=${AWS_PROFILE}` 形式は未設定時に
        `The "AWS_PROFILE" variable is not set. Defaulting to a blank string.` 警告が出、
        コンテナ内に **空文字**（`AWS_PROFILE: ""`）が渡っていた（`docker compose config` で確認）。
      - 判断: `${AWS_PROFILE:?...}`（未設定時に全 compose コマンドがエラーで停止するため front のみの
        操作までブロックされる）と `.env`（プロファイル切替のたびにファイル編集が必要・値がリポジトリ側
        に残りやすい）は不採用。**リスト形式パススルー**（`- AWS_PROFILE` 等、値を指定しない形式）を採用。
      - 実測済み挙動（Docker Compose v2 / `docker compose config`）:
        - ホストで未設定 → コンテナに渡されない（`AWS_PROFILE: null`）。**警告も出ない**。
        - ホストで設定 → 値がそのまま引き継がれる。
        - `AWS_REGION=${AWS_REGION:-us-west-2}` は既定値付きのため従来どおり。
      - 残リスク: `AWS_PROFILE` 未設定時はコンテナ内でも `~/.aws` の default プロファイルに
        フォールバックする（リスク表「AWS_PROFILE 未設定」）。→ T-14 の手順で
        `export AWS_PROFILE` を必須化し、docker-compose.yml にも注意コメントを記載済み。
- [x] **T-14. プロファイル切替手順（3 点セット: AWS_PROFILE + backend.tf + terraform.tfvars）をドキュメント化する（2026-12-28 実施済み。本書が正）**。

      #### 環境・プロファイル対応表

      misc/env-list.md 参照 (git 管理外)

      #### 切替手順（環境をまたぐとき）

      ```sh
      # 1. プロファイル設定 + アカウント ID の確認（整合不変条件の前提）
      export AWS_PROFILE=<プロファイル>          # 例: 123456789012_AdministratorAccess
      docker compose run --rm --entrypoint aws terraform \
        sts get-caller-identity   # Account が対応表のアカウント ID と一致することを確認

      # 2. backend.tf を環境用に切り替え（bucket / key / region を調整）
      cp infra/backend.tf.example infra/backend.tf   # または infra/backend.tf.<環境> を利用
      #    bucket = mailapp-terraform-state-<手順 1 のアカウント ID> / region = var.aws_region と一致

      # 3. terraform.tfvars を環境用に切り替え
      cp infra/terraform.tfvars.<環境> infra/terraform.tfvars   # 値を確認・調整

      # 4. backend 再接続（state はコピーしない。初回移行なら -migrate-state。ADR T-10 参照）
      docker compose run --rm terraform init -reconfigure

      # 5. 差分確認（期待どおりか。V-2 参照。exit=0 が基本、既存ドリフトは V-2 実測結果参照）
      docker compose run --rm terraform plan -detailed-exitcode; echo "exit=$?"
      ```

      #### 注意

      - `-reconfigure` は **state をコピーしない**（ローカル state が孤児化する）。
        環境切替時は各環境の S3 バケットが正所以外に state を持たないため `-reconfigure` でよい。
        新規移行（ローカル → S3）では `-migrate-state -force-copy` を使う（T-10）。
      - 3 点のいずれか片方だけでは `init` / `plan` が失敗するか誤アカウントを操作する（V-11 ネガティブテスト）。
      - ロック残留時: `terraform force-unlock <LOCK_ID>`（T-12 参照）。
- [x] **T-15. tfvars の運用ルールを明文化する（2026-12-28 実施済み）**。
      ルール: `cp infra/terraform.tfvars.example infra/terraform.tfvars`（または環境別
      `terraform.tfvars.<環境>`）→ 値を調整 → plan/apply。
      backend 設定（bucket / key / region）は tfvars では制御できないため、
      **tfvars に state 関連の値を書かない**旨を `infra/terraform.tfvars.example` の先頭コメントに追記済み。
- [x] **T-16. `infra/terraform.tfvars.example` に backend 化の注意を追記する（2026-12-28 実施済み）**。
      「backend 設定（bucket / key / region）は backend.tf 側に書き、tfvars には書けない。
      環境切替は AWS_PROFILE + backend.tf + terraform.tfvars の 3 点セットで行う」
      ＋整合不変条件（決定事項 8）を example の先頭コメントに記載済み。

### Phase 4: 仕上げ

- [x] **T-17. `adr/README.md` の一覧に 0010 を追加し、完了後に状態を「採用」へ更新する（2026-12-28 実施済み）**。
      `adr/README.md` の一覧 0010 行を **採用（Phase 4 完了）** へ更新、「作業状況」に S3 バックエンド移行の項を追加。
      本書の状態も「採用」へ更新済み。
- [x] **T-18. `adr/0009-open-issues.md` へ影響を反映する（I-6 の lock.hcl 判断と連動）（2026-12-28 実施済み）**。
      - I-6: T-4 の決定（`.terraform.lock.hcl` は**コミットしない**。`terraform.tfvars` と同じローカル管理を継続し、
        provider バージョンは `versions.tf` の `required_providers` 制約で担保）を反映済み。
      - I-8 を新設: V-2 の既存ドリフト（AWS 側から消えた API Gateway integration 3 件・plan exit=2）を
        Phase 2 の要判断事項として引き継ぎ。
- [x] **T-19. `ARCHITECTURE.md` / `README.md` に state の保存先（S3）と復旧手順を追記する（2026-12-28 実施済み）**。
      `ARCHITECTURE.md` に「Terraform state の管理（S3 バックエンド）」節を追加
      （保存先 / 3 点セット切り替え / 復旧手順・force-unlock）。`README.md` にも概要と参照先を追記。

## 検証すべき点

### V-1. state 移行の完全性（最重要）

移行前後でリソース数・アドレスが一致すること。

```sh
# 移行前（backend 追加前の作業ツリーで）
terraform state list > /tmp/before.txt
wc -l /tmp/before.txt

# 移行後
terraform state list > /tmp/after.txt
diff /tmp/before.txt /tmp/after.txt   # 差分ゼロであること
```

`terraform state list` はデータソースを列挙しないため、件数は
移行前 `infra/terraform.tfstate` の `resources` 件数（**77**）と照合して解釈する。

```sh
python3 -c "import json;d=json.load(open('infra/terraform.tfstate'));print(d['serial'],len(d['resources']))"
# → 134 77（移行前の退避バックアップ T-9 でも同じ値を確認できる）
```

> **実測結果（2026-12-28）**: 移行前 `state list` = **87 アドレス**、移行後 = **87 アドレス**で **diff ゼロ**。
> さらに S3 state の `resources`（77 エントリ）と `outputs` を移行前ローカル state
> （`infra/terraform.tfstate.pre-s3-20261228`）と全件照合し、**バイト単位で完全一致**を確認した。
> ※ `state list` が 87 行になるのは、`resources` の 77 エントリのうち `for_each` / `count` 付きの
> リソースが複数インスタンスを持つため（例: `aws_api_gateway_integration.this["delete"/"list"/"retrieve"]` は
> 1 エントリだが 3 アドレス）。なお移行後 `infra/terraform.tfstate` は 0 バイトのため、
> 上のスニペットは T-9 のバックアップファイルを指して実行すること。

### V-2. plan が無変化であること（state の一致）

```sh
terraform plan -detailed-exitcode; echo "exit=$?"
```

- `exit=0`: 差分なし（**期待値**。backend 切替だけでリソース定義は変えない）
- `exit=1`: エラー
- `exit=2`: 差分あり → backend 設定ミス（別 state を読んでいる等）を疑う

**backend 定義変更と state 移行はセットで行い、plan は必ず「差分ゼロ」を確認してから次へ進む。**

> **実測結果（2026-12-28）**: `exit=2`（**3 to add, 0 to change, 0 to destroy**）となり期待値未達。
> ただし差分は `aws_api_gateway_integration.this["delete"/"list"/"retrieve"]` の 3 つのみで、
> **AWS 側に該当 integration が存在しない既存ドリフト**であることが判明した:
> - state 上は id `agi-8qnsmf7a8l-{1ft2vd-DELETE,1ft2vd-GET,cq9nge-GET}` で登録済み・tainted なし
> - `aws apigateway get-integration --rest-api-id 8qnsmf7a8l --resource-id 1ft2vd --http-method DELETE` →
>   **`NotFoundException: Invalid Integration identifier specified`**（AWS 側に存在しない実測）
> - state は移行前後でバイト一致（V-1）ため、**この差分は backend 移行では発生していない**
>   （ローカル backend 時点でも同様の plan になる。Terraform は refresh で「AWS 側に消えている」と
>   判定し、再作成として plan している）
> - 解消には `terraform apply` が必要だが、3 integration が外部で削除されたのが意図的か否かの
>   確認が必要であり、Phase 2（backend 移行）のスコープ外として保留。要判断事項として引き継ぐ。

### V-3. S3 側に state が上がっていること

```sh
aws s3api head-object --bucket "mailapp-terraform-state-<account-id>" --key terraform.tfstate
aws s3api list-object-versions --bucket "mailapp-terraform-state-<account-id>"
```

- `serial` が移行前（134）以降になること
- バージョニング有効なら旧バージョンが残っていること（= 復旧可能）

> **実測結果（2026-12-28）**: state オブジェクトの存在・`ServerSideEncryption: AES256`・
> バージョニング有効（旧バージョン保持）を確認。
> ※1 **想定外の実測**: 移行後の S3 state は `serial=1`・**lineage が再発行された**
> （`d6ca8994-...`。移行前は `serial=134` / lineage `38175b52-...`）。
> Terraform 1.17.3 の `init -migrate-state` は state を**新しいエンベロープ（新規 lineage・serial 1）
> として再ラップして書き込む**挙動のようで、「serial が移行前以降」という基準は字義的に満たさない。
> ただし `resources` / `outputs` は移行前と完全一致（V-1 実測）するため**移行の完全性は担保されている**。
> 実務上の影響: 後日 `terraform state push` で旧バックアップを戻す際に lineage 不一致となり
> **`-force` が必要**（T-12 の復旧手順に明記済み）。

### V-4. ロックの動作

```sh
# ターミナル A: 長時間かかる plan / apply を実行中
# ターミナル B: 同時に実行してロック競合になること
docker compose run --rm terraform plan   # → "Error acquiring the state lock" になるはず
```

- `use_lockfile = true` ではバケット内にロック用のオブジェクトが作られる。
- **DynamoDB テーブルが作成されないこと**も確認する（過剰なリソースを作っていない証）。
- ロック残留時の `terraform force-unlock <ID>` の手順もあわせて記録する。

> **実測結果（2026-12-28）**: 2 コンテナで `terraform plan` を同時実行（4 秒差）し、後発側が
> `Error: Error acquiring the state lock`（S3 PutObject **StatusCode 412** = 条件付き書き込み競合）
> で失敗 → ネイティブロックの競合挙動を確認。先発側は正常完了し `Releasing state lock.` で解放。
> バケット内では `terraform.tfstate.tflock` オブジェクトが作成→解放され
> （旧バージョンはバージョニングで保持）、実行後は**ロック残留なし**（`head-object` → 404）を再確認。
> DynamoDB は `mailbox`（アプリ用テーブル）のみで**ロックテーブルは未作成**。
> ロック残留時の復旧: `terraform force-unlock <LOCK_ID>`（手順は T-12 に記載）。

### V-5. 認証情報チェーン（AWS_PROFILE）が backend にも効いていること

```sh
export AWS_PROFILE=<別プロファイル>
docker compose run --rm terraform init -reconfigure   # backend 再接続の確認（state はコピーしない）
aws sts get-caller-identity                          # 期待どおり別アカウントが返ること
```

backend は provider とは別に認証情報を読むため、**tfvars ではなく環境変数 / `~/.aws` で決まる**ことを実地で確認する。

### V-6. アカウントごとの state バケット（`mailapp-terraform-state-<account-id>`）

決定事項 6（AWS_PROFILE ごとのバケット作成・account-id サフィックス）を検証する。運用対象の各 AWS アカウントごとに確認する。

- [x] bucket 名の `<account-id>` が `AWS_PROFILE` のアカウント ID と一致する（2026-12-28 / `<aws-account-id>` で実測済み:
      `sts get-caller-identity` → Account=`<aws-account-id>`、`create-bucket` 成功 = 名前衝突なし）:
      ```sh
      aws sts get-caller-identity --query Account --output text
      aws s3api head-bucket --bucket "mailapp-terraform-state-<account-id>"   # 対象プロファイルで実行
      ```
- [x] state バケットと管理対象リソースが**同一アカウント**にあり、cross-account の IAM / KMS 設計が不要である。
      （2026-12-28 Phase 4 再実測: `<aws-account-id>_AdministratorAccess` で `sts get-caller-identity` →
      Account=`<aws-account-id>`、同プロファイルで state バケットの `head-object` 成功 = 同一アカウント所有。
      cross-account の IAM / KMS 設計は不要。）
- [ ] プロファイル切替時に backend が**そのアカウント自身のバケット**へ接続する（他アカウントの state を読まない）。
      → 第 2 プロファイルの認証情報設定待ち（V-5 / V-11 と together に実施）。
- [x] account-id サフィックスによりグローバル一意が保証され、アカウント間で `BucketAlreadyExists` が
      発生しないことを bootstrap 時に確認する。
      （2026-12-28: `create-bucket` 成功 = 名前衝突なしを実測済み。T-5 参照。）

### V-7. バケット側の保護が実効していること

- 公開ブロックが全項目 true（`aws s3api get-public-access-block`）
- デフォルト暗号化が設定されている（`get-bucket-encryption`）
- バージョニング有効（`get-bucket-versioning`）→ 旧バージョンから state を復旧できる
- （TLS のみのバケットポリシーを入れた場合）HTTP アクセスが拒否されること

> **実測結果（2026-12-28 / Phase 4 で再確認）**: 公開ブロック全項目 true・
> バージョニング `Enabled`・デフォルト暗号化 AES256（`BucketKeyEnabled=true`）を
> `get-public-access-block` / `get-bucket-versioning` / `get-bucket-encryption` で再実測し、実効を確認。

### V-8. 環境分離の設計判断

単一 state でよいか、`key = "envs/<env>/terraform.tfstate"` に分けるかを明文化する。
分ける場合、tfvars 側の変数と backend の `key`・`region` の対応表が必要
（backend は tfvars を読めないので、tfvars 側の環境と backend key がズレない運用ルールが必須）。

### V-9. Docker コンテナからの実行で問題ないこと

- `docker compose run --rm terraform init` で backend 初期化が成功するか
  （`~/.aws` の ro マウント + `AWS_PROFILE` 引き継ぎで認証が通るか）
- コンテナ削除（`--rm`）後も state が S3 に残り、次回コンテナで `init` すれば復元されるか
- `.terraform/` キャッシュはコンテナごとに作り直されるが、provider のダウンロードが通るか

### V-10. 破壊的操作のリハーサル（可能なら）

本番 state を直接触らずに検証する場合は、**別バケット・別 key** で
「移行 → plan（差分ゼロ）」をリハーサルし、手順の妥当性を確認してから本番移行する。
（`apply` / `destroy` は行わない。）

### V-11. 3 点セット切替のリハーサル（AWS_PROFILE + backend.tf + terraform.tfvars）

決定事項 8 の運用を実際に検証する。第 2 のアカウント / 環境へ切り替えて確認する:

- [ ] `backend.tf.example` → `backend.tf` コピー + `export AWS_PROFILE=<第2プロファイル>` + tfvars 切替 →
      `terraform init -reconfigure` が成功し、第 2 アカウントのバケットへ接続する。
- [ ] 第 2 環境で `terraform plan -detailed-exitcode` が期待どおり（state 一致なら exit=0）。
- [ ] **ネガティブテスト**: `AWS_PROFILE` だけ切替えて backend.tf を切り替えない →
      `init` が `AccessDenied` / `NoSuchBucket` で失敗し、**誤った state を静かに読まない**こと。
- [x] サンプルファイル名が `.tf` で終わらないため、サンプルと `backend.tf` の共存時に
      `Duplicate 'backend' configuration block` が発生しないこと
      （2026-12-28 実測済み: `backend.tf.example` + `backend.tf` 共存で init は backend 接続段階まで進行）。
- [x] `backend.tf` が git に ignore され、サンプルがコミット可能であること
      （2026-12-28 実測済み: `git check-ignore` が `infra/.gitignore:11` を返す / サンプルは untracked でコミット可）。

## リスクと留意点

| リスク | 影響 | 対策 |
|---|---|---|
| `-reconfigure` を使って移行する | ローカル state が孤児化し、S3 に空 state で初期化される | `-migrate-state` を使う（T-10） |
| バケット名が他アカウントと衝突 | `create-bucket` が失敗 | account-id サフィックスで解決（決定事項 6）。bootstrap 時に `head-bucket` で確認（V-6） |
| サンプルファイル名が `.tf` で終わる | `backend.tf` 作成時に `Duplicate 'backend' configuration block` で `init` 失敗 | `backend.tf.example`（`.tf` 末尾でない）を使用済み・実測検証済み（決定事項 7 / V-11） |
| 3 点セットの片方だけの切替（profile のみ / backend.tf のみ） | 誤アカウントの操作、または `init` 失敗 | セットで切替 + ネガティブテスト（V-11）。対応表のドキュメント化（T-14） |
| バージョニング無効のまま移行 | state 誤上書きからの復旧不可 | T-6 で必ず有効化してから移行 |
| backend region と `var.aws_region` の不一致 | 別リージョンの state を読む／初期化失敗 | 両者を一致させ、V-2 の plan で確認 |
| `AWS_PROFILE` 未設定で実行 | 想定外アカウント（default プロファイル）を操作 | T-13 / T-14 で運用を明示。手順に `sts get-caller-identity` を組み込む |
| state バケットを本 Terraform で管理しようとする | 循環参照で初期化不可 | bootstrap は手動（T-5）を維持。管理するなら別 state・別リポジトリに分離 |
| ロックの残留（apply 中断など） | subsequent な実行がブロックされる | `terraform force-unlock` の手順をドキュメント化（V-4） |
| tfvars に state 設定を書こうとする | backend は変数を読めず無効になる | example に注意を追記（T-15 / T-16） |

## 完了条件（Definition of Done）

- [x] `terraform init` が S3 backend で成功し、`terraform state list` が移行前と一致する（V-1）（2026-12-28）
- [ ] `terraform plan -detailed-exitcode` が `exit=0`（差分ゼロ）（V-2）
      → 現状 `exit=2`。**既存ドリフト**（AWS 側から消えた API Gateway integration 3 件）が原因で
      backend 移行とは無関係（T-11 / V-2 の実測結果参照）。ドリフトの要否判断・apply 後に再確認。
- [x] S3 に state オブジェクトが存在し、バージョニング有効（V-3 / V-7）（2026-12-28。
      ※ 移行時に lineage / serial が再発行される点は V-3 の実測結果 ※1 参照）
- [x] 同時実行時にロック競合する（V-4）（2026-12-28）
- [ ] `AWS_PROFILE` を切り替えても期待どおり動作する（V-5 / V-6）
      → 単一プロファイル（`<aws-account-id>_AdministratorAccess`）の検証は完了（V-1〜V-4 / V-6 一部・2026-12-28 再実測）。
      第 2 プロファイル（`sugimuracraft-prod-ses-sender`）は認証情報未設定のため保留。
- [ ] 3 点セット（AWS_PROFILE + backend.tf + terraform.tfvars）の切替リハーサルがネガティブテスト含めて成功する（V-11）
      → 同上、第 2 プロファイル待ち。
- [x] `adr/README.md` / `0009` / `ARCHITECTURE.md` が更新され、本書の状態が「採用」になる（T-17〜T-19）（2026-12-28）

## 参照

- [0001](./0001-terraform-in-docker.md): Terraform は Docker コンテナ内で実行（当時はローカル state 採用）
- [0005](./0005-import-strategy.md): 既存リソースの import と差分最小化
- [0009](./0009-open-issues.md): 未解決事項の統合リスト（I-6 `.terraform.lock.hcl` の判断と連動）
