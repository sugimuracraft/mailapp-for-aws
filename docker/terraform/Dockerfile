# Terraform 実行用コンテナ
#   docker compose build terraform
#   docker compose run --rm terraform init
#   docker compose run --rm terraform plan
#   docker compose run --rm terraform apply
FROM hashicorp/terraform:1.17

USER root

RUN apk add --no-cache \
        bash \
        groff \
        jq \
        unzip \
        python3 \
        py3-pip \
    && rm -rf /var/cache/apk/*

# AWS CLI v1 を pip でインストールする。
#   amazon/aws-cli 2.44.x イメージの aws バイナリは glibc 動的リンク + PyInstaller
#   バンドル（dladdr1 等の glibc 独自シンボル使用）のため、Alpine (musl) では
#   gcompat / libc6-compat を入れても動作しない。検証済み:
#     - dist/ 一式をコピー → libpython3.14.so.1.0 の dladdr1 で失敗
#     - pip install awscli==2.x → PyPI に存在せず（v1 のみ）
#   AWS CLI v1 (pip) なら Alpine の python3 で正常に動く。
RUN pip install --break-system-packages --no-cache-dir awscli \
    && rm -rf /root/.cache/pip

WORKDIR /code