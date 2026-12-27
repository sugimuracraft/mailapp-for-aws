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
}