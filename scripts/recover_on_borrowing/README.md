# recover_on_borrowing — borrowing/ 滞留メールの復旧

## 概要

SES → SNS → Lambda の配信チェーンが壊れている間、受信メールは
`s3://mailbox.saintsouth.net/borrowing/` に蓄積されるだけになる。
SES の SNS 通知は**数分で expired となり再試行されない**ため、チェーンを修復しても
滞留メールは自動では復旧しない。

このツールは `borrowing/` 内の各 `.eml` から「SES Received 通知」を模した合成 SNS
イベントを生成し、`handleReceiveSESMail` を再実行することでメールを本来の位置
（`users/<user>/new/` + DynamoDB `mailbox` + `borrowing/` から削除）へ戻す。

## 使用タイミング（症状）

- SES メトリクス（`AWS/SES`、`RuleName=receive`）で `PublishFailure` /
  `PublishExpired` > かつ `PublishSuccess` = 0
- Lambda `handleReceiveSESMail` に新しいログストリームがない（Invocations = 0）
- メールが `borrowing/` にしか存在せず、front アプリに表示されない

> 2026-12-29 の障害: `aws_sns_topic` に KMS（`aws/sns`）が設定されたことと
> トピックポリシーの誤りにより、SES の publish が長時間失敗していた。
> 修正（KMS 除去 + `Principal "*"` + `aws:SourceOwner`）後、本ツールで
> 滞留 6 件を復旧済み。詳細は `infra/ses.tf` のコメント参照。

## 前提

- terraform コンテナがビルド済みであること（`docker compose build terraform`）
  - コンテナ内 AWS CLI は **v1**: `AWS_REGION` 環境変数を読まないため、
    コマンドには **`--region` を明示**する（本ドキュメントの例はすべて明示済み）
- AWS プロファイル（ホスト `~/.aws/credentials` からコンテナへ引き継がれる）
  - イベント生成: `551469680497_ReadOnlyAccess`（読み取り専用）
  - invoke: `551469680497_AdministratorAccess`（書き込み）

すべてリポジトリルートから実行する。

## 手順

### 0. 滞留メールの確認

```bash
AWS_PROFILE=551469680497_ReadOnlyAccess docker compose run --rm --entrypoint sh terraform -c \
  'aws s3 ls s3://mailbox.saintsouth.net/borrowing/ --recursive --region us-west-2'
```

### 1. 合成 SNS イベントの生成（読み取り専用認証情報で可）

```bash
AWS_PROFILE=551469680497_ReadOnlyAccess docker compose run --rm \
  -v "$PWD/scripts:/scripts:ro" --entrypoint sh terraform -c \
  'python3 /scripts/recover_on_borrowing/build_recover_events.py --region us-west-2 --out /code/recover-events'
```

- ホストの `infra/recover-events/recover-NNN.json`（= コンテナ内 `/code/recover-events/`）が生成される
- 出力ディレクトリに既に `.json` がある場合は WARNING が表示される。
  **invoke の前には必ず古いペイロードを削除すること**（復旧済みメールの二重処理を回避）:
  `rm -rf infra/recover-events`

### 2. Lambda の invoke（AdministratorAccess が必要）

```bash
AWS_PROFILE=551469680497_AdministratorAccess docker compose run --rm --entrypoint sh terraform -c \
  'for f in /code/recover-events/*.json; do echo "== $f"; aws lambda invoke --region us-west-2 --function-name handleReceiveSESMail --payload file://$f /dev/stdout; echo; done'
```

期待値: 各ファイルにつき `{"statusCode":200,"body":"\"done\""}`。

### 3. 検証

```bash
# borrowing/ が空になっていること（出力なしが期待値）
AWS_PROFILE=551469680497_ReadOnlyAccess docker compose run --rm --entrypoint sh terraform -c \
  'aws s3 ls s3://mailbox.saintsouth.net/borrowing/ --recursive --region us-west-2'

# users/<user>/new/ に復旧メールが存在すること
AWS_PROFILE=551469680497_ReadOnlyAccess docker compose run --rm --entrypoint sh terraform -c \
  'aws s3 ls s3://mailbox.saintsouth.net/users/kohei/new/ --recursive --region us-west-2 | tail'
```

front アプリに表示されること（DynamoDB メタデータ）も確認する。

### 4. クリーンアップ

```bash
rm -rf infra/recover-events/
```

## スクリプト引数

| 引数 | デフォルト | 説明 |
|---|---|---|
| `--bucket` | `mailbox.saintsouth.net` | メールボックス S3 バケット |
| `--prefix` | `borrowing/` | 滞留メールのプレフィックス |
| `--topic-arn` | `arn:aws:sns:us-west-2:551469680497:SESReceiveMail` | イベントに埋め込むトピック ARN（参考情報） |
| `--domain-suffix` | `@saintsouth.net` | 宛先チェック用ドメイン（不一致時は trash/ 行き警告） |
| `--region` | なし | aws CLI 呼び出しに渡すリージョン |
| `--out` | `recover-events` | イベント JSON の出力ディレクトリ |

## 仕組み

`s3://<bucket>/<prefix>/` 内の各オブジェクトに対し:

1. `.eml` をダウンロードし `From` / `To` / `Subject` をパース（RFC2047 は自動デコード）
2. S3 `LastModified`（= SES が `borrowing/` へ書き込んだ時刻）を `receivedAt` とする
3. Lambda が読む最小限の SNS イベントを生成（`record.Sns.Message` のみ参照）:
   - `notificationType: "Received"`
   - `mail.messageId`（= オブジェクトキーのベースネーム）/ `mail.destination` /
     `mail.timestamp` / `mail.commonHeaders.returnPath` / `.subject`
   - `receipt.spamVerdict` / `virusVerdict` = `PASS`（**必須**: 以外だと Lambda が
     `trash/` へ移動する）
   - `receipt.action.bucketName` / `.objectKey`（前置詞込みのフルキー）
4. `{"Records":[{"Sns":{"Message":"<SES通知JSON>"}}]}` として `<out>/recover-NNN.json` へ書き出し

Lambda 側では通常の処理として `users/<user>/new/<messageId>` へコピー →
DynamoDB に行 Put（主キー `user` + `receivedAt`）→ `borrowing/` から削除、が行われる。

## 注意事項

- verdict はすべて `PASS` に合成されるため、**外部メール（メルマガ等）も
  未読として `users/<user>/new/` に届く**。不要なものは front アプリで削除すること。
- `receivedAt` は元の書き込み時刻を使うため、DDB 主キー（`user` + `receivedAt`）が
  異なり**既存行を上書きしない**。
- イベント生成は読み取り専用認証情報、invoke は `lambda:InvokeFunction`（admin）が
  必要。2ステップに分けているので、invoke 前に生成イベント中身を確認できる。
- スクリプトは python3 標準ライブラリ + `aws` CLI のみ使用（boto3 非依存）。