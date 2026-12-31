# sync_maildata — S3 メール本文 ↔ DynamoDB メタデータ 同期

## 概要

メールボックスは **S3**（`mailbox.example-mail.net` の `users/<user>/{new|read}/<messageId>`）に
メール本文を、**DynamoDB**（`mailbox` テーブル、主キー `user` + `receivedAt`）にメタデータを
保持する。両者が乖離すると:

- **S3 にのみ存在するメール**（DDB 行なし）は front アプリの一覧に表示されない
  （`list` Lambda は DDB を Query するため）
- **DDB の `status` が S3 の実配置とズレる**と、`retrieve` Lambda が
  `users/<user>/<status>/<messageId>` を読もうとして **NoSuchKey** になる

このツールは S3 と DDB を `messageId` で突き合わせ、不整合を**検出**（`check`）し、
修復ペイロードを**生成**（`plan`）する。実際の書き込み（apply）は README の手順で
別途実行する（`recover_on_borrowing` と同じ 2ステップ方式）。

**`check` / `plan` は AWS に対して読み取りのみ**なので、読み取り専用プロファイル
（`<aws-account-id>_ReadOnlyAccess`）で実行できる。`apply` だけ書き込み権限
（`<aws-account-id>_AdministratorAccess`）が必要。

## 使用タイミング（症状）

- front アプリにメールが一覧表示されないが、S3 にはオブジェクトが存在する
- `check` を実行して `s3_only > 0`（または `ddb_only` / `status_mismatch`）と出た
- メール詳細を開くと `NoSuchKey` エラー（`status_mismatch`）

> **2026-12 の調査例**: `check --region us-west-2` で **s3_only 合計 350 件**
> （`<user-a>` 257 / `<user-b>` 92 / `info` 1、`ddb_only`・`status_mismatch` はいずれも0）
> を検出。`${target_address}` の 279 オブジェクトに対し DDB 行は 22 件しかなく、
> 257 件が front に表示されない状態だった。

## 原因（仮説）

S3 側には過去の一括コピー／移行の痕跡（`LastModified` が同一秒に集中するグループ）が
あり、DDB メタデータ行を伴わないでオブジェクトが配置されたか、テーブル再作成時に
行が失われたと考えられる。いずれの場合も:

- **.eml 内の SES `Received:` ヘッダー**（`inbound-smtp...amazonaws.com ... ; <時刻>`）が
  **真の受信時刻を保持**しており、Lambda が DDB に保存していた `mail.timestamp`
  （= `receivedAt`）と秒単位で一致することが実測で確認済み → **受信時刻を正確に復元可能**
- `Return-Path` ヘッダー = envelope sender（Lambda の `commonHeaders.returnPath` と同源）
- `Subject` ヘッダーは RFC2047 デコード済みで復元可能

したがって S3 の .eml から DDB 行を忠実に再構築できる。

## 前提

- terraform コンテナがビルド済みであること（`docker compose build terraform`）
  - コンテナ内 AWS CLI は **v1**: `AWS_REGION` 環境変数を読まないため、
    コマンドには **`--region` を明示**する（本ドキュメントの例はすべて明示済み）
- AWS プロファイル（ホスト `~/.aws/credentials` からコンテナへ引き継がれる）
  - `check` / `plan`: `<aws-account-id>_ReadOnlyAccess`（読み取り専用）
  - `apply`: `<aws-account-id>_AdministratorAccess`（書き込み）

すべてリポジトリルートから実行する。`plan` の出力先 `/code/...` はコンテナ内で
`./infra/...`（ホスト）に対応する（バインドマウント）。

## 手順

すべてリポジトリルートから、terraform コンテナ経由で実行する。

### 1. 不整合の検出（`check`・読み取り専用）

```bash
export AWS_PROFILE="<aws-account-id>_AdministratorAccess"
target_address='user@example.com'

# 特定ユーザー（${target_address} のようにメール形式でも可）
docker compose run --rm \
  -v "$PWD/scripts:/scripts:ro" --entrypoint sh terraform -c \
  "python3 /scripts/sync_maildata/sync_maildata.py check --user ${target_address} --region us-west-2"

# 全ユーザー（--user 省略）
docker compose run --rm \
  -v "$PWD/scripts:/scripts:ro" --entrypoint sh terraform -c \
  'python3 /scripts/sync_maildata/sync_maildata.py check --region us-west-2'
```

`--json` を付けると機械可読なレポートを出力する。不整合ありで終了コード 1、
整合で 0（スクリプト連携向け）。

### 2. 修復ペイロードの生成（`plan`・AWS に対して読み取り専用）

```bash
docker compose run --rm \
  -v "$PWD/scripts:/scripts:ro" --entrypoint sh terraform -c \
  "python3 /scripts/sync_maildata/sync_maildata.py plan --user ${target_address} --region us-west-2 --out /code/sync-maildata-plan"
```

- ホストの `infra/sync-maildata-plan/`（= コンテナ内 `/code/sync-maildata-plan/`）に
  以下が生成される:
  - `put/put-NNN.json` … 新規作成／status 修正する DDB 行（属性値形式）
  - `delete/delete-NNN.json` … 削除する DDB 行のキー（属性値形式）
  - `manifest.json` … user 別の内訳・衝突解決の記録・ファイル一覧
- 出力ディレクトリに既に `.json` がある場合は WARNING が表示される。
  **apply の前には必ず古いペイロードを削除すること**: `rm -rf infra/sync-maildata-plan`

### 3. ペイロードの確認（apply 前に必ず実施）

```bash
# 内訳と衝突解決の有無
python3 -c "import json; m=json.load(open('infra/sync-maildata-plan/manifest.json')); \
print('puts', m['total_puts'], 'deletes', m['total_deletes']); \
print('collisions', m['users']['${target_address%%@*}']['collisions_resolved'])"
# サンプル行
cat infra/sync-maildata-plan/put/put-001.json
```

`receivedAt` が .eml の SES `Received:` ヘッダー時刻と一致しているか、
`collisions_resolved` が空（= 主キー衝突なし）であることを確認する。

### 4. apply（書き込み・`AdministratorAccess` が必要）

```bash
# put: 行の新規作成／status 修正（冪等：再実行しても安全）
docker compose run --rm \
  -v "$PWD/scripts:/scripts:ro" --entrypoint sh terraform -c \
  'for f in /code/sync-maildata-plan/put/*.json; do aws dynamodb put-item --table-name mailbox --item file://$f --region us-west-2 >/dev/null && echo "put $f"; done'

# delete: 孤児行の削除（該当がなければ glob は空）
docker compose run --rm \
  -v "$PWD/scripts:/scripts:ro" --entrypoint sh terraform -c \
  'for f in /code/sync-maildata-plan/delete/*.json; do aws dynamodb delete-item --table-name mailbox --key file://$f --region us-west-2 >/dev/null && echo "delete $f"; done'
```

> 257 件の put を逐次実行すると数分かかる。大量の場合は `aws dynamodb
> batch-write-item`（1リクエスト 25 件まで）への変換も検討できるが、本ツールは
> 1行ずつ確認・適用できる形式を出力する。

### 5. 検証（`check` を再実行）

```bash
docker compose run --rm \
  -v "$PWD/scripts:/scripts:ro" --entrypoint sh terraform -c \
  "python3 /scripts/sync_maildata/sync_maildata.py check --user ${target_address} --region us-west-2"
```

`合計: s3_only=0 ddb_only=0 mismatch=0 (issues=0)` になれば同期完了。
front アプリにメールが表示されることも確認する。

### 6. クリーンアップ

```bash
rm -rf infra/sync-maildata-plan/
```

## スクリプト引数

共通（`check` / `plan` 両方）:

| 引数 | デフォルト | 説明 |
|---|---|---|
| `--bucket` | `mailbox.examle-mail.net` | メールボックス S3 バケット |
| `--table` | `mailbox` | DynamoDB テーブル名 |
| `--region` | なし | aws CLI 呼び出しに渡すリージョン（例: `us-west-2`） |
| `--user` | なし（全ユーザー） | 対象ユーザー。ユーザー名またはメールアドレス（`@` 以降は無視） |

`check` 追加:

| 引数 | 説明 |
|---|---|
| `--json` | レポートを JSON 形式で出力（不整合ありで終了コード 1） |

`plan` 追加:

| 引数 | デフォルト | 説明 |
|---|---|---|
| `--out` | `sync-maildata-plan` | ペイロード出力ディレクトリ |

## 仕組み

`check`:
1. S3 `users/<user>/` を `ls --recursive` で一覧（`--user` 省略時は `users/` 全体を
   トップレベルディレクトリで user 分類）し、DDB を Query（単一 user）/ Scan（全 user）
2. `messageId` で突き合わせ、`s3_only` / `ddb_only` / `status_mismatch` を集計

`plan`（不整合ごとに修復ペイロードを生成）:
- **s3_only** … 該当 user の prefix を `aws s3 cp --recursive` で一括 DL →
  各 .eml をパースし、SES `Received:` ヘッダーの受信時刻を `receivedAt`、
  `Return-Path` を `from`、デコード済み `Subject` を `subject`、S3 の配置ディレクトリ
  を `status` として DDB 行（属性値形式 JSON）を `put/put-NNN.json` へ書き出し
- **ddb_only** … 行のキー（`user` + `receivedAt`）を `delete/delete-NNN.json` へ書き出し
- **status_mismatch** … 既存行の属性を維持しつつ `status` だけ S3 の実配置に合わせた
  行を `put/put-NNN.json` へ書き出し（retrieve が読める位置に合わせる）
- **主キー衝突の回避** … `receivedAt` は主キー（`user` + `receivedAt`）の一部。
  復元した receivedAt が既存行・他候補と同一秒に衝突する場合、(`receivedAt`,
  `messageId`) で決定論的にソートしミリ秒オフセット（`.001Z` …）でずらす。
  解決内容は `manifest.json` の `collisions_resolved` と stderr に記録

apply は `put-item` / `delete-item` を逐次実行（冪等）。

## 注意事項

- **`check` / `plan` は読み取り専用**（S3 の GetObject/Ls、DDB の Query/Scan のみ）。
  `<aws-account-id>_ReadOnlyAccess` で安全に実行できる。**書き込みはしない**。
- **apply は本番 DynamoDB を変更する**。必ず `plan` → ペイロード確認 → apply の順で、
  書き込み権限（`<aws-account-id>_AdministratorAccess`）で実行すること。
- `receivedAt` は SES `Received:` ヘッダー（= Lambda の `mail.timestamp` と同源）から
  復元する。ヘッダーが無い稀なケースのみ S3 `LastModified` にフォールバックするが、
  `read/` 対象では LastModified が「読まれた時刻」になり得るため、可能なら
  `manifest.json` と .eml を突合して確認すること。
- `from` は `Return-Path`（envelope sender）。Lambda が保存していた
  `commonHeaders.returnPath` に対応する（表示用 `From` ヘッダーとは異なることがある）。
- `plan` は該当 user の prefix を丸ごと DL する（対象 user で 279 object / 約数 MB）。
  巨大メールボックスでは DL 時間に注意。
- `status_mismatch` の修復は「DDB を S3 実配置に合わせる」方向。例: DDB=`read` だが
  object が `new/` にある場合は DDB を `new` に戻す（front では未読として再表示され、
  再度開くと `read/` へ移動する）。S3 object を動かすのではない。
- スクリプトは python3 標準ライブラリ + `aws` CLI のみ使用（boto3 非依存）。
- terraform コンテナの AWS CLI は v1 のため `--region` を明示すること。