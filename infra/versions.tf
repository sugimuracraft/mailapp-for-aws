terraform {
  required_version = ">= 1.5.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0" # nodejs24.x ランタイムサポートには v6 以降が必要
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
  }

  # state は S3 バックエンドへの移行を予定（adr/0010-terraform-s3-backend.md 参照）。
  # backend "s3" ブロックは infra/backend.tf に置く
  # （backend.tf.example からコピーして環境ごとにローカル管理・gitignore 済み）。
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project   = var.project_name
      ManagedBy = "terraform"
    }
  }
}