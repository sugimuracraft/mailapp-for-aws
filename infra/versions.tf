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

  # state はローカル (infra/terraform.tfstate) に保存する。
  # S3 バックエンドに切り替える場合は、このブロックを
  #   backend "s3" { ... }
  # に置き換えること（※ バケットが存在しないため初期化はできない）。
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