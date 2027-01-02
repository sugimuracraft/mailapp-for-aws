#!/bin/bash

# いずれかのコピーが失敗した場合、後続の処理と完了表示を停止して非0で終了する
set -e

# 引数チェック: 環境名が指定されていない場合は終了
if [ -z "$1" ]; then
  echo "エラー: 環境名を指定してください。使い方: bash scripts/switch_env/switch_env.sh <env>"
  exit 1
fi

# コピー対象の元ファイル一覧
files=(
  "front/core/src/environments/environment.production-${1}.ts"
  "infra/backend.tf.${1}"
  "infra/terraform.tfvars.${1}"
)

# 存在チェック: 1つでも存在しない場合は何もコピーせずに終了
for file in "${files[@]}"; do
  if [ ! -f "$file" ]; then
    echo "エラー: ${1} 環境のファイルが見つかりません: $file"
    exit 1
  fi
done

echo "環境 ${1} に切り替えます"

echo "front の environment.production.ts を environment.production-${1}.ts で上書きします"
cp "front/core/src/environments/environment.production-${1}.ts" "front/core/src/environments/environment.production.ts"

echo "front の environment.ts を environment.production-${1}.ts で上書きします"
cp "front/core/src/environments/environment.production-${1}.ts" "front/core/src/environments/environment.ts"

echo "infra の backend.tf を backend.tf.${1} で上書きします"
cp "infra/backend.tf.${1}" "infra/backend.tf"

echo "infra の terraform.tfvars を terraform.tfvars.${1} で上書きします"
cp "infra/terraform.tfvars.${1}" "infra/terraform.tfvars"

echo "環境 ${1} への切り替えが完了しました"
echo "backend 設定が切り替わっています。infra/ で以下を実行してください:"
echo "  terraform init -reconfigure"
echo "※ -migrate-state を選ぶと、切り替え前の環境の state を切り替え先の backend へコピーするおそれがあるため選択しないでください。"
