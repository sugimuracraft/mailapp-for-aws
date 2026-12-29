#!/usr/bin/env python3
"""borrowing/ 滞留メール復旧ツール（合成 SNS イベント生成）。

SES → SNS → Lambda の配信チェーンが壊れている間、受信メールは
s3://<bucket>/borrowing/ に蓄積されるだけになる。SES の SNS 通知は
数分で expired となり再試行されないため、チェーン修復後も滞留メールは
自動では処理されない。

このスクリプトは borrowing/ 内の各 .eml から「SES Received 通知」を模した
SNS イベントを合成し、handleReceiveSESMail の invoke ペイロードとして書き出す。
これで Lambda は本来の処理（users/<user>/new/ へのコピー + DynamoDB 書き込み
+ borrowing/ からの削除）を再実行し、メールを復旧できる。

使用例（イベント生成のみ。読み取り専用認証情報で可）:
  python3 build_recover_events.py --region us-west-2 --out /code/recover-events

 その後、invoke は別ステップで実行する（書き込み認証情報が必要。手順は同
 ディレクトリの README.md を参照）:
  for f in /code/recover-events/*.json; do
    aws lambda invoke --region us-west-2 \
      --function-name handleReceiveSESMail --payload file://$f /dev/stdout
  done

依存: python3 標準ライブラリ + aws CLI のみ（boto3 非依存）。
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from email import policy
from email.parser import BytesParser
from email.utils import parseaddr


def run_aws(args, region):
    """aws CLI を実行して stdout を返す。region 指定時は --region を付与する。

    terraform コンテナの AWS CLI は v1 で AWS_REGION 環境変数を読まないため、
    呼び出し側から明示的に --region を渡すことを推奨する。
    """
    cmd = ["aws", *args]
    if region:
        cmd += ["--region", region]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(
            f"aws {' '.join(args[:3])}... failed (rc={proc.returncode}): "
            f"{proc.stderr.strip()}"
        )
    return proc.stdout


def list_keys(bucket, prefix, region):
    """s3://bucket/prefix/ 以下のオブジェクトキー（前置詞込み）を一覧する。"""
    out = run_aws(["s3", "ls", f"s3://{bucket}/{prefix}", "--recursive"], region)
    keys = []
    for line in out.splitlines():
        parts = line.strip().split(None, 3)  # date time size key
        if len(parts) == 4:
            keys.append(parts[3])
    return keys


def build_event(s3_key, prefix, bucket, topic_arn, domain_suffix, tmpdir, index, region):
    """1オブジェクト分の合成 SNS イベントとサマリー dict を返す。"""
    local = os.path.join(tmpdir, f"mail-{index:03d}.eml")
    run_aws(["s3", "cp", f"s3://{bucket}/{s3_key}", local, "--quiet"], region)
    lm = run_aws(
        ["s3api", "head-object", "--bucket", bucket, "--key", s3_key,
         "--query", "LastModified", "--output", "text"],
        region,
    ).strip()
    # receivedAt = SES が borrowing/ へ書き込んだ時刻（S3 LastModified）
    ts = datetime.fromisoformat(lm).astimezone(timezone.utc).strftime(
        "%Y-%m-%dT%H:%M:%S.000Z"
    )

    with open(local, "rb") as f:
        msg = BytesParser(policy=policy.default).parse(f)
    from_hdr = str(msg["From"]) if msg["From"] is not None else ""
    to_hdr = str(msg["To"]) if msg["To"] is not None else ""
    _, from_addr = parseaddr(from_hdr)
    _, to_addr = parseaddr(to_hdr)
    subject = str(msg["Subject"]) if msg["Subject"] is not None else ""

    # Lambda が record.Sns.Message 内で読むのは以下のみ:
    #   notificationType / mail.{messageId,destination,timestamp,commonHeaders}
    #   receipt.{spamVerdict,virusVerdict.status, action.bucketName,objectKey}
    # spamVerdict/virusVerdict が PASS 以外だと trash/ へ移動されるため必須。
    message_id = os.path.basename(s3_key)
    notification = {
        "notificationType": "Received",
        "mail": {
            "timestamp": ts,
            "source": from_addr,
            "messageId": message_id,
            "destination": [to_addr],
            "commonHeaders": {
                "returnPath": from_addr,
                "from": [from_hdr],
                "to": [to_hdr],
                "messageId": message_id,
                "subject": subject,
                "date": ts,
            },
        },
        "receipt": {
            "timestamp": ts,
            "recipients": [to_addr],
            "spamVerdict": {"status": "PASS"},
            "virusVerdict": {"status": "PASS"},
            "spfVerdict": {"status": "PASS"},
            "dkimVerdict": {"status": "PASS"},
            "dmarcVerdict": {"status": "PASS"},
            "action": {
                "type": "SNS",
                "topicArn": topic_arn,
                "bucketName": bucket,
                "objectKey": s3_key,
                "objectKeyPrefix": prefix,
            },
        },
    }
    event = {"Records": [{"Sns": {"Message": json.dumps(notification, ensure_ascii=False)}}]}
    meta = {
        "key": s3_key,
        "receivedAt": ts,
        "from": from_addr,
        "to": to_addr,
        "subject": subject,
        "domain_ok": to_addr.endswith(domain_suffix),
    }
    return event, meta


def main():
    ap = argparse.ArgumentParser(
        description="borrowing/ 滞留メール用の合成 SNS イベントを生成する"
    )
    ap.add_argument("--bucket", default="mailbox.example-mail.net",
                    help="メールボックス S3 バケット (default: %(default)s)")
    ap.add_argument("--prefix", default="borrowing/",
                    help="滞留メールのプレフィックス (default: %(default)s)")
    ap.add_argument("--topic-arn",
                    default="arn:aws:sns:us-west-2:551469680497:SESReceiveMail",
                    help="イベントに埋め込むトピック ARN（参考情報）")
    ap.add_argument("--domain-suffix", default="@example-mail.net",
                    help="宛先チェック用ドメイン suffix（不一致時は trash/ 行き警告）")
    ap.add_argument("--region", default=None,
                    help="aws CLI 呼び出しに渡すリージョン（例: us-west-2）")
    ap.add_argument("--out", default="recover-events",
                    help="イベント JSON の出力ディレクトリ (default: %(default)s)")
    args = ap.parse_args()

    keys = sorted(list_keys(args.bucket, args.prefix, args.region))
    if not keys:
        print(f"s3://{args.bucket}/{args.prefix} にオブジェクトはありません（復旧対象なし）。")
        return 0

    os.makedirs(args.out, exist_ok=True)
    existing = [f for f in os.listdir(args.out) if f.endswith(".json")]
    if existing:
        print(
            f"WARNING: {args.out}/ に既存の .json が {len(existing)} 件あります。"
            f"invoke の前に古いペイロードを削除してください（rm -rf {args.out}）。",
            file=sys.stderr,
        )

    tmpdir = tempfile.mkdtemp(prefix="recover-")
    failures = 0
    try:
        for i, key in enumerate(keys, 1):
            try:
                event, meta = build_event(
                    key, args.prefix, args.bucket, args.topic_arn,
                    args.domain_suffix, tmpdir, i, args.region,
                )
            except Exception as exc:  # 1件の失敗で全体を止めない
                failures += 1
                print(f"[{i}] ERROR {key}: {exc}", file=sys.stderr)
                continue
            out_path = os.path.join(args.out, f"recover-{i:03d}.json")
            with open(out_path, "w", encoding="utf-8") as f:
                json.dump(event, f, ensure_ascii=False)
            print(f"[{i}] {key}")
            print(f"    receivedAt={meta['receivedAt']}")
            print(f"    from={meta['from']!r} to={meta['to']!r}")
            print(f"    subject={meta['subject'][:60]!r} -> {out_path}")
            if not meta["domain_ok"]:
                print(
                    f"    !! WARNING: {meta['to']!r} は {args.domain_suffix} で終わらないため、"
                    f"Lambda は trash/ へ移動します（要確認）。",
                )
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    ok = len(keys) - failures
    print(f"\n{args.out}/ にイベントを書き出しました（成功 {ok}/{len(keys)} 件）。")
    if failures:
        print("失敗したメールがあります。エラー内容を確認して再実行してください。",
              file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())