# 概要

`bash scripts/switch_env/switch_env.sh env1`

front/, infra/ 以下の、ローカル管理している環境毎に切り替える前提のファイルについて、引数で指定された環境名のファイルをデフォルトとしてコピーする。

# 対象ファイル

下記の通りコピーする

* `cp front/core/src/environments/environment.production-${1}.ts front/core/src/environments/environment.production.ts`
* `cp front/core/src/environments/environment.production-${1}.ts front/core/src/environments/environment.ts`
* `cp infra/backend.tf.${1} infra/backend.tf`
* `cp infra/terraform.tfvars.${1} infra/terraform.tfvars`
