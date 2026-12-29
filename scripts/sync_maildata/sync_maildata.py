#!/usr/bin/env python3
"""S3 メール本文 ↔ DynamoDB メタデータ 同期ツール（読み取り専用）。

S3 (`users/<user>/{new|read}/<messageId>`) にメール本文は存在するが、
DynamoDB (`mailbox` テーブル) にメタデータ行がない / status が実際の
S3 配置とズレている、という不整合が時折起こる（過去の一括移行・テーブル
再作成・Lambda の部分的失敗など）。この不整合のままでは:

- S3 にのみ存在するメールは front アプリの一覧に表示されない（DDB 行なし）
- DDB の status が S3 の実配置とズレると、retrieve Lambda が
  `users/<user>/<status>/<messageId>` を読もうとして NoSuchKey になる

本ツールは S3 と DDB を突き合わせ、不整合を検出 (`check`) し、修復
ペイロードを生成 (`plan`) する。**AWS に対しては読み取りのみ**を行うため、
`551469680497_ReadOnlyAccess` などの読み取り専用認証情報で実行できる。
実際の書き込み（apply）は書き込み権限を持つプロファイルで README.md の
手順に従って別途実行する（recover_on_borrowing と同じ 2ステップ方式）。

修復の方針:
- s3_only        : .eml から SES `Received:` ヘッダーの受信時刻を receivedAt
                   として復元し、DDB 行を新規作成（put）。from は Return-Path
                   （=envelope sender、Lambda が保存する commonHeaders.returnPath
                   と同源）、subject は RFC2047 デコード済み。SES Received
                   ヘッダーが無い場合は S3 LastModified にフォールバック。
- ddb_only       : 対応する S3 オブジェクトが無い行は削除（delete）。
- status_mismatch: DDB の status を S3 の実配置ディレクトリに合わせる
                   （put で行を再作成。他の属性は既存行を維持）。

依存: python3 標準ライブラリ + aws CLI のみ（boto3 非依存）。
使用例・apply 手順は同ディレクトリの README.md を参照。
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from email import policy
from email.parser import BytesParser
from email.utils import parseaddr, parsedate_to_datetime


# ---------------------------------------------------------------------------
# aws CLI ラッパ
# ---------------------------------------------------------------------------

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


def list_s3_objects(bucket, prefix, region):
    """s3://bucket/prefix 以下のオブジェクトキー（前置詞込み）を一覧する。

    戻り値: [(last_modified_str, key), ...] のリスト。
    """
    out = run_aws(["s3", "ls", f"s3://{bucket}/{prefix}", "--recursive"], region)
    result = []
    for line in out.splitlines():
        parts = line.strip().split(None, 3)  # date time size key
        if len(parts) == 4:
            result.append((parts[0] + " " + parts[1], parts[3]))
    return result

def ddb_query_user(table, user, region):
    """user 主キーで DynamoDB を Query（ページネーション込み）。属性値形式のまま返す。"""
    items = []
    exclusive_start_key = None
    while True:
        args = [
            "dynamodb", "query", "--table-name", table,
            "--key-condition-expression", "#u = :v",
            "--expression-attribute-names", '{"#u":"user"}',
            "--expression-attribute-values", json.dumps({":v": {"S": user}}),
            "--output", "json",
        ]
        if exclusive_start_key:
            args += ["--exclusive-start-key", json.dumps(exclusive_start_key)]
        data = json.loads(run_aws(args, region))
        items.extend(data.get("Items", []))
        exclusive_start_key = data.get("LastEvaluatedKey")
        if not exclusive_start_key:
            break
    return items


def ddb_scan_all(table, region):
    """DynamoDB を Scan（ページネーション込み）。全テーブルの行を返す。"""
    items = []
    exclusive_start_key = None
    while True:
        args = ["dynamodb", "scan", "--table-name", table, "--output", "json"]
        if exclusive_start_key:
            args += ["--exclusive-start-key", json.dumps(exclusive_start_key)]
        data = json.loads(run_aws(args, region))
        items.extend(data.get("Items", []))
        exclusive_start_key = data.get("LastEvaluatedKey")
        if not exclusive_start_key:
            break
    return items

# ---------------------------------------------------------------------------
# DynamoDB 属性値 ⇔ プレーン Python
# ---------------------------------------------------------------------------

def ddb_decode(item):
    """属性値形式 ({"S": "x"}) の dict をプレーン Python に変換する。"""
    out = {}
    for k, v in item.items():
        if "S" in v:
            out[k] = v["S"]
        elif "N" in v:
            out[k] = v["N"]
        elif "BOOL" in v:
            out[k] = v["BOOL"]
        elif "NULL" in v:
            out[k] = None
        else:
            out[k] = v
    return out


def ddb_encode(plain):
    """プレーン Python の dict を属性値形式に変換する（put-item --item 用）。"""
    out = {}
    for k, v in plain.items():
        if isinstance(v, bool):
            out[k] = {"BOOL": v}
        elif v is None:
            out[k] = {"NULL": True}
        elif isinstance(v, (int, float)):
            out[k] = {"N": str(v)}
        else:
            out[k] = {"S": str(v)}
    return out


# ---------------------------------------------------------------------------
# 時刻ユーティリティ
# ---------------------------------------------------------------------------

def iso_to_dt(iso):
    return datetime.strptime(iso, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc)


def dt_to_iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}" + "Z"


def lastmod_to_iso(lastmod):
    """`aws s3 ls` の 'YYYY-MM-DD HH:MM:SS' (UTC) を ISO8601 に変換する。"""
    dt = datetime.strptime(lastmod, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    return dt_to_iso(dt)


# ---------------------------------------------------------------------------
# .eml パース（SES Received ヘッダーから受信時刻を復元）
# ---------------------------------------------------------------------------

def parse_eml(path, fallback_received_at):
    """1通の .eml から receivedAt / from / subject を復元する。

    receivedAt:
      SES 受信ルールが付与する `Received:` ヘッダー
      （`inbound-smtp...amazonaws.com ... ; <RFC2822 時刻>`）の末尾時刻を最優先
      で使う。これは Lambda が DynamoDB に保存していた `mail.timestamp` と同源・
      秒単位で一致する（実測済み）。見つからない場合は fallback_received_at
      （S3 LastModified）を使う。
    from: `Return-Path`（envelope sender）。Lambda の commonHeaders.returnPath に
      対応する。無ければ `From` にフォールバック。
    subject: RFC2047 デコード済み（policy.default が自動デコード）。
    """
    with open(path, "rb") as f:
        msg = BytesParser(policy=policy.default).parse(f)

    received_at = None
    for r in (msg.get_all("Received") or []):
        val = str(r)
        if "inbound-smtp" in val and ";" in val:
            tail = val.rsplit(";", 1)[-1].strip()
            try:
                dt = parsedate_to_datetime(tail)
                received_at = dt.astimezone(timezone.utc).strftime(
                    "%Y-%m-%dT%H:%M:%S.000Z"
                )
                break
            except Exception:
                continue
    if received_at is None:
        received_at = fallback_received_at

    from_addr = ""
    rp = msg["Return-Path"]
    if rp is not None:
        _, from_addr = parseaddr(str(rp))
    if not from_addr:
        fr = msg["From"]
        if fr is not None:
            _, from_addr = parseaddr(str(fr))

    subject = str(msg["Subject"]) if msg["Subject"] is not None else ""
    return {"receivedAt": received_at, "from": from_addr, "subject": subject}

# ---------------------------------------------------------------------------
# S3 / DDB の収集と user 単位の比較
# ---------------------------------------------------------------------------

def normalize_user(value):
    """メールアドレス形式ならローカル部（@ 前）を user として返す。"""
    if "@" in value:
        return value.split("@", 1)[0]
    return value


def gather(args):
    """対象 user の一覧と、user 別の S3 オブジェクト / DDB 行を収集する。

    --user 指定時はその user のみ（S3 は該当 prefix のみ ls、DDB は Query）。
    未指定時は S3 `users/` のトップレベルディレクトリと DDB Scan の user の和集合。

    戻り値: (users, s3_by_user, ddb_by_user)
      s3_by_user: {user: [(last_modified, key), ...]}
      ddb_by_user: {user: [プレーン dict の行, ...]}
    """
    s3_by_user = {}
    ddb_by_user = {}

    if args.user:
        user = normalize_user(args.user)
        s3_by_user[user] = list_s3_objects(
            args.bucket, f"users/{user}/", args.region)
        ddb_by_user[user] = [
            ddb_decode(i) for i in ddb_query_user(args.table, user, args.region)
        ]
        users = [user]
    else:
        for _lm, key in list_s3_objects(args.bucket, "users/", args.region):
            seg = key.split("/")
            if len(seg) >= 2 and seg[0] == "users" and seg[1]:
                s3_by_user.setdefault(seg[1], []).append((_lm, key))
        for row in (ddb_decode(i) for i in ddb_scan_all(args.table, args.region)):
            u = row.get("user")
            if u:
                ddb_by_user.setdefault(u, []).append(row)
        users = sorted(set(s3_by_user) | set(ddb_by_user))

    return users, s3_by_user, ddb_by_user


def analyze_user(user, s3_objects, ddb_rows):
    """1 user 分の S3 オブジェクトと DDB 行を messageId で突き合わせる。

    s3 key の形式は `users/<user>/<status>/<messageId>`（status は new / read）。
    戻り値は不整合内訳を含む dict。
    """
    s3_by_mid = {}   # mid -> (status, lastmod, key)
    anomalies = []   # 形式が想定と異なる key
    for lm, key in s3_objects:
        seg = key.split("/")
        if len(seg) >= 4 and seg[0] == "users" and seg[1] == user:
            s3_by_mid[seg[3]] = (seg[2], lm, key)
        else:
            anomalies.append(key)

    ddb_by_mid = {}  # mid -> row
    for r in ddb_rows:
        mid = r.get("messageId")
        if mid:
            ddb_by_mid[mid] = r

    s3_only = sorted(
        ({"messageId": m, "status": st, "lastModified": lm, "key": k}
         for m, (st, lm, k) in s3_by_mid.items() if m not in ddb_by_mid),
        key=lambda x: x["messageId"],
    )
    ddb_only = sorted(
        (r for m, r in ddb_by_mid.items() if m not in s3_by_mid),
        key=lambda x: x.get("messageId", ""),
    )
    mismatch = sorted(
        ({"messageId": m, "ddbStatus": r.get("status"), "s3Status": s3_by_mid[m][0],
          "row": r}
         for m, r in ddb_by_mid.items() if m in s3_by_mid and r.get("status") != s3_by_mid[m][0]),
        key=lambda x: x["messageId"],
    )

    return {
        "user": user,
        "s3_count": len(s3_by_mid),
        "s3_new": sum(1 for st, _, _ in s3_by_mid.values() if st == "new"),
        "s3_read": sum(1 for st, _, _ in s3_by_mid.values() if st == "read"),
        "ddb_count": len(ddb_by_mid),
        "s3_only": s3_only,
        "ddb_only": ddb_only,
        "mismatch": mismatch,
        "anomalies": anomalies,
    }

# ---------------------------------------------------------------------------
# check サブコマンド（読み取り専用・不整合レポート）
# ---------------------------------------------------------------------------

def cmd_check(args):
    users, s3_by_user, ddb_by_user = gather(args)
    results = []
    total = {"s3_only": 0, "ddb_only": 0, "mismatch": 0}
    for user in users:
        a = analyze_user(user, s3_by_user.get(user, []), ddb_by_user.get(user, []))
        results.append(a)
        total["s3_only"] += len(a["s3_only"])
        total["ddb_only"] += len(a["ddb_only"])
        total["mismatch"] += len(a["mismatch"])

    issues = total["s3_only"] + total["ddb_only"] + total["mismatch"]

    if args.json:
        print(json.dumps({
            "bucket": args.bucket,
            "table": args.table,
            "users": results,
            "total": total,
            "issues": issues,
        }, ensure_ascii=False, indent=2))
        return 1 if issues else 0

    print(f"bucket={args.bucket} table={args.table}")
    for a in results:
        print(f"\n=== user: {a['user']} ===")
        print(f"  S3 objects : {a['s3_count']} (new={a['s3_new']}, read={a['s3_read']})")
        print(f"  DDB rows   : {a['ddb_count']}")
        print(f"  s3_only        : {len(a['s3_only']):>4}  -> DDB 行なし（front に非表示）")
        print(f"  ddb_only       : {len(a['ddb_only']):>4}  -> S3 object なし（行が古い）")
        print(f"  status_mismatch: {len(a['mismatch']):>4}  -> status が S3 実配置と不一致")
        if a["anomalies"]:
            print(f"  !! 形式想定外の key: {len(a['anomalies'])} 件（要手動確認）")
            for k in a["anomalies"][:5]:
                print(f"       {k}")
        # 先頭数件をサンプル表示
        for label, items in (("s3_only", a["s3_only"]),
                             ("ddb_only", a["ddb_only"]),
                             ("mismatch", a["mismatch"])):
            if items:
                print(f"  [{label}] サンプル（最大5件）:")
                for it in items[:5]:
                    if label == "s3_only":
                        print(f"       {it['messageId']} status={it['status']} "
                              f"lastModified={it['lastModified']}")
                    elif label == "ddb_only":
                        print(f"       {it.get('messageId')} receivedAt={it.get('receivedAt')}")
                    else:
                        print(f"       {it['messageId']} ddb={it['ddbStatus']} s3={it['s3Status']}")

    print(f"\n=== 合計: s3_only={total['s3_only']} ddb_only={total['ddb_only']} "
          f"mismatch={total['mismatch']} (issues={issues}) ===")
    if issues:
        print("不整合を検出しました。`plan` で修復ペイロードを生成してください。")
    else:
        print("S3 と DynamoDB は整合しています。")
    return 1 if issues else 0

# ---------------------------------------------------------------------------
# 主キー衝突の解決（receivedAt は user+receivedAt が主キー。同一秒の衝突を
# ミリ秒オフセットで確定的に回避する）
# ---------------------------------------------------------------------------

def resolve_collisions(candidates, existing_received):
    """candidates 内の receivedAt の重複を、既存行や他の候補と衝突しない
    ようミリ秒オフセットでずらす（in-place 変更）。

    candidates: 'receivedAt' / 'messageId' を持つ dict のリスト。
    existing_received: 既に使用中の receivedAt 文字列の集合（既存 DDB 行）。
    決定論的にするため (receivedAt, messageId) でソートして処理する。
    戻り値: 調整内容を記録した notes リスト。
    """
    used = set(existing_received)
    notes = []
    order = sorted(candidates, key=lambda c: (c["receivedAt"], c["messageId"]))
    for c in order:
        base = c["receivedAt"]
        if base not in used:
            used.add(base)
            continue
        dt = iso_to_dt(base)
        k = 0
        while True:
            k += 1
            cand_iso = dt_to_iso(dt + timedelta(milliseconds=k))
            if cand_iso not in used:
                break
        notes.append({"messageId": c["messageId"], "original": base,
                      "adjusted": cand_iso})
        c["receivedAt"] = cand_iso
        used.add(cand_iso)
    return notes

def plan_s3_only(user, analysis, ddb_rows, bucket, region, tmpdir, put_dir,
                 put_index):
    """s3_only（S3 にのみ存在）対象について .eml を DL し put ペイロードを生成。

    戻り値: (put_index, uplan_dict)
    """
    uplan = {"collisions_resolved": [], "puts": []}
    if not analysis["s3_only"]:
        return put_index, uplan

    local_root = os.path.join(tmpdir, user)
    os.makedirs(local_root, exist_ok=True)
    run_aws(["s3", "cp", f"s3://{bucket}/users/{user}/",
             local_root + os.sep, "--recursive", "--quiet"], region)

    candidates = []
    for it in analysis["s3_only"]:
        local = os.path.join(local_root, it["status"], it["messageId"])
        fallback = lastmod_to_iso(it["lastModified"])
        if os.path.exists(local):
            meta = parse_eml(local, fallback)
        else:
            meta = {"receivedAt": fallback, "from": "", "subject": ""}
            print(f"  !! WARNING: {it['key']} をローカル DL に見つからず、"
                  f"LastModified を使用しました", file=sys.stderr)
        candidates.append({
            "messageId": it["messageId"],
            "receivedAt": meta["receivedAt"],
            "from": meta["from"],
            "subject": meta["subject"],
            "status": it["status"],
        })

    existing_received = {r.get("receivedAt") for r in ddb_rows
                         if r.get("receivedAt")}
    notes = resolve_collisions(candidates, existing_received)
    uplan["collisions_resolved"] = notes
    for n in notes:
        print(f"  !! WARNING: 主キー衝突 {n['messageId']}: "
              f"{n['original']} -> {n['adjusted']}", file=sys.stderr)

    for c in candidates:
        item = {
            "user": user,
            "receivedAt": c["receivedAt"],
            "status": c["status"],
            "messageId": c["messageId"],
            "from": c["from"],
            "subject": c["subject"],
        }
        put_index += 1
        fname = f"put-{put_index:03d}.json"
        with open(os.path.join(put_dir, fname), "w", encoding="utf-8") as f:
            json.dump(ddb_encode(item), f, ensure_ascii=False)
        uplan["puts"].append({"file": fname, "messageId": c["messageId"],
                              "receivedAt": c["receivedAt"]})
    uplan["count"] = len(candidates)
    return put_index, uplan

def cmd_plan(args):
    users, s3_by_user, ddb_by_user = gather(args)

    out = args.out
    put_dir = os.path.join(out, "put")
    delete_dir = os.path.join(out, "delete")

    # 古いペイロードの混在を防ぐため、既存ファイルがあれば警告
    existing = []
    for d in (put_dir, delete_dir):
        if os.path.isdir(d):
            existing += [f for f in os.listdir(d) if f.endswith(".json")]
    if existing:
        print(f"WARNING: {out}/put, {out}/delete に既存の .json が "
              f"{len(existing)} 件あります。apply の前に削除してください"
              f"（rm -rf {out}）。", file=sys.stderr)

    os.makedirs(put_dir, exist_ok=True)
    os.makedirs(delete_dir, exist_ok=True)

    tmpdir = tempfile.mkdtemp(prefix="sync-maildata-")
    put_index = 0
    delete_index = 0
    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "bucket": args.bucket,
        "table": args.table,
        "region": args.region,
        "users": {},
    }

    try:
        for user in users:
            a = analyze_user(user, s3_by_user.get(user, []),
                             ddb_by_user.get(user, []))
            uplan = {"s3_only": 0, "ddb_only": 0, "mismatch": 0,
                     "collisions_resolved": [], "puts": [], "deletes": []}

            # --- s3_only: .eml を DL して put 行を構築 ---
            put_index, s3plan = plan_s3_only(
                user, a, ddb_by_user.get(user, []), args.bucket, args.region,
                tmpdir, put_dir, put_index)
            uplan["s3_only"] = s3plan.get("count", 0)
            uplan["collisions_resolved"] = s3plan["collisions_resolved"]
            uplan["puts"] += s3plan["puts"]

            # --- ddb_only: 行の削除 ---
            for r in a["ddb_only"]:
                key = {"user": user, "receivedAt": r.get("receivedAt", "")}
                delete_index += 1
                fname = f"delete-{delete_index:03d}.json"
                with open(os.path.join(delete_dir, fname), "w",
                          encoding="utf-8") as f:
                    json.dump(ddb_encode(key), f, ensure_ascii=False)
                uplan["deletes"].append({"file": fname,
                                         "messageId": r.get("messageId")})
            uplan["ddb_only"] = len(a["ddb_only"])

            # --- status_mismatch: status を S3 実配置に合わせて行を再作成 ---
            for m in a["mismatch"]:
                row = m["row"]
                item = {
                    "user": user,
                    "receivedAt": row.get("receivedAt", ""),
                    "status": m["s3Status"],  # S3 の実ディレクトリに合わせる
                    "messageId": m["messageId"],
                    "from": row.get("from", ""),
                    "subject": row.get("subject", ""),
                }
                put_index += 1
                fname = f"put-{put_index:03d}.json"
                with open(os.path.join(put_dir, fname), "w",
                          encoding="utf-8") as f:
                    json.dump(ddb_encode(item), f, ensure_ascii=False)
                uplan["puts"].append({"file": fname,
                                      "messageId": m["messageId"],
                                      "status_fix": f"{m['ddbStatus']} -> {m['s3Status']}"})
            uplan["mismatch"] = len(a["mismatch"])

            manifest["users"][user] = uplan
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    manifest["total_puts"] = put_index
    manifest["total_deletes"] = delete_index
    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    print(f"\n{out}/ に修復ペイロードを書き出しました "
          f"(put={put_index}, delete={delete_index})。")
    print("中身を確認してから、README.md の手順に従って apply してください"
          "（書き込み権限が必要）。")
    return 0

# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def add_common_args(p):
    p.add_argument("--bucket", default="mailbox.saintsouth.net",
                   help="メールボックス S3 バケット (default: %(default)s)")
    p.add_argument("--table", default="mailbox",
                   help="DynamoDB テーブル名 (default: %(default)s)")
    p.add_argument("--region", default=None,
                   help="aws CLI 呼び出しに渡すリージョン（例: us-west-2）")
    p.add_argument("--user", default=None,
                   help="対象ユーザー（ユーザー名 or メールアドレス。"
                        "省略時は S3/DDB に見つかる全ユーザー）")


def main():
    ap = argparse.ArgumentParser(
        description="S3 メール本文 ↔ DynamoDB メタデータ 同期ツール（読み取り専用）"
    )
    sub = ap.add_subparsers(dest="command", required=True)

    p_check = sub.add_parser("check", help="不整合を検出・レポート（読み取り専用）")
    add_common_args(p_check)
    p_check.add_argument("--json", action="store_true",
                         help="レポートを JSON 形式で出力する")

    p_plan = sub.add_parser("plan",
                            help="修復ペイロードを生成（AWS に対しては読み取り専用）")
    add_common_args(p_plan)
    p_plan.add_argument("--out", default="sync-maildata-plan",
                        help="ペイロード出力ディレクトリ (default: %(default)s)")

    args = ap.parse_args()
    if args.command == "check":
        return cmd_check(args)
    if args.command == "plan":
        return cmd_plan(args)
    return 0


if __name__ == "__main__":
    sys.exit(main())