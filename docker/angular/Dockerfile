FROM node:22-slim

ENV PATH="./node_modules/.bin:${PATH}"

# ユニットテスト（karma + ChromeHeadless）に Chromium が必要。
# `docker compose build` し直しても消えないようイメージ内に恒久インストールする（ADR-0009 E-1）。
# Angular karma ビルダーの ChromeHeadlessNoSandbox ランチャーは CHROME_BIN でブラウザを特定する。
RUN apt-get update \
    && apt-get install -y chromium \
    && rm -rf /var/lib/apt/lists/*

ENV CHROME_BIN=/usr/bin/chromium

WORKDIR /code/

# RUN npm install -g
