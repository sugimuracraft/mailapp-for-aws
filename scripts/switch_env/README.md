# 概要

`bash scripts/switch_env/switch_env.sh env1`

front/, infra/ 以下の、ローカル管理している環境毎に切り替える前提のファイルについて、引数で指定された環境名のファイルをデフォルトとしてコピーする。

# 対象ファイル

下記の通りコピーする

* `cp front/core/src/environments/environment.production-${1}.ts front/core/src/environments/environment.production.ts`
* `cp front/core/src/environments/environment.production-${1}.ts front/core/src/environments/environment.ts`
* `cp infra/backend.tf.${1} infra/backend.tf`
* `cp infra/terraform.tfvars.${1} infra/terraform.tfvars`

# 注意: 切り替え後の terraform 再初期化

このスクリプトは `infra/backend.tf` を差し替えますが、初期化済みの `infra/.terraform/` には切り替え前の backend 設定が残ります。環境ごとに backend の設定が異なる場合、次の `terraform plan` や `apply` は backend の再初期化を求めて停止します。

切り替え後は、必ず `infra/` 以下で以下を実行してください。

```bash
terraform init -reconfigure
```

> [!WARNING]
> 再初期化時のプロンプトで `-migrate-state` を選ぶと、切り替え前の環境の state を切り替え先の backend へコピーするおそれがあります。`-reconfigure` を使い、state のマイグレーションは行わないでください。
