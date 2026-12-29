# ADR: 個人設定（メニュー）と Slack 通知機能

- 日付: 2026-12-29
- 状態: **提案（計画資料。実装未着手）**
- スコープ:
  1. **個人設定**: ログイン後のメニューアイコン追加、ログアウトのメニューへの移動、設定画面へのリンク
  2. **Slack 通知機能**: 連携設定の入力・編集・解除、新規メール受信時の Slack 通知
  3. **マニュアルページ**: Slack 側必要な手順を Web アプリから参照できるようにする

## 背景 / 目的

現状（2026-12-29 時点）:

| 領域 | 現状 | 参照 |
|---|---|---|
| ツールバー | email-list の `mat-toolbar` にアプリ名 + サインアウトボタン（`<app-signout>`、logout アイコン）のみ。設定への入口がない | ADR-0008 3-a / 3-d |
| ルート | `/`（サインイン）・`/forgot-password`・`/renew-password`・`/emails`・`/emails/:id`（遅延ロード）のみ。設定 / マニュアルのルートはない | `front/core/src/app/app.routes.ts` |
| 認証 | Cognito + `authGuard` / `auth.interceptor`。`AuthService.signout()` → `onSignOut$` → `navigate('/')` | ADR-0006 |
| API 形式 | `{ statusCode, body: JSON.stringify(...) }`。フロントは `JSON.parse(response.body)` | ARCHITECTURE.md |
| Lambda | 1 操作 = 1 関数（`ListEmails` / `RetrieveEmail` / `DeleteEmail`）+ `handleReceiveSESMail`（SNS トリガー） | `infra/lambda.tf` |
| DynamoDB | mail テーブル（PK=`user` + SK=`receivedAt`）。一覧は `Query(user = ...)` → **設定データを同テーブルに混在させると Query 結果に含まれ既存動作を壊す** | `infra/dynamodb.tf` |
| 通知のフックポイント | `moveToUsers()` の DynamoDB Put 成功後が唯一の「新規メール確定」ポイント | `lambda-functions/handle-receive-ses-mail/index.mjs` |
| バンドルサイズ | initial ~894kB（error budget 1mb に対し余裕 ~106kB） | ADR-0009 E-4 |

課題:

- 「通知設定」などの個人設定を置く場所がなく、ログアウトがツールバーに常時表示されている。
- 新規メールの着信は Web UI を開かないと分からない。Slack で「新着に気づきたい」需要に応える仕組みがない。
- Slack 連携を実装しても、Slack 側の操作（アプリ作成・トークン取得等）をユーザーが知らないと完了できない。手順書が必要。

## 決定事項

### D-1. 個人設定: ツールバー右端に MatMenu + `/settings` ルート

1. **email-list ツールバー右端にメニューアイコンボタンを追加する**（`mat-icon-button`、Material Icons `menu`）。
   押下で `MatMenu` を開き、以下の項目を表示する:

   | 順 | 項目 | 動作 |
   |---|---|---|
   | 1 | 設定 | `navigate(['/settings'])` |
   | 2 | Slack 通知マニュアル | `navigate(['/help/slack'])` |
   | 3 | （区切り） | `mat-divider` |
   | 4 | サインアウト | `AuthService.signout()`（既存ロジック。`onSignOut$` → `navigate('/')`） |

2. **ログアウトをメニューへ移動する**: email-list ツールバーから `<app-signout>` を除去し、
   **`AppMenuComponent`**（`components/layout/app-menu/`）を新設してメニュー + サインアウトを担わせる
   （`SignoutComponent` の責務＝`onSignOut$` 購読 → ナビゲーションを吸収する）。
   `SignoutComponent` とその spec は**削除**する（不要デッドコードを避ける。0008 3-d の logout アイコンはメニュー項目側で同等の体験を維持）。
3. **設定 / マニュアルページは自前のツールバー**（戻るボタン `arrow_back` + タイトル）を持つ。
   メニューはメール一覧（ログイン後のメイン画面）のみに置く。
4. **新規ルート**（ともに `canActivate: [authGuard]`）:

   | パス | コンポーネント | 内容 |
   |---|---|---|
   | `/settings` | `SettingsComponent`（`components/settings/settings/`） | 個人設定画面。MVP は「Slack 通知」セクションのみ。後方互換のためセクション追加可能な構成にする |
   | `/help/slack` | `SlackManualComponent`（`components/help/slack-manual/`） | Slack 側手順のマニュアル（D-7） |

5. **サインアウトのフローは変えない**: `AuthService.signout()`（トークン失効 → `clearSession` → `onSignOut$`）。
   各サービス（EmailService 等）のサインアウト時リセットは従来どおり機能する。

### D-2. Slack 連携方式: 「Slack App + Bot Token（ユーザー貼り付け方式）」

#### 用語の整理（「ワークスペース」「DM か App か」）

- **ワークスペース**: Slack の Bot Token（`xoxb-...`）は**発行されたワークスペースにスコープされる**。
  つまり「目的のワークスペース」は本質的に「どのワークスペースでアプリを作成・インストールしたか」で決まる。
  → MVP: **1 ユーザー = 1 連携 = 1 ワークスペース**。保存時に `auth.test` が返すワークスペース名
  （`team`）を設定画面に表示して確認できるようにする。複数ワークスペース対応（1 ユーザー複数連携）は将来課題（D-8）。
- **「DM か App」**: Slack への送信は常に **App（bot）として行われる**。ユーザーが選ぶのは実質**送信先**:

  | 送信先 | 内容 | 必要なスコープ |
  |---|---|---|
  | **DM**（ダイレクトメッセージ） | App とユーザー本人の 1:1 DM | `im:write`（`conversations.open` で DM channel 取得）+ `chat:write` |
  | **チャンネル** | 特定のチャンネル（公開 / 非公開）への投稿 | `chat:write`（+ bot をチャンネルに招待する必要がある） |

#### 連携方式の比較（Bot Token を採用する理由）

| 方式 | 仕組み | DM 対応 | 当側の実装コスト | ユーザー側手順 | 判定 |
|---|---|---|---|---|---|
| A. Incoming Webhook | `https://hooks.slack.com/services/T.../B.../XXX` へ JSON POST | **✗ チャンネルのみ**（1 webhook = 1 チャンネル固定） | 最小（トークン管理不要） | アプリ作成 → Incoming Webhooks 有効化 → ワークスペースに追加してチャンネル選択 | ✗ DM 要件を満たさない |
| B. **Bot Token 貼り付け（採用）** | ユーザーが自ワークスペースでアプリを作成・インストールし、`xoxb-` トークンを設定画面に貼り付け | **✓**（`conversations.open` → `chat.postMessage`） | 小（OAuth 基盤不要。トークン保管のみ） | アプリ作成 → インストール → トークンコピー（マニュアルページ D-7 に手順記載） | **✓ 採用** |
| C. OAuth v2 フルフロー | 当方がアプリ 1 つを登録し、ユーザーは「Add to Slack」→ redirect URL 経由で code→token 交換 | ✓ | 大（公開 redirect URL・client secret 管理・state/CSRF 対策・ワークスペースごとのインストール承認） | 最小（クリックのみ） | 将来課題（D-8） |

B を採用する理由:

- **DM + チャンネルの両方**を満たす（A は DM 不可）。
- **当側に OAuth 基盤が不要**: redirect URL / client secret / state 管理が不要。
  トークン検証は `auth.test`（スコープ不要・`team` / `team_id` / `bot_id` を返す）で完結する。
- ユーザー側手順は手動だが、**マニュアルページ（D-7）に manifest 例つきで正確に文書化できる**。
- C は UX 最良だが secret とエンドポイントの運用負荷が増える。ユーザー数が少ない本サービスでは B の方が
  コスト対効果が高い。データモデル（D-4）は変更不要で C へ移行可能（トークン取得経路のみ差し替え）。

#### Slack App のスコープ（最小構成）

| スコープ | 用途 |
|---|---|
| `chat:write` | メッセージ投稿（`chat.postMessage`） |
| `im:write` | ユーザーとの DM を開く（`conversations.open` の users パラメータ） |

> 注: チャンネルへの投稿は bot がそのチャンネルのメンバーである必要がある（マニュアルに `/invite @AppName` を記載）。
> `chat:write.public`（参加していない公開チャンネルへの投稿）は MVP では採用しない（スコープ最小化の原則）。

#### 利用する Slack API（2026-12-29 に公式ドキュメントで確認済み）

| API | 用途 | スコープ | 備考 |
|---|---|---|---|
| `auth.test` | トークン検証 / ワークスペース名取得 | 不要 | 無効トークンは `invalid_auth`。bot トークンで `team` / `team_id` / `bot_id` を返す |
| `conversations.open` | DM を開く（`users=<member ID>` → `channel.id`（D...）が返る） | `im:write` | 同一 users での再呼び出しは既存会話を返す（DM が重複しない） |
| `chat.postMessage` | メッセージ送信（`channel` = C.../G.../D... の encoded ID） | `chat:write` | channel はチャンネル / 非公開グループ / IM の ID を受け付ける |

参照: [Incoming Webhooks](https://api.slack.com/messaging/webhooks) /
[chat.postMessage](https://api.slack.com/methods/chat.postMessage) /
[conversations.open](https://api.slack.com/methods/conversations.open) /
[auth.test](https://api.slack.com/methods/auth.test) /
[OAuth v2](https://api.slack.com/authentication/oauth-v2)

### D-3. 連携フロー（具体的なシーケンス）

#### ユーザー側手順（マニュアルページ D-7 に詳細を記載。ここでは概要）

```
① 目的のワークスペースで Slack アプリを作成（manifest: scopes chat:write, im:write）
② ワークスペースにインストール → 「Bot User OAuth Token」(xoxb-...) をコピー
③ 送信先を決める:
   ・DM       → プロフィールメニューから自分の member ID (U...) を取得
   ・チャンネル → チャンネルに bot を /invite @AppName で招待 →
                 「リンクをコピー」の URL からチャンネル ID (C...) を取得
④ Web アプリの［設定 → Slack 通知］にトークン + 送信先を入力して保存
⑤ 「テスト通知」で配信を確認
```

#### システム側: 保存時（PUT /settings/slack）

```
フロント ── PUT {botToken, destinationType, destinationId} ──▶ APIGW（Cognito Authorizer）
  SettingsLambda:
    1. auth.test(botToken) → invalid_auth なら 400（保存しない）
    2. DynamoDB <project>-settings へ保存（PK=user は event.context.email から）
    3. マスク済みトークン + teamName + 送信先を返す（完全なトークンは返さない）
```

#### システム側: 新規メール受信時

```
SES → SNS → handleReceiveSESMail
  moveToUsers(): S3 コピー + DynamoDB Put（既存処理）
    └─▶ [新規] GetItem settings(user)
         ├─ 設定なし / 無効 → スキップ
         └─ 有効 → 通知を送信（best effort）:
              destinationType=dm      → conversations.open(users=destinationId) → chat.postMessage(D...)
              destinationType=channel → chat.postMessage(C.../G...)
              本文: 送信者 / 件名 / 受信日時 + Web アプリへのリンク（/emails/<messageId>）
```

**失敗時の扱い（最重要）**: 通知送信は try/catch + タイムアウト（~5 秒、AbortController）で包み、
**例外を絶対に外に出さない**。
理由: `handleReceiveSESMail` は SNS トリガーであり、例外を出すとバッチ全体が再試行され、
メール処理（S3 コピー / Put）が重複する。Slack 側の失敗（トークン失効・チャンネル削除・レート制限等）は
`console.error` でログのみに留め、メール配信の成功・失敗に影響させない。

### D-4. 設定の保管: 新 DynamoDB テーブル `<project>-settings`

mail テーブルには入れず**別テーブル**にする。理由: メール一覧は `Query(user = ...)`（PK のみ指定）であり、
同一 PK の設定 item を mail テーブルに入れると Query 結果に混入して既存の list 動作を壊すため。

```
テーブル名: <project_name>-settings（変数 dynamodb_settings_table_name、既定 "${var.project_name}-settings"）
課金      : PAY_PER_REQUEST（mail テーブルと揃える）
PK        : user (S)  ← mail テーブルと同じキー方式（Cognito email のローカルパート）
PITR      : enabled（mail テーブルと揃える）

Item 例:
{
  "user": "user1",
  "slack": {
    "enabled": true,
    "botToken": "xoxb-...",            // ⚠️ 秘密。API レスポンスには出さない（マスク）
    "teamId": "T0123456789",           // auth.test の team_id
    "teamName": "Example Workspace",   // auth.test の team（設定画面に表示）
    "destinationType": "dm",           // "dm" | "channel"
    "destinationId": "U0123456789",    // dm=member ID / channel=チャンネル ID (C.../G...)
    "updatedAt": "2026-12-29T00:00:00Z"
  }
}
```

- **機能ごとにネスト object**（`slack`）とする。将来の通知種追加（メールダイジェスト・Webhook 等）を
  スキーマ変更なしで足せるようにする。
- **トークンのセキュリティ**:
  - 保存時: DynamoDB のデフォルト SSE（AWS 管理キー）による at-rest 暗号化。KMS CMK は将来課題（D-8）。
  - 転送時: HTTPS のみ（APIGW / Slack API とも）。
  - API レスポンス: **マスク**（`xoxb-****<末尾4桁>` 等）。GET で完全なトークンを返さない。
  - IAM: settings テーブルにアクセスするのは ses_lambda / api_lambda の 2 ロールのみ（D-5）。
  - ユーザー側取り消し: Slack 側でアプリのアンインストール、または `auth.revoke` でトークン無効化可能
    （マニュアルに記載）。

### D-5. API 設計: `/settings/slack`（単一 Lambda・httpMethod ルーティング）

| メソッド | パス | 内容 |
|---|---|---|
| GET | `/settings/slack` | 連携状態の取得（マスク済みトークン / teamName / 送信先）。未連携なら `{ "configured": false }` |
| PUT | `/settings/slack` | 作成 / 更新。`auth.test` 検証後に保存。Body: `{ botToken, destinationType, destinationId }` |
| DELETE | `/settings/slack` | 連携解除（settings item を削除） |
| POST | `/settings/slack/test` | テスト通知の送信（送信先込みのエンドツーエンド確認） |

- 全メソッドとも**既存どおり Cognito Authorizer を通す**。Lambda は `event.context.email` からユーザーを特定し、
  **自分以外の設定を読めない**（PK=user による分離）。
- レスポンス形式は既存 `{ statusCode, body: JSON.stringify(...) }` に揃える。
- **Lambda**: `${var.project_name}-SettingsSlack` 1 関数（`lambda-functions/api/settings/slack.mjs`）で
  **`event.httpMethod` により内部ルーティング**する。
  > 注: 既存の「1 操作 = 1 関数」（ListEmails 等）からの逸脱。理由: 4 操作が同一リソースの CRUD であり、
  > 分割すると auth.test 検証・マスク処理が重複する。APIGW は複数メソッドを同一 Lambda ARN へ向けても問題ない
  > （`api_methods` local にエントリを追加するだけ）。
- **IAM**:
  - `api_lambda` ロール: settings テーブルへの `dynamodb:GetItem / PutItem / DeleteItem` を追加。
  - `ses_lambda` ロール（handle_receive_ses_mail ポリシー）: settings テーブルへの `dynamodb:GetItem` を追加。
  - Slack API の呼び出しは Lambda からの HTTPS egress（VPC 外のため追加設定不要）。
- **APIGW**: `settings` / `slack` / `test` リソース + 4 メソッド + CORS（OPTIONS）を追加。
  ⚠️ 既存 `aws_api_gateway_method.this` の `request_parameters` は `each.key == "list"` の三項演算子分岐になっているため、
  新メソッド追加時は**メソッド別マップへリファクタする**（さもないと settings 系メソッドに
  `method.request.path.messageId = true` が誤適用され 400 になる）。

### D-6. 通知メッセージの形式

```
📬 新しいメールが届きました
From: <from>
Subject: <subject>
受信: <receivedAt（JST 表記）>
詳細: <WEB_APP_URL>/emails/<messageId>
```

- `WEB_APP_URL`: Lambda の環境変数を新設（既存の `var.web_domain_name` / outputs の `web_url` から導出）。
- `receivedAt` は JST 表記に整形する（`toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })`）。
- プレーンテキスト（mrkdwn）とする。Block Kit は MVP では採用しない（簡潔さ優先。後で強化可能）。
- 件名は長文化防止に先頭 ~100 文字へ切り詰める。

### D-7. マニュアルページ（`/help/slack`）

静的コンテンツのコンポーネント（API 呼び出しなし・HTML テンプレート）。内容アウトライン:

1. **概要**: この機能做什么（新規メール受信時に Slack へ通知する）
2. **前提**: 対象ワークスペース・アプリ作成権限（制限されている場合は管理者に相談）
3. **手順 1: Slack アプリを作成**: 「From an app manifest」+ 下記 manifest 例
4. **手順 2: インストールしてトークン取得**: Install App → Bot User OAuth Token（`xoxb-`）をコピー
5. **手順 3: 送信先を決める**:
   - DM: プロフィールメニュー（⋯ → Copy member ID）で member ID（`U...`）取得。
     ワークスペース設定により利用できない場合がある旨と代替（チャンネル方式 / 管理者への依頼）を明記
   - チャンネル: `/invite @AppName` で bot を招待 → チャンネル名右クリック → リンクをコピー →
     URL（`https://<workspace>.slack.com/archives/C...`）からチャンネル ID を取得
6. **手順 4: Web アプリで設定してテスト**: 設定画面 → 保存 → テスト通知
7. **連携の解除 / 再連携**: Web 側（解除ボタン）+ Slack 側（アプリのアンインストール / トークン取り消し）
8. **トラブルシュート**: `invalid_auth` / `channel_not_found` / `not_in_channel` / `missing_scope` 等の意味と対処
9. **セキュリティ注意**: トークンの扱い（保存場所・再貼り付けの必要性・取り消し手順）

manifest 例（ページに記載する）:

```json
{
  "display_information": { "name": "Example Mail" },
  "oauth_config": {
    "scopes": { "bot": ["chat:write", "im:write"] }
  },
  "settings": {
    "org_deploy_enabled": false,
    "socket_mode_enabled": false,
    "token_rotation_enabled": false
  }
}
```

### D-8. 将来課題（MVP スコープ外）

| 項目 | 内容 |
|---|---|
| OAuth v2 フルフロー（D-2 方式 C） | 「Add to Slack」ボタンによる UX 改善。データモデルは変更不要でトークン取得経路のみ差し替え |
| 複数ワークスペース対応 | 1 ユーザー複数連携（settings item の構造変更・PK 設計の見直し） |
| トークンの KMS 暗号化 | CMK + `kms:Decrypt` の限定付与 |
| 通知リトライキュー | Slack 送信失敗時の SQS + DLQ による再試行（現状はログのみ） |
| 会話ピッカー | トークン検証後に `conversations.list` でチャンネル / DM を一覧し、手動 ID 入力を不要にする |
| その他の設定セクション | 通知 ON/OFF・ダイジェスト頻度・プロフィール等（D-4 のネスト構造で拡張可能） |
| API レスポンス契約の近代化（エンベロープ） | 現行の `{statusCode, body}` エンベロープは旧デプロイ（マッピングテンプレート）時代の遺物で、フロントの `JSON.parse(response.body)` 互換のために Lambda 側で再実装している（「Phase 2 実装後の修正」参照）。AWS_PROXY 標準セマンティクス（HTTP ステータス / ボディをそのまま使い、フロントはレスポンスを直接利用する）への移行の方が簡潔になるため、**既存の慣習に合わせるだけでなくより良い方法があればそちらを優先してよい**。判断は実施時点で行う |

## TODO リスト

### Phase 1: 個人設定の基盤（フロントのみ）

- [x] **T-1. `AppMenuComponent` を新設する**（`front/core/src/app/components/layout/app-menu/`）。
      ツールバー右端のメニューアイコンボタン（`mat-icon-button` + `menu` アイコン）+ `MatMenu`
      （設定 / Slack 通知マニュアル / `mat-divider` / サインアウト）。
      imports: `MatMenuModule` / `MatDividerModule` / `MatIconModule` / `MatButtonModule` / `MatTooltipModule`。
      サインアウト: `AuthService.signout()` + `onSignOut$` 購読 → `navigate('/')`（SignoutComponent のロジック吸収）。
- [x] **T-2. email-list ツールバーを差し替え**: `<app-signout>` → `<app-menu>`。
      `SignoutComponent`（`components/auth/signout/`）と `signout.component.spec.ts` を**削除**。
- [x] **T-3. ルート追加**: `/settings`（`SettingsComponent`）/ `/help/slack`（`SlackManualComponent`）、
      ともに `canActivate: [authGuard]`。まずはプレースホルダ（戻る + タイトルのツールバー + 空の本文）で作る。
- [x] **T-4. spec 更新とテスト**: `email-list.component.spec.ts` の signout 関連アサーションをメニュー向けに修正。
      `CHROME_BIN=... npx ng test --watch=false --configuration ci` が全成功すること（0008 V-4 と同じ手順）。

### Phase 2: Slack 連携のバックエンド（infra + Lambda）

- [x] **T-5. `infra/dynamodb.tf`**: `aws_dynamodb_table.settings` を追加（D-4: PK=`user`、PAY_PER_REQUEST、PITR、tags）。
      `infra/variables.tf` に `dynamodb_settings_table_name`（任意・既定 `${var.project_name}-settings`）を追加。
      （2026-12-30 実施済み。実テーブル名: `SaintSouthMailService-settings`）
- [x] **T-6. `lambda-functions/api/settings/slack.mjs`**: GET / PUT / DELETE / test の httpMethod ルーティング（D-5）。
      - PUT: `auth.test` 検証 → 保存。GET: マスク + 状態返却。DELETE: item 削除。test: テストメッセージ送信。
      - Slack API は Node.js 20 組み込み `fetch` で呼ぶ（追加依存なし・AWS SDK v3 と同じ「runtime 組み込み」方針）。
      - タイムアウトは AbortController（~5 秒）。
      （2026-12-30 実施済み。ルーティングは `event.resourcePath`（ステージ名なし）+ `httpMethod` で判定）
- [x] **T-7. `infra/lambda.tf`**: `module.api_settings_slack`（`${var.project_name}-SettingsSlack`、
      role=`aws_iam_role.api_lambda`）を追加。`common_environment` に `DYNAMODB_SETTINGS_TABLE_NAME` /
      `WEB_APP_URL` を追加。`aws_lambda_permission.api_gateway` の for_each に settings_slack を追加。
      （2026-12-30 実施済み）
- [x] **T-8. `infra/apigateway.tf`**: `settings` / `slack` / `test` リソース + `api_methods` local に 4 メソッド追加
      （すべて settings_slack の invoke_arn へ）。**`request_parameters` をメソッド別マップへリファクタ**（⚠️ D-5）。
      CORS の `cors_resources` / `cors_allow_methods` に settings 系を追加（`'GET,PUT,DELETE,POST,OPTIONS'`）。
      （2026-12-30 実施済み。**追加の実装判断**: `aws_api_gateway_deployment.this` の
      `ignore_changes = [triggers]`（import 直後の再作成回避の暫定措置）を削除した。
      これだと新メソッド追加時にデプロイが更新されずステージへ反映されないことを実測で確認したため。
      削除後、新デプロイ → ステージ切替 → 旧デプロイ削除が正常に完了し、
      `/settings/slack` は 401（Authorizer 経由）・OPTIONS プリフライトは CORS ヘッダ付き 200 を返すことを確認済み）
- [x] **T-9. `infra/iam.tf`**: `api_lambda` ポリシーに settings テーブルの Get/Put/Delete を追加。
      `handle_receive_ses_mail` ポリシーに settings テーブルの `dynamodb:GetItem` を追加。
      （2026-12-30 実施済み）
- [x] **T-10. `handle-receive-ses-mail/index.mjs` に通知送信を追加**（D-3 / D-6）:
      `moveToUsers()` の Put 成功後 → settings GetItem → 有効なら送信。
      try/catch + タイムアウトで**例外を投げない**こと（SNS 再試行 → メール処理重複の防止）。
      （2026-12-30 実施済み。**追加の安全策**: tfvars の `lambda_timeout_ses = 3`（秒）が短いため、
      `context.getRemainingTimeInMillis()` から残り時間バジェットを算出し（末尾 1 秒予約・上限 5 秒）、
      不足時は通知をスキップする。Lambda 自体のタイムアウト → SNS 再試行 → メール処理重複を構造的に防止）
- [x] **T-11. `terraform plan` / `apply`**: ADR-0010 の 3 点セット運用（AWS_PROFILE + backend.tf + terraform.tfvars）に従う。
      plan 差分が**追加のみ**（既存リソースの変更・destroy なし）であることを確認してから apply。
      （2026-12-30 実施済み。plan: **23 add / 6 change / 0 destroy** → apply 成功。
      6 change はいずれも T-7 / T-9 が明示的に修正対象とするリソースの in-place 更新
      （Lambda 4 関数の環境変数追加・IAM ポリシー 2 件の statement 追加）で、意図しない変更はなし。
      デプロイ反映用の再 apply は 1 add / 1 change / 1 destroy（新デプロイ → ステージ切替 → 旧デプロイ削除）。
      最終 plan は exit=0（差分ゼロ）。

#### Phase 2 実装後の修正（2026-12-30）: APIGW イベント形式の不一致による 502

T-8 で `aws_api_gateway_deployment.this` の `ignore_changes = [triggers]` を削除して新デプロイへ
切り替えたところ、既存の `GET /emails` が **502 Bad Gateway** になった（CloudWatch Logs で
`list.mjs:14` の `event.context.email` → `TypeError: Cannot read properties of undefined` を実測）。

**原因**: 旧デプロイ（スナップショット）はマッピングテンプレート付きの非プロキシ統合で、
カスタムイベント形式（`event.context.email` / `event.params.path.*` / `event.params.querystring.*`）
を生成していた。Terraform 管理の構成は **AWS_PROXY** のままで、`ignore_changes` により
ステージが旧スナップショットを供給し続けていたため表面化していなかった。
T-8 のデプロイ切り替えで AWS_PROXY の実際のイベント形式が適用され、コードが旧形式を
読んでいたため壊れた（ADR-0010 V-2 の「AWS 側に integration が存在しないドリフト」とも整合する）。

**修正**: `list.mjs` / `retrieve.mjs` / `delete.mjs` / `slack.mjs` の 4 Lambda を AWS_PROXY の
イベント形式に対応させた（旧形式は後方互換のフォールバックとして残す）:

| 旧（マッピングテンプレート形式） | 新（AWS_PROXY 形式） |
|---|---|
| `event.context.email` | `event.requestContext.authorizer.claims.email`（または `.authorizer.email`・`event.context.email` の順にフォールバック） |
| `event.params.path.messageId` | `event.pathParameters.messageId` |
| `event.params.querystring.k` | `event.queryStringParameters.k` |

合成イベントでの直接 invoke により 200 + DynamoDB Query 成功を確認済み。

**追修正（同日）: 実レスポンスの CORS ヘッダ欠如**: 上記修正後、ブラウザで **CORS エラー** が発生。
原因は実メソッド（OPTIONS 以外）のレスポンスに `Access-Control-Allow-Origin` が付いていなかったこと。
旧デプロイのスナップショットには CORS ヘッダ付きのメソッド / 統合レスポンス設定があったが、
Terraform 管理下にはなく（ドリフト）、新デプロイで失われた。401 等のゲートウェイレスポンスには
元々 CORS ヘッダ（`*`）があったため、エラー時だけ CORS が通る状態だった。

**修正**: 実メソッドの CORS は Lambda 側で付与する方式に変更した（AWS_PROXY の `headers` 出力は
APIGW が透過的に転送する）。`common_environment` に `CORS_ALLOW_ORIGIN = var.cors_allow_origin` を追加し、
`list.mjs` / `retrieve.mjs` / `delete.mjs` / `slack.mjs` の全レスポンスに
`Access-Control-Allow-Origin: <cors_allow_origin>` を含める（未設定時はヘッダなし）。
OPTIONS プリフライトは従来どおり APIGW（MOCK 統合）が処理。
直接 invoke で `headers` 付き 200 を確認済み。

**追修正2（同日）: `{statusCode, body}` エンベロープの復元**: CORS 解消後、フロントで
`SyntaxError: "undefined" is not valid JSON`（`JSON.parse(responseData.body)` の `body` が undefined）。
原因は旧デプロイでは Lambda の戻り値 `{statusCode, body}` 自体が HTTP レスポンスボディとして
返っていた（マッピングテンプレート）のに対し、AWS_PROXY では `body` が直接 HTTP ボディになるため、
フロントの `JSON.parse(response.body)` が読めなくなったこと。

**修正**: 4 Lambda のレスポンスで、HTTP ボディ内に旧契約のエンベロープ
`{statusCode, body: JSON.stringify(payload)}` を入れ直す方式とした（`envelope()` ヘルパー）。
あわせて `Content-Type: application/json` を明示（Angular HttpClient はこの Content-Type のとき
のみボディを自動パースする）。フロント側の変更は不要で、ドキュメント化された API 契約
（`{ statusCode, body: JSON.stringify(...) }` + `JSON.parse(response.body)`）を維持できる。
直接 invoke で `body: "{\"statusCode\":200,\"body\":\"{...}\"}"` の二重エンベロープを確認済み。

**将来の選択肢**: AWS_PROXY の標準セマンティクス（HTTP ステータス/ボディをそのまま使う）へ
寄せる場合は、フロントの `JSON.parse(response.body)` を直接レスポンス利用に変更する方が簡潔
（Phase 3 の SettingsService は現契約に合わせた）。判断は D-8（今後の課題）で再検討する。

**追修正3（同日）: retrieve / delete の not-found ガード**: 存在しない messageId で
`retrieveEmail()` が `undefined` を返り、後続の `email.user !== user` 判定が TypeError（→ 502）
になる既存不具合があった（旧デプロイ時代から潜在）。`if (!email)` のガードを追加し、
`Email not found.` エラーを返すよう修正した（直接 invoke で確認済み）。

**教訓**: D-5 の「`event.context.email` からユーザーを特定する」は旧デプロイ前提の記述であり、
AWS_PROXY + Cognito Authorizer 構成では `requestContext.authorizer` 配下を参照すること。
また、CORS は「OPTIONS プリフライト」だけでなく「実レスポンスの ACAO ヘッダ」の両方が必要。
今後、デプロイの再作成を伴う変更では既存 API の E2E 確認（ブラウザ込み）を必ず実施する。

### Phase 3: 設定画面 UI（フロント）

- [x] **T-12. `SettingsService`**（`services/settings/settings.service.ts`）:
      `getSlack$` / `putSlack$` / `deleteSlack$` / `testSlack$`。EmailService に倣い
      `environment.api.url` + `JSON.parse(response.body)` + `onSignOut$` でリセットするパターンを踏襲。
      （2026-12-30 実施済み。キャッシュ（`slack`）+ `reset()` を EmailService と同じ構成にした）
- [x] **T-13. `SettingsComponent` 本体**: 「Slack 通知」カード（`mat-card`）。
      - 状態表示: 連携済み（teamName + 送信先 + マスク済みトークン）/ 未連携
      - フォーム（reactive form・既存 signin 等と同 style）: Bot Token（password 入力）/
        送信先ラジオ（DM | チャンネル）/ 送信先 ID
      - アクション: 保存（PUT）/ テスト通知（POST test）/ 連携解除（DELETE・確認ダイアログ付き）
      - エラーは snackbar で表示（`invalid_auth` / `channel_not_found` 等はマニュアルへの誘導を添える）
      （2026-12-30 実施済み。**実装判断**:
      ① 確認ダイアログは MatDialog ではなくインライン確認（`confirmingDelete` フラグ + 確認 UI）。
      ② エラー snackbar は「マニュアルを開く」アクションボタン付き（押下で `/help/slack` へ遷移）。
      ③ Lambda の `{statusCode, body: JSON.stringify({message})}` エンベロープから
      `HttpErrorResponse.error.body` をパースして message を表示。
      ④ 保存成功時はトークン入力欄を空にする（マスクのみで再取得不可のため）。
      ⑤ Material 22 のラジオは `mat-radio-button`（`mat-radio` は不明要素エラーになった）。
      `ng test` 29/29 成功・`ng build` initial 958.95 kB（error budget 1mb 以下）を確認。
      **検証は front コンテナ内で完結**（`docker compose exec front npm test -- --watch=false --configuration ci`。
      ホストに Node をインストールしない方針。node_modules は Linux バイナリ前提のためホスト直実行は不可。
      front/README.md に手順を記載）
- [x] **T-14. メニューとの連携確認**: AppMenuComponent の「設定」「Slack 通知マニュアル」が
      それぞれのルートへ遷移すること（T-1 で実装済みなのでここでは E2E 確認）。
      （2026-12-30 コードレベルで確認: `toSettings()` → `/settings`・`toSlackManual()` → `/help/slack`、
      両ルートは `authGuard` 付きで登録済み。app-menu spec でメニュー項目の描画を確認済み。
      ブラウザでの E2E は T-16 / V-7 と together に実施）

### Phase 4: マニュアルページ

- [ ] **T-15. `SlackManualComponent` 本体**（D-7 アウトライン）: 静的 HTML テンプレート。
      manifest 例・member ID / チャンネル ID の取得手順・トラブルシュート表・セキュリティ注意を含む。
      モバイル幅（〜600px）で崩れないこと（ADR-0008 のレスポンシブ方針と揃える）。
      ページ内から「設定画面へ」のリンクを置く。

### Phase 5: 検証とドキュメント

- [ ] **T-16. エンドツーエンド検証**: 実 Slack ワークスペースで V-1〜V-8 を確認。
- [ ] **T-17. バンドルサイズ確認**: `ng build` の initial が 1mb error budget 以下（E-4 基準。
      MatMenu / MatDivider 追加は数 kB 規模と予想されるが実測で確認）。
- [ ] **T-18. ドキュメント更新**: 実装完了後に `adr/README.md` の 0011 状態を「採用」へ更新。
      必要に応じて `ARCHITECTURE.md` のアーキテクチャ図・Lambda 一覧・データストア節に
      settings テーブル / Slack 通知を追記。

## 検証すべき点

### V-1. トークン検証（auth.test）

- 有効なトークン → 保存成功し、設定画面にワークスペース名（teamName）が表示される。
- 無効 / 失効トークン → 400（`invalid_auth`）。**保存されない**。
- 別ワークスペースのトークン → そのワークスペース名が表示される（1 連携 = 1 ワークスペースの確認）。

### V-2. DM 通知のエンドツーエンド

- `destinationType=dm` + 自分の member ID → テスト通知・新規メール受信通知が App からの DM で届く。
- `conversations.open` は同一 member ID で再呼び出しすると既存会話を返す（DM が重複しない）。

### V-3. チャンネル通知のエンドツーエンド

- `destinationType=channel` + bot 参加済みチャンネル ID → チャンネルに投稿される。
- bot 未招待 → `not_in_channel` エラー（テスト通知ボタンで明確に表示される）。
- 不正なチャンネル ID → `channel_not_found`。

### V-4. 連携解除 / 再連携

- DELETE 後は新規メール受信で通知されない。設定画面は「未連携」表示になる。
- 同一トークンでの再 PUT（編集フロー）が成功する。

### V-5. 通知失敗がメール処理を壊さないこと（最重要）

- 無効トークン / Slack 側障害の状態でメールを送信 → **メールは正常配信**される（Web UI に表示）。
- SNS の再試行が起きない（handleReceiveSESMail が例外を投げない。CloudWatch Logs で確認）。
- 失敗は `console.error` でログに残る。

### V-6. API の認可と分離

- Cognito トークンなし → 401（Authorizer）。
- ユーザー A のトークンで B の設定を読めない・書けない（PK=user 分離。設計上 cross-access は不可）。
- GET レスポンスに**完全な botToken が含まれない**（マスクのみ）。

### V-7. フロントのリグレッション

- メニューが開き、各項目の遷移・サインアウト（`/` へ戻る）が動作する。
  `onSignOut$` 購読側（EmailService.reset 等）が従来どおり機能する。
- `ng test` 全成功（email-list spec 更新済み・signout spec 削除済み）。
- 設定画面 / マニュアルページがモバイル幅で正しく表示される。

### V-8. マニュアルページの正確性

- マニュアルの手順だけ（事前知識なし）で連携を完了できること（実装者以外による実測を推奨）。
- Slack UI の名称・手順が現在の Slack と一致していること（Slack 側 UI 変更時の再確認項目）。

## リスクと留意点

| リスク | 影響 | 対策 |
|---|---|---|
| Bot Token の漏えい（DynamoDB 保管） | 第三者が App としてワークスペースに投稿できる | API マスク / IAM 最小権限 / SSE at-rest。ユーザーは Slack 側アンインストールで取り消し可（マニュアル記載）。KMS は将来課題（D-8） |
| 通知送信の失敗が SNS 再試行を引き起こす | メール処理の重複 + 通知重複 | **例外を投げない**（D-3）。ログのみ。リトライキューは将来課題 |
| ワークスペース側でアプリ作成 / bot DM が制限されている | ユーザーが連携を完了できない | マニュアルに「管理者への相談」を記載。失敗時に実行可能なエラーメッセージを表示 |
| member ID の取得が難しい（ワークスペース設定依存） | DM 設定のつまずき | マニュアルに代替手順（チャンネル方式 / 管理者依頼）を記載。会話ピッカーは将来課題 |
| Slack API のレート制限 / 障害 | 通知の遅延・失敗 | best effort + ログ。メール volume は低くリスク小。リトライキューは将来課題 |
| apigateway.tf の `request_parameters` 三項演算分岐 | 新メソッドに `path.messageId=true` が誤適用され 400 | T-8 でメソッド別マップへリファクタ（⚠️ D-5） |
| バンドルサイズ増加（MatMenu 等） | 1mb error budget への接近 | 現状 ~106kB 余裕。T-17 で実測確認（MatMenu は数 kB） |
| Slack UI / 仕様の変更 | マニュアルの陳腐化・API 挙動変化 | マニュアルに確認日（2026-12-29）を明記。V-8 で再検証項目とする |
| SNS バッチ再試行による通知重複（既存のメール重複と同種） | 同一メールの通知が複数回 | MVP では許容（既存動作と同じクラス）。冪等化は将来課題 |

## 完了条件（Definition of Done）

- [ ] ログイン後にメニューが表示され、サインアウトがメニュー内に行え、設定 / マニュアルへ遷移できる
- [ ] `/settings` で Slack 連携の入力・編集・解除ができ、テスト通知を送れる
- [ ] DM / チャンネル両方の送信先で通知が届く（V-2 / V-3）
- [ ] 新規メール受信時に自動通知される（連携済みの場合）（V-2 / V-3）
- [ ] 通知失敗がメール配信に影響しない（V-5）
- [ ] `/help/slack` の手順だけで連携を完了できる（V-8）
- [ ] `terraform plan` / `apply` が成功し、既存リソースに意図しない差分がない（T-11）
- [ ] `ng test` 全成功 / バンドル 1mb 以下（T-4 / T-17）
- [ ] `adr/README.md`・（必要なら）`ARCHITECTURE.md` が更新され、本書の状態が「採用」になる（T-18）

## 参照

- [ADR-0006](./0006-front-auth-gaps.md): フロントエンドの認証実装と制約（signout フロー・authGuard）
- [ADR-0008](./0008-ui-redesign.md): UI 刷新（ツールバー構成・signout ボタン・Material Icons の利用範囲）
- [ADR-0009](./0009-open-issues.md): 未解決事項（E-4 バンドルサイズ基準）
- [ADR-0010](./0010-terraform-s3-backend.md): Terraform 運用（AWS_PROFILE 3 点セット。T-11 が従う）
- Slack API ドキュメント（2026-12-29 確認）:
  - [Sending messages using incoming webhooks](https://api.slack.com/messaging/webhooks)
  - [chat.postMessage](https://api.slack.com/methods/chat.postMessage)
  - [conversations.open](https://api.slack.com/methods/conversations.open)
  - [auth.test](https://api.slack.com/methods/auth.test)
  - [Installing via OAuth authorization code flow](https://api.slack.com/authentication/oauth-v2)