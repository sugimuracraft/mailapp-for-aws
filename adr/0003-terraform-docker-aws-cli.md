# ADR: Terraform コンテナへの AWS CLI 同梱（解決済み）

- 日付: 2026-12-26
- 状態: **解決済み（2026-12-26 に修正完了）**

## 問題

`docker/terraform/Dockerfile` は現在次の行で AWS CLI をコピーしている:

```dockerfile
COPY --from=awscli /usr/local/bin/aws /usr/local/bin/aws
```

この方法ではコンテナ内で `aws` が実行できない（`sh: /usr/local/bin/aws: not found`, exit 127）。

### 原因（調査済み）

- `amazon/aws-cli:2.44.8` の `/usr/local/bin/aws` は静的リンク済みではなく、
  glibc 動的リンク（libdl / libz / libpthread / libc）。Alpine (musl) では動かない。
- 2.44.x の aws は自己完結バンドルで、実体は `/usr/local/aws-cli/v2/<version>/dist/` 配下:
  - `dist/aws`, `dist/aws_completer`（glibc ELF バイナリ）
  - `dist/python3.14/`（バンドル Python ランタイム）、`dist/awscli/`, `dist/botocore`
    （`awscli/botocore` として同梱）、各種 `.so`（libssl.so.3, _awscrt.abi3.so 等）
- つまり **`/usr/local/bin/aws` 単体ではなく `dist/` ディレクトリ一式**が必要。

## 試して失敗した方法（再実行しないこと）

1. ❌ Alpine に `apk add python3 py3-pip` + `pip install awscli`:
   expat シンボル競合（`XML_SetAllocTrackerActivationThreshold not found (required by libexpat.so.1)`）
   で pip のビルドが失敗。`--no-deps` でも awscli 本体の setup.py で同じく失敗。
2. ❌ `/usr/local/bin/aws` 単体の COPY: glibc バイナリなので Alpine で動かない（上記）。
3. ❌ `dist/` 一式をコピー + `gcompat` / `libc6-compat` 追加:
   `libpython3.14.so.1.0` の `dladdr1: symbol not found` で失敗。
   gcompat は glibc 互換レイヤだが、PyInstaller バンドルの Python 共有ライブラリには不十分。
4. ❌ `pip install awscli==2.x`: PyPI に v2 は存在しない（v1 のみ）。

## 解決策（実施済み）

**AWS CLI v1 を pip でインストールする。**

Alpine の `python3` / `py3-pip` を追加し、`pip install awscli` で v1 をインストールする。
AWS CLI v1 は pure Python のため、Alpine の python3 で正常に動作する。

```dockerfile
RUN apk add --no-cache \
        bash \
        groff \
        jq \
        unzip \
        python3 \
        py3-pip \
    && rm -rf /var/cache/apk/*

RUN pip install --break-system-packages --no-cache-dir awscli \
    && rm -rf /root/.cache/pip
```

検証結果:
- `aws --version` → `aws-cli/1.46.3 Python/3.14.11 Linux/7.0.14-linuxkit botocore/1.43.62`
- `terraform version` → `Terraform v1.17.3 on linux_arm64`

## 修正後の残作業チェックリスト

- [x] Dockerfile 修正 → `docker compose build terraform`
- [x] コンテナ内で `aws --version` / `terraform version` の確認
- [x] AWS 認証情報を設定して `docker compose run --rm terraform init`（provider の取得確認）
- [x] `terraform plan -var-file=...` を実 AWS 認証情報で実行し、リソース定義の妥当性確認
      （plan 用の tfvars は gitignore 済み。`infra/.gitignore` 参照）
- [ ] `terraform apply`（SES ドメイン検証は DNS 待ちがあるため outputs の DNS レコード確認から）
- [ ] apply 後: Cognito ユーザー作成（`aws cognito-idp admin-create-user --username <user>@<domain> ...`）
- [ ] apply 後: `infra/outputs.tf` の値で `front/core/src/environments/environment.*.ts` を更新
      （sample は `environment.sample.ts`）
- [ ] `.terraform.lock.hcl` を git にコミットするか判断（現状 `infra/.gitignore` で除外中）
- [ ] 変更ファイル群のコミット（git status: infra/, docker/terraform/, adr/, lambda-functions 再構成,
      docker-compose.yml, README.md が未コミット）

## 参考: 確認済みの正常部分

- `terraform init`（providers download 含む）, `validate`, `fmt -check` はコンテナ内で成功済み。
- `docker-compose.yml` の terraform サービス定義は動作確認済み（mount / 環境変数注入 OK）。
- Terraform v1.17.3 (linux_arm64) がイメージ内で実行可能。
- AWS CLI v1.46.3 (Python/3.14.11) がコンテナ内で動作確認済み。