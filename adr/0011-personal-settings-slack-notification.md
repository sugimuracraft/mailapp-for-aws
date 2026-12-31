# ADR: 個人設定（メニュー）と Slack 通知機能

- 日付: 2026-12-29
- 状態: **採用（Phase 1〜5 実施済み・T-16 E2E 実測完了・2026-12-30。2026-12-31 改訂（レビュー後修正）+ apply 後再検証 完了）**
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

> **トークン種別の制限（2026-12-31 レビュー後修正）**: 保存時に **Bot Token（`xoxb-`）のみ**を受け付ける。
> User Token（`xoxp-`）は `auth.test` の検証を通過してしまう（チーム情報を返すため）で、
> 通知が利用者本人の権限・スコープで投稿される（意図しない権限での投稿リスク）ため明示的に拒否する。
> App-level Token（`xapp-`）はチーム情報を持たないが、同様に入口で拒否する。
> より良い権限モデルは OAuth v2（方式 C・D-8 の将来課題）だが、MVP では Bot Token 限定を維持する。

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

#### システム側: 新規メール受信時（2026-12-31 改訂: S3 トリガーの別 Lambda に分離）

> ⚠️ 当初実装は `handleReceiveSESMail`（SNS トリガー）の内で通知を送っていたが、
> レビュー指摘（Slack の応答遅延によるメール配送中断の恐れ）を受け、
> S3 イベントをトリガーにする別 Lambda へ分離した（「レビュー後修正」節参照）。

```
SES → SNS → handleReceiveSESMail
  moveToUsers(): S3 コピー（users/<user>/new/<messageId>）+ DynamoDB Put（既存処理のみ）
       │
       └─▶ [改訂] S3 イベント通知（users/ プレフィックス・ObjectCreated）
              → SlackNotify Lambda（<project>-SlackNotify）:
                 1. users/<user>/new/ 形式のキーのみ処理（read/ 以下等はスキップ）
                 2. GetItem settings(user) → 設定なし / 無効 → スキップ
                 3. mail テーブルを messageId で Query しメタデータ取得
                    （S3 イベントと Put の競合に備え 1 秒間隔・最大 4 回リトライ）
                 4. 有効 → 通知を送信（best effort）:
                      destinationType=dm      → conversations.open(users=destinationId) → chat.postMessage(D...)
                      destinationType=channel → chat.postMessage(C.../G...)
                      本文: 送信者 / 件名 / 受信日時 + Web アプリへのリンク（/emails/<messageId>）
```

**失敗時の扱い（最重要）**: 通知送信は try/catch + タイムアウト（~5 秒、AbortController）で包み、
**例外を絶対に外に出さない**。
理由: SlackNotify の失敗は通知の欠落・重複にとどまり、メール配信には影響しない
（S3 イベント発火時点でメール処理は完了している）。Slack 側の失敗（トークン失効・チャンネル削除・
レート制限等）は `console.error` でログのみに留め、メール配信の成功・失敗に影響させない。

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
  - ~~`ses_lambda` ロール: settings テーブルへの `dynamodb:GetItem`~~ → **2026-12-31 改訂で削除**
    （通知は SlackNotify Lambda が担当。settings テーブルへのアクセスは dedicated の `notify_lambda` ロール
    （mail テーブル Query + GSI インデックス ARN + settings GetItem の最小権限。GSI はレビュー後修正5 で追加）
    と `api_lambda` のみ）。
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
- **エスケープ（2026-12-31 改訂）**: `from` / `subject` は信頼できない入力であり、外部の送信者が
  件名でチャンネル全体へのメンション（`<!channel>` / `<!everyone>`）や偽装リンク
  （`<http://...|Google>`）を挿入できる。メッセージへの埋め込み前に以下を適用する:
  - 制御文字 / 改行の除去（メッセージ構造の破壊を防ぐ）
  - `&` `<` `>` → `&amp;` `&lt;` `&gt;`（Slack 公式エスケープ。リンク・特殊メンションの解釈を無効化）
  - `@` の直後にゼロ幅スペース（U+200B）を挿入し、`@channel` / `@here` / `@user` が
    メンションとして解釈されるのを防ぐ（表示は変わらない）
  - 件名の切り詰め（~100 文字）は**エスケープ前**に行う（エスケープ後に切ると実体文字参照を途中で切るため）。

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

manifest 例（ページに記載する。2026-12-30 修正: `features.bot_user` を追加。
bot スコープ（`oauth_config.scopes.bot`）を宣言する際に bot user 定義が必須で、
欠如すると Slack が `OAuth requires bot_user` で拒否する（V-8 で実測）。
公式スキーマ: https://docs.slack.dev/reference/app-manifest）:

```json
{
  "display_information": { "name": "Example Mail" },
  "features": {
    "bot_user": { "display_name": "Example Mail", "always_online": true }
  },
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
      （2026-12-30 実施済み。実テーブル名: `example-mailMailService-settings`）
- [x] **T-6. `lambda-functions/api/settings/slack.mjs`**: GET / PUT / DELETE / test の httpMethod ルーティング（D-5）。
      - PUT: `auth.test` 検証 → 保存。GET: マスク + 状態返却。DELETE: item 削除。test: テストメッセージ送信。
      - Slack API は Node.js 20 組み込み `fetch` で呼ぶ（追加依存なし・AWS SDK v3 と同じ「runtime 組み込み」方針）。
      - タイムアウトは AbortController（~5 秒）。
      （2026-12-30 実施済み。ルーティングは `event.resource`（ステージ名なし）+ `httpMethod` で判定。
      当初は `event.resourcePath` と書いたが、実イベントのトップレベルに存在しないフィールドだったため
      2026-12-30 に修正 —「Phase 5 実施時の修正: Slack 設定の保存が 404」参照）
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
      ブラウザでの E2E は T-16 / V-7 と together に実施済み・2026-12-30 完了）

### Phase 4: マニュアルページ

- [x] **T-15. `SlackManualComponent` 本体**（D-7 アウトライン）: 静的 HTML テンプレート。
      manifest 例・member ID / チャンネル ID の取得手順・トラブルシュート表・セキュリティ注意を含む。
      モバイル幅（〜600px）で崩れないこと（ADR-0008 のレスポンシブ方針と揃える）。
      ページ内から「設定画面へ」のリンクを置く。
      （2026-12-30 実施済み。**実装判断**:
      ① manifest 例はテンプレートへ直接書くと Angular 22 のテンプレートパーサが `{...}` を式と
      誤解釈し Parser Error（`Unexpected token ':'`）になるため、コンポーネントプロパティ
      `manifestExample` として保持し補間で描画する方式とした。
      ② トラブルシュート表は素の `<table>`（`min-width` + `overflow-x: auto` のラッパー）で、
      モバイル幅では横スクロール（ADR-0008 のメール一覧テーブルと同じ方針）。mat-table は不採用。
      ③ Slack UI の確認日（2026-12-29）を概要セクションに明記（リスク「マニュアルの陳腐化」への対策）。
      ④ `slack-manual.component.spec.ts` を新規作成（全セクション描画・manifest 例・
      トラブルシュート表・設定画面リンク・確認日のアサーション 6 件）。
      `ng test` 35/35 成功・`ng build` 成功（error budget 以内）を確認）

### Phase 5: 検証とドキュメント

- [x] **T-16. エンドツーエンド検証**: 実 Slack ワークスペースで V-1〜V-8 を確認。
      （2026-12-30 **完了・ユーザー実測**。経緯:
      ① 本番ログイン不具合の修正・再デプロイ（下記「Phase 5 実施時の修正」参照）。
      ② V-6 の API 認可を実測: トークンなし `GET /settings/slack` → **401**、OPTIONS プリフライト →
      **200 + CORS ヘッダ**（`access-control-allow-methods: GET,PUT,DELETE,POST,OPTIONS`・origin 反映）。
      ③ V-1 検証中にバックエンド不具合 2 件を発見・修正: ルーティングのフィールド名誤り（404）と
      App-level Token によるチーム情報欠如（502）（「Phase 5 実施時の修正」参照）。
      ④ V-1 の保存経路を実測: Bot Token（`xoxb-`）→ 保存成功
      （teamName・DynamoDB 実測）。App-level Token（`xapp-`）の場合は明示的な 400。
      ⑤ V-2〜V-5 / V-7 / V-8 をユーザー実機確認済み（2026-12-30）→ T-16 完了。
      ログインはメールアドレス（email alias 有効・実測済み）+ パスワード）
- [x] **T-17. バンドルサイズ確認**: `ng build` の initial が 1mb error budget 以下（E-4 基準。
      MatMenu / MatDivider 追加は数 kB 規模と予想されるが実測で確認）。
      （2026-12-30 実施済み。front コンテナ内 `npm run build` 実測: **initial 982.37 kB**
      （main 361.36 + polyfills 34.52 + styles 9.43 + 共通 chunk 577.06 kB）。
      **1mb error budget 以下 → 合格**。500kB 警告は T-13 時点（958.95 kB）から既知の警告で、
      増加分は slack-manual / settings 追加分。anyComponentStyle は slack-manual.component.scss のみ
      2.57 kB で 2kB 警告（許容・メール一覧テーブル等の既存警告と同クラス））
- [x] **T-18. ドキュメント更新**: 実装完了後に `adr/README.md` の 0011 状態を「採用」へ更新。
      必要に応じて `ARCHITECTURE.md` のアーキテクチャ図・Lambda 一覧・データストア節に
      settings テーブル / Slack 通知を追記。
      （2026-12-30 実施済み。`adr/README.md`: 0011 状態「採用」+ 作業状況更新。
      `ARCHITECTURE.md`: アーキテクチャ図（Slack 通知分岐・settings API / テーブル）、
      Lambda 一覧（SettingsSlack 追加・handleReceiveSESMail の通知説明・AWS_PROXY 形式への更新）、
      データストア（settings テーブル節）、環境変数、セキュリティモデル、API 一覧（/settings/slack 4 メソッド）を更新）

#### Phase 5 実施時の修正（2026-12-30）: 本番ログイン不能（Cognito 400）の修正

T-16 の準備として本番（https://mailapp.example-mail.net/）でサインインを試みると、
`InitiateAuth`（`USER_SRP_AUTH` / `PASSWORD_VERIFIER`）が **400 Bad Request** になりログイン不能だった。

**原因**: 本番デプロイ済みビルド（`dist/core/browser`・2026-12-29 17:05 UTC upload）が
**別環境の Cognito 設定を含めていた**。

- `angular.json` の production ビルドは `environment.production.ts` へ fileReplacements するが、
  そのファイルに別環境の値が残っていた
- AWS 側実測で確認: ClientId `<old-client-id>` は example-mail プール `<user-pool-id>` に**存在しない**
- ユーザーはそのプールに存在しないため、`PASSWORD_VERIFIER` も 400（Incorrect username or password）

**修正**:

1. 適した環境変数ファイルを environment.production.ts として配置
2. front コンテナ内で `npm test`（**35/35 成功**）+ `npm run build` を再実行。
   dist に example-mail 値のみ含まれることを grep で確認（旧値 0 hit）
3. `aws s3 sync dist/core/browser s3://mailapp.example-mail.net/` + CloudFront 無効化（`/*`）で再デプロイ
4. 本番検証: index.html が新ビルド（`main-CP6GQDTG.js`）を参照・
   `chunk-C6JDRRJN.js` に新 ClientId のみ（旧 ClientId 0 hit）・
   正しい ClientId での `InitiateAuth USER_SRP_AUTH` が 400 ではなくチャレンジ返却を確認

**教訓**: `environment.production.ts` は gitignore 対象のため、デプロイ前に
**「dist に埋め込まれた Cognito / API 値が対象環境のものか」を grep で確認する**ことを
フロント再デプロイ手順に組み込むこと（環境バリアントの取り違えはビルド成功するため検知できない）。

#### Phase 5 実施時の修正（2026-12-30）: マニュアルの manifest 例が Slack に拒否される（V-8 で発見）

ユーザー実測（V-8）で、D-7 の manifest 例を Slack の作成フローに貼り付けたところ
**`OAuth requires bot_user`** エラーでアプリ作成が拒否された。

**原因**: manifest 例に `features.bot_user` が欠けていた。公式スキーマ
（[App manifest reference](https://docs.slack.dev/reference/app-manifest)・2026-12-30 確認）では、
`oauth_config.scopes.bot` を宣言する際は `features.bot_user` の定義が要求される
（`display_name`: bot_user 包含時に必須・最大 80 文字。`always_online`: 任意の boolean）。

**修正**: manifest 例に以下を追加し、マニュアルページ（手順 1 の caption に
エラー時の説明も追記）・本書 D-7・spec アサーションを更新。

```json
"features": {
  "bot_user": { "display_name": "Example Mail", "always_online": true }
}
```

**教訓**: D-7 の manifest 例は「2026-12-29 に公式ドキュメントで確認済み」としたものの、
実際の Slack 作成フローでの検証（V-8）で初めて弾かれた。**マニュアル記載の設定は
「文書面上的な確認」だけでなく「実フローでの作成成功」までを検証に含めること**。

#### Phase 5 実施時の修正（2026-12-30）: Slack 設定の保存が 404（V-1 で発見）— ルーティングのフィールド名誤り

ユーザー実測で Slack 設定の保存（PUT `/settings/slack`）が **404 `Not found.`** となった。
CloudWatch Logs には `unknown route: PUT undefined` が出ており、実 APIGW イベントの
`event.resourcePath` が **undefined** で全ルートが default 分岐に落ちていた。

**原因**: API Gateway REST プロキシイベントのトップレベルでパスを表すフィールドは
**`event.resource`**（ステージ名を含まないリソースパスパターン）。`resourcePath` は
トップレベルには存在せず（`requestContext.resourcePath` にネストのみ）、T-6 のルーティングは
実在しないフィールド名 `event.resourcePath` で書かれていた。Phase 2 以降の検証が
**合成イベント**（検証者が想定フィールドを自分で書く）のみで、認証付き E2E（V-1）が
未実施だったため検出できなかった。

**特定方法**: `aws apigateway test-invoke-method` の実行ログにある
**「Endpoint request body after transformations」**（APIGW が Lambda へ送る実イベントボディそのもの）
を確認し、実際の構造（トップレベルに `resource` / `path` / `httpMethod`、`resourcePath` は
`requestContext` 配下）を確定した。

**修正**: `slack.mjs` のルーティングを `event.resource ?? event.requestContext?.resourcePath` に変更。
`update-function-code` で直接デプロイ後、`terraform apply` で state を整合
（plan: 1 change = 該当 Lambda の source_code_hash のみ）。実イベント構造を模した合成イベントで
4 ルートすべてを検証（GET → 200 `{configured:false}` / PUT 必須フィールド欠落 → 400 required /
POST test → 400 not configured / DELETE → 200）。他 3 Lambda（list / retrieve / delete）は
このフィールドを使っていないため影響なし。

**教訓**: **合成イベント検証は「実イベントに存在しないフィールド名の誤り」を検出できない**
（検証者が想定したフィールドを自分で書いてしまう）。APIGW 統合は
`test-invoke-method` の実行ログ（実イベントボディが見える）での確認か、
認証付き E2E をタスク完了条件に含めること。

#### Phase 5 実施時の修正（2026-12-30）: Slack 設定の保存が 502 — App-level Token によるチーム情報欠如（V-1 で発見）

404 修正後、ユーザー実測の保存（PUT）が **502** となった。CloudWatch Logs に
`Invoke Error: "Pass options.removeUndefinedValues=true..."` — **DynamoDB へ書き込む Item に
`undefined` 値が含まれ**、DocumentClient のマーシャリングが例外（未処理 → APIGW 502）。

**原因**: `handlePut` の `slack` オブジェクトで undefined になり得るのは
`teamId: auth.team_id` / `teamName: auth.team` のみ。診断ログ（本修正と同時に追加）により、
ユーザーが最初に貼り付けたトークンの `auth.test` レスポンスが
**`{ok: true, app_name, app_id}`（チーム情報なし）** だったことが判明 — つまり
**App-level Token（`xapp-`）** であった。App-level トークンはワークスペースに属さないため、
`auth.test` は ok を返すものの team_id / team を含まない。ユーザーが **Bot Token（`xoxb-`）**
に切り替えたところ保存成功。

**修正**: `handlePut` に以下を追加。
① auth.test レスポンスのログ出力（診断用・トークンは含まない）、
② チーム情報欠如時はマーシャリング例外ではなく明示的な **400**
（`Slack auth.test did not return workspace info.`）を返す、
③ PutCommand を try/catch で包み **500 + メッセージ** 化（書き込み失敗が不明瞭な 502 にならない）。
`update-function-code` + `terraform apply`（state 整合）でデプロイ。
検証: 不正トークン → 400 `invalid_auth`、GET → 200。

**教訓**: `auth.test` の `ok: true` は**ワークスペース情報の存在を保証しない** —
トークン種別（Bot / App-level / user）でレスポンス形が変わる。外部 API のレスポンスは
`ok` フラグだけでなく**利用する必須フィールドの存在使用前検証**すること。
また、未処理例外を明示的エラー + ログ化しておけば、原因は再試行 1 回で特定できた。

#### レビュー後修正（2026-12-31）: ADR-0011 へのレビュー指摘への対応

commit 8a254ba に対して外部レビュー（深刻度: 中程度）がなされた。各指摘への対応:

| 指摘 | 判断 | 対応 |
|---|---|---|
| 本番インフラと秘密情報の変更 | リスクを承知で許容（検証十分） | 変更なし |
| 通知遅延によるメール処理の中断 | **アーキテクチャ修正** | 通知を S3 `users/*/new/` 配置トリガーの別 Lambda（`SlackNotify`）に分離（D-3 改訂） |
| 件名による Slack 記法の挿入 | **修正** | `from` / `subject` のエスケープ（D-6 改訂）: 制御文字除去 + `&` `<` `>` エスケープ + `@` 直後ゼロ幅スペース |
| Bot Token 以外の保存 | **修正** | 保存時に `xoxb-` prefix を強制（D-2 改訂）。User Token（`xoxp-`）は `auth.test` を通過し利用者本人の権限で投稿されてしまう実問題があった |

**変更内容**:

1. **新 Lambda `<project>-SlackNotify`**（`lambda-functions/slack-notify/index.mjs`）:
   メールバケットの S3 イベント通知（`users/` プレフィックス・ObjectCreated）でトリガー。
   `users/<user>/new/<messageId>` 形式のキーのみ処理し、settings が有効なら通知を送る。
   S3 イベントは CopyObject 直後に発火し DynamoDB Put はその後になるため競合があり、
   messageId でのリトライ探索（1 秒間隔・最大 4 回）でメタデータを取得する。best effort（例外を投げない）。
2. **`handle-receive-ses-mail/index.mjs`**: 通知コード（slackApi / notifySlack / 残り時間バジェット）を全削除。
   「Slack の遅延 → SNS 再試行 → メール処理重複」のリスクが構造的に消滅した。
3. **`api/settings/slack.mjs`**: `xoxb-` prefix 以外は 400 で拒否（`xoxp-` / `xapp-` 含む）。
4. **infra**: `aws_s3_bucket_notification.mail`（filter_prefix=`users/`）+
   `aws_lambda_permission.s3_invoke_slack_notify` + dedicated ロール `notify_lambda`
   （最小権限: mail テーブル Query + settings GetItem のみ・S3 アクセス不要）+
   `lambda_timeout_notify`（既定 30 秒）。ses_lambda ロールの settings GetItem statement を削除。
   S3 フィルタルールではパス途中の `new` を表現できないため、`read/` 以下のイベントは
   Lambda 側でスキップする（retrieve の既読化移動でも発火するが無害）。
5. **検証**: 3 Lambda の `node --check`（front コンテナ内）成功・`terraform validate` 成功。
   ✅ デプロイ後の E2E 再検証は完了済み（2026-12-31・ユーザー実測、「検証すべき点」参照）:
   **V-1**（`xoxp-` の 400 拒否）/ **V-2 / V-3**（SlackNotify 経路での通知配信）/
   **V-5**（新アーキテクチャでの失敗分離）/ **V-9**（`read/` 移動時のスキップ等の S3 トリガー挙動）。

**教訓**: 外部入力（件名・送信者）を第三者サービスのメッセージ形式に埋め込む際は、
その形式の記法（Slack の場合は mrkdwn）のエスケープ / 無効化を必ず検討すること。
また「短いタイムアウトのバッチ関数内でのインライン実行」は、付随処理（通知等）の遅延を
本体処理と結合させやすい。イベントトリガーによる分離で構造的に切り離せるか検討する。

#### レビュー後修正2（2026-12-31）: API エラー応答から内部例外詳細を除く

レビューで「保存失敗時の応答に DynamoDB の `e.message`（テーブル名 / IAM ARN を含み得る）を
そのまま返している」ことを指摘された（分離プローブで実測確認済み）。

**修正**（`api/settings/slack.mjs`）:

1. `handlePut` の 500: `Failed to save settings. (${e.message})` →
   **固定メッセージのみ**（`Failed to save settings. (please retry later)`）。
   詳細は従来どおり `console.error` でサーバー側（CloudWatch Logs）にのみ記録する。
2. `handleTest` の 400: `(${e.message})` を**Slack エラーコード（小文字 snake_case・
   例: `channel_not_found` / `not_in_channel`）のみ透過**に変更。
   V-3 で意図している「Slack 側エラーの明確な表示」UX は維持しつつ、
   それ以外の例外詳細（ネットワーク例外等）は応答へ含めない。

`slack-notify/index.mjs` の `console.error` はログのみで HTTP 応答を持たないため対象外。
フロント（`settings.component.ts` の `showError`）は message をそのまま snackbar 表示する
ため、固定メッセージへの変更で互換性は保たれる。

**学習事項**: 内部例外の詳細は応答へ返さず、サーバー側だけに記録する。
API のエラーレスポンスには固定メッセージ（または公開 API のエラーコードという
意図的に透過させる許可リスト）のみを使う。

#### レビュー後修正3（2026-12-31）: 設定画面の競合ガード（初回取得待ち・保存/解除の相互排除）

レビューで設定画面（`settings.component.ts` / `.html`）の 2 つの競合を指摘された。
いずれもソース抽出した限定プローブで再現確認済み（実際の保存は取り消されず、再読み込みで表示回復）。

1. **初回取得が完了するまで保存を開始しない**:
   初回 GET の待機中もフォームが有効なら保存できたため、PUT 成功後に古い
   `{configured:false}` が到着すると保存済みの表示が未連携に上書きされ、
   テスト通知ボタンが消える。
   → `saveSlack()` に `!this.loaded` ガードを追加し、保存ボタンの無効条件にも
   `!loaded` を追加。取得失敗時は既存処理（error ハンドラ）が `loaded = true`
   にするため、その後の保存は可能。
2. **保存と解除を相互に禁止する**:
   保存中でも解除が許可されていたため、解除成功後に待機中の保存が完了すると
   削除した設定が再作成され、連携がユーザーの意図に反して有効になる。
   → `saveSlack()` に `this.deleting`、`deleteSlack()` に `this.saving` を追加。
   対応するボタン（保存 / 連携解除トリガー / 確認画面の「解除する」）の無効条件も
   同期させた（「キャンセル」は安全操作のため `deleting` のみで従来どおり）。

**検証**: `settings.component.spec.ts` に競合ガードのテストを 5 件追加
（モック `SettingsService` + 制御可能な Subject: 初回取得完了前の保存ボタン無効 /
PUT 未送信・完了後は送信 / 保存中の解除ブロック / 解除中の保存ブロック /
保存中の「連携解除」ボタン無効）。`ng test` **40/40 成功**（front コンテナ内実測）。

**学習事項**: 「非同期の初回取得」と「ユーザー操作による更新」が並行する画面では、
取得完了前の更新操作をブロックする（または応答の新旧を判定する）ガードが必要。
また、同じリソースに対する「作成/更新」と「削除」は相互排除し、待機中の操作が
他方の結果を覆さないようにする（Last-write-wins の暗黙的な順序付けを避ける）。

#### レビュー後修正4（2026-12-31）: 設定の取得失敗を「未連携」と区別し再取得操作を用意

レビューで、連携済みユーザーの初回 GET が失敗すると `slackSettings` が null のまま
`loaded = true` となり、テンプレートが「未連携です」を表示して連携解除・テスト通知
ボタンを非表示になることが指摘された。実際の Slack 連携は解除されていないため、
未連携と誤認させるとユーザーが実態を誤判断する。

→ `loadFailed` フラグを追加し、取得失敗を独立した状態として扱う:
1. **独立状態の表示**: GET エラー時に `loadFailed = true` とし、「Slack 連携の状態を
   取得できませんでした。実際の連携は解除されておらず、現在の状態は不明です」を
   表示する（「未連携です」は出さない）。
2. **再取得操作**: GET の購読を `loadSlackSettings()` に抽出し、[再取得] ボタンから
   再利用する。再取得中は未ロード扱い（`loaded = false`）として完了まで保存をブロック —
   修正3 と同種（古い GET が PUT 結果を上書き）の競合を防ぐ。`retryLoad()` は
   `saving || deleting` をガードする（保存/解除中の再取得は no-op）。
3. **従来動作の維持**: 取得失敗後も `loaded = true` のため保存は可能（保存で未知の
   状態を上書きできる）。再取得成功・失敗後の保存成功時は `handleSettingsLoaded` が
   `loadFailed` をクリアする。

**検証**: `settings.component.spec.ts` にテストを 7 件追加（独立状態の表示 /
再取得での復旧 / 再取得失敗時の失敗状態復帰 / 取得失敗後も保存可能 /
保存中の再取得ボタン無効 / 保存中・解除中の再取得 no-op）。`ng test` **47/47 成功**
（front コンテナ内実測）。なおモックは `getSlack$()` が呼び出しごとに新しい HTTP
observable を返す実態に合わせて、呼び出しごとに新しい Subject を作成する方式とした
（生の `Subject` は `error()` 後、後続の購読者に同期でエラーを届けるため）。

**学習事項**: 「取得の失敗」と「データの不存在（未連携）」は別の状態であり、
混同するとユーザーがシステムの実態を誤判断する。取得失敗にはエラー表示だけでなく
再取得操作を併設し、ページ全体をリロードしなくとも失敗状態から回復できるようにする。
またテストで observable をモックする際は、Subject のセマンティクス（終端状態が
後続購読にも共有される）と実際の HTTP observable（毎回新規）の差異に注意する。

#### レビュー後修正5（2026-12-31）: メタデータ検索を GSI messageId-index + LastEvaluatedKey ページングへ

レビューで SlackNotify の `findMailItem`（主キーテーブル Query: user +
FilterExpression messageId・`Limit: 5`）に次の欠陥が指摘された。**DynamoDB は Limit を
FilterExpression より先に適用する**ため、主キーテーブル（receivedAt 昇順）では古いメールを
5 件以上持つユーザーの場合、先頭ページ以降の新着が決して見つからない。しかもリトライは
LastEvaluatedKey を使わず同じ先頭ページを 4 回繰り返すだけのため、対象メールが保存済みでも
最終的に null を返し、通知処理は送信前に終了する。

→ **GSI `messageId-index`**（hash: messageId・projection ALL。retrieve / delete が既に使用）
経由の検索に変更した:
1. messageId で GSI を直接 Query → ユーザーのメール数に依存しない（通常は 1 クエリで完了）。
2. Message-ID は送信者が制御できるため同一 messageId に別ユーザーの item が混在し得る →
   `FilterExpression` で user を照合し、**LastEvaluatedKey でページングを尽くすまで継続**
   （messageId が一意な通常は 1 ページで完了する）。
3. S3 イベント / DynamoDB Put の競合へのリトライ（4 回 × 1 秒）は維持。コメントに
   GSI 伝播遅延への言及を追加した。
4. **IAM**: notify ロールの `MailTableRead` resources に `${mail.arn}/index/*` を追加
   （api-lambda ポリシーと同じ慣習。GSI の Query にはインデックス ARN が必要）。

**検証**: front コンテナ内の限定プローブ（公式仕様を模したモック DynamoDB:
Limit は Filter より先 / LastEvaluatedKey セマンティクス / receivedAt 昇順）で **13 チェック
全成功**: 旧実装でのバグ再現（6 件目が null）/ 新実装で 6 件目が見つかり GSI クエリ 1 回で
完了 / ユーザー間 messageId 衝突時の正しいユーザー照合 / ページをまたぐ検索（pageSize=2・
対象は最終ページ）/ 未検出時の無通知 + エラーログ / read/ スキップ。`node --check` と
`terraform validate` も成功。⚠️ プローブ自体は AWS 実環境での測定ではないが、apply 後の
実機再検証は実施済み（2026-12-31・V-9 参照）。

**学習事項**: DynamoDB の `Limit` は FilterExpression より**先に**適用される — Limit と
フィルターを組み合わせると、無関係なデータで検索範囲が切り詰められる罠がある。
LastEvaluatedKey でページングするか、フィルターが不要な設計（GSI）にする。また
「ページングなしのリトライ」は同じページを繰り返すだけで無効である。

## 検証すべき点

> 2026-12-30: V-1〜V-8 すべてユーザー実測による確認済み（T-16 完了）。
> 個別の実測詳細は各節のinline メモを参照。
>
> ✅ **2026-12-31 改訂（レビュー後修正: S3 トリガー分離 / `xoxb-` 限定 / エラー応答の固定化）の
> apply 後再検証: 完了（2026-12-31・ユーザー実測）**:
> - **V-1**: `xoxp-`（User Token）の 400 拒否 — 確認済み
> - **V-2 / V-3**: SlackNotify Lambda（S3 トリガー）経路での通知配信 — 確認済み
> - **V-5**: 新アーキテクチャでの失敗分離 — 確認済み
> - **V-9**: S3 トリガーの挙動・`read/` 移動時のスキップ・古いメール 5 件以上のユーザー
>   （レビュー後修正5）— 確認済み

### V-1. トークン検証（auth.test）

- 有効なトークン → 保存成功し、設定画面にワークスペース名（teamName）が表示される。
  （2026-12-30 実測済み: Bot Token で保存成功・teamName 表示・DynamoDB 実測）
- 無効 / 失効トークン → 400（`invalid_auth`）。**保存されない**。
  （実測済み: 不正トークン → 400 `invalid_auth`。さらに App-level Token（`xapp-`）の場合は
  400 `Slack auth.test did not return workspace info.` —「Phase 5 実施時の修正: 502」参照。
  ※ 2026-12-31 改訂後は prefix 検査が先のため、`xapp-` も下記の `xoxb-` 限定メッセージで拒否される）
- **User Token（`xoxp-`）→ 400 拒否（2026-12-31 改訂で追加・2026-12-31 実測済み）**:
  `Only Slack Bot Token (xoxb-...) is supported.` が返り、**保存されない**。
  prefix 検査は `auth.test` より前に行われる（D-2 改訂: 利用者本人の権限・スコープでの
  投稿を防止）。`xapp-` も同じ検査で拒否されること。
- 別ワークスペースのトークン → そのワークスペース名が表示される（1 連携 = 1 ワークスペースの確認）。

### V-2. DM 通知のエンドツーエンド

- `destinationType=dm` + 自分の member ID → テスト通知・新規メール受信通知が App からの DM で届く。
- `conversations.open` は同一 member ID で再呼び出しすると既存会話を返す（DM が重複しない）。
- ✅ **2026-12-31 改訂後・再検証済み（2026-12-31 実測）**: 新規メール受信通知は handleReceiveSESMail ではなく
  **SlackNotify Lambda（S3 トリガー）から送信される**。CloudWatch Logs の
  `<project>-SlackNotify` に `slack notification sent to <user> (<messageId>)` を確認。

### V-3. チャンネル通知のエンドツーエンド

- `destinationType=channel` + bot 参加済みチャンネル ID → チャンネルに投稿される。
- bot 未招待 → `not_in_channel` エラー（テスト通知ボタンで明確に表示される）。
- 不正なチャンネル ID → `channel_not_found`。
- ✅ **2026-12-31 改訂後・再検証済み（2026-12-31 実測）**: V-2 と同じく新規メール受信通知は
  SlackNotify Lambda 経路で再検証済み（テスト通知ボタンは SettingsSlack Lambda のまま）。

### V-4. 連携解除 / 再連携

- DELETE 後は新規メール受信で通知されない。設定画面は「未連携」表示になる。
- 同一トークンでの再 PUT（編集フロー）が成功する。

### V-5. 通知失敗がメール処理を壊さないこと（最重要）

- 無効トークン / Slack 側障害の状態でメールを送信 → **メールは正常配信**される（Web UI に表示）。
- SNS の再試行が起きない（handleReceiveSESMail が例外を投げない。CloudWatch Logs で確認）。
  （2026-12-31 改訂後は handleReceiveSESMail が Slack を一切呼ばないためこのリスクは
  構造的に消滅。改訂後のメール配信と handleReceiveSESMail のログ正常も再確認する）
- 失敗は `console.error` でログに残る。
  （2026-12-31 改訂後は **SlackNotify Lambda** の CloudWatch Logs を確認する。
  SlackNotify の失敗は通知の欠落・重複のみで、メール配信にも SNS 再試行にも影響しないこと）
- ✅ **2026-12-31 改訂後・再検証済み（2026-12-31 実測）**: 上記一連の失敗分離を新アーキテクチャ
  （S3 トリガー → SlackNotify）で再検証済み。

### V-6. API の認可と分離

- Cognito トークンなし → 401（Authorizer）。
  （2026-12-30 実測済み: トークンなし `GET https://mailapi.example-mail.net/settings/slack` → **401**
  `{"message":"Unauthorized"}`。OPTIONS プリフライト → 200 + CORS ヘッダ）
- ユーザー A のトークンで B の設定を読めない・書けない（PK=user 分離。設計上 cross-access は不可）。
- GET レスポンスに**完全な botToken が含まれない**（マスクのみ）。
  （2026-12-30 時点: 401 / CORS は実測済み。保存成功後の画面で teamName / マスク済みトークン
（`****末尾4文字`）を確認・ブラウザ実測。マスク契約の実測: PUT / GET レスポンスおよび
CloudWatch Logs のいずれにも完全トークンは出ない）

### V-7. フロントのリグレッション

- メニューが開き、各項目の遷移・サインアウト（`/` へ戻る）が動作する。
  `onSignOut$` 購読側（EmailService.reset 等）が従来どおり機能する。
- `ng test` 全成功（email-list spec 更新済み・signout spec 削除済み）。
- 設定画面 / マニュアルページがモバイル幅で正しく表示される。
- （2026-12-31 追加・レビュー後修正4）**取得失敗状態の表示**: 設定画面の GET が
  失敗したとき「未連携です」ではなく取得失敗の独立状態（実際の連携は解除されていない
 旨 + [再取得] ボタン）が表示され、[再取得] で連携済み表示に復帰すること
  （ng test では 7 件カバー済み。apply 後のブラウザ実測は任意項目）。

### V-8. マニュアルページの正確性

- マニュアルの手順だけ（事前知識なし）で連携を完了できること（実装者以外による実測を推奨）。
- Slack UI の名称・手順が現在の Slack と一致していること（Slack 側 UI 変更時の再確認項目）。
- （2026-12-30: ユーザー実測で手順 1〜3 + 保存の完走を確認（T-16 完了）。その過程で
  manifest 例の `OAuth requires bot_user` 不具合を発見・修正済み（「Phase 5 実施時の修正」参照）。
  また最初に App-level Token（`xapp-`）を貼り付けつまずき → 現在は明示的な 400 を返す
  （「Slack 設定の保存が 502」修正ログ参照）。Slack UI 変更時の再検証は恒常項目）

### V-9. S3 トリガーの挙動（2026-12-31 改訂の新規項目・2026-12-31 実測済み）

- **新規メール受信 → SlackNotify 経由で通知が届く**（V-2 / V-3 の配信経路。
  `<project>-SlackNotify` の CloudWatch Logs で送信ログを確認）。
- **古いメールを 5 件以上持つユーザーでも新着の通知が届く**（レビュー後修正5: メタデータ検索を
  GSI `messageId-index` + LastEvaluatedKey ページングに変更。旧実装は主キーテーブル Query の
  `Limit: 5` で 6 件目以降が見つからず通知欠落していた。既存メール 5 件以上のユーザーに新着を
  送信して確認する）。
- **既読化（retrieve による `read/` へのコピー）→ スキップ**: S3 イベントは発火するが、
  SlackNotify が `skip non-new-mail object` をログして**重複通知を送らない**。
  （既読化後にメール詳細を開き、Slack に通知が重複しないことを確認する）
- **メール削除 / ゴミ箱移動 → 通知されない**: `trash/` / `borrowing/` は
  `users/` filter_prefix に不一致のためイベントが発火しない。
- **未連携 / 無効のユーザー → 通知されない**: settings の GetItem でスキップされる
  （V-4 の DELETE 後もこの経路で確認する）。

## リスクと留意点

| リスク | 影響 | 対策 |
|---|---|---|
| Bot Token の漏えい（DynamoDB 保管） | 第三者が App としてワークスペースに投稿できる | API マスク / IAM 最小権限 / SSE at-rest。ユーザーは Slack 側アンインストールで取り消し可（マニュアル記載）。KMS は将来課題（D-8）。保存時に `xoxb-` 限定（User Token 等による意図しない権限での投稿を防止・2026-12-31） |
| 通知送信の失敗（Slack 側障害・遅延） | 通知の欠落・重複 | **S3 トリガーの別 Lambda に分離**（2026-12-31 改訂）: メール処理経路（SNS バッチ）に影響しない。best effort + ログのみ。リトライキューは将来課題 |
| S3 イベントと DynamoDB Put の競合（メタデータ未登録） | 通知を送れない | SlackNotify 側で messageId を 1 秒間隔・最大 4 回リトライ探索。見つからなければ断念してログ（メール配信には影響しない） |
| ワークスペース側でアプリ作成 / bot DM が制限されている | ユーザーが連携を完了できない | マニュアルに「管理者への相談」を記載。失敗時に実行可能なエラーメッセージを表示 |
| member ID の取得が難しい（ワークスペース設定依存） | DM 設定のつまずき | マニュアルに代替手順（チャンネル方式 / 管理者依頼）を記載。会話ピッカーは将来課題 |
| Slack API のレート制限 / 障害 | 通知の遅延・失敗 | best effort + ログ。メール volume は低くリスク小。リトライキューは将来課題 |
| apigateway.tf の `request_parameters` 三項演算分岐 | 新メソッドに `path.messageId=true` が誤適用され 400 | T-8 でメソッド別マップへリファクタ（⚠️ D-5） |
| バンドルサイズ増加（MatMenu 等） | 1mb error budget への接近 | 現状 ~106kB 余裕。T-17 で実測確認（MatMenu は数 kB） |
| Slack UI / 仕様の変更 | マニュアルの陳腐化・API 挙動変化 | マニュアルに確認日（2026-12-29）を明記。V-8 で再検証項目とする |
| S3 イベント通知の再試行による通知重複 | 同一メールの通知が複数回 | MVP では許容（既存動作と同じクラス）。冪等化は将来課題 |

## 完了条件（Definition of Done）

- [x] ログイン後にメニューが表示され、サインアウトがメニュー内に行え、設定 / マニュアルへ遷移できる
      （コード + unit test 実装済み・2026-12-30 の本番ログイン不具合修正でサインイン可能状態を復旧。ブラウザ実機確認完了（T-16））
- [x] `/settings` で Slack 連携の入力・編集・解除ができ、テスト通知を送れる
      （2026-12-30 実測完了・T-16）
- [x] DM / チャンネル両方の送信先で通知が届く（V-2 / V-3）
      （2026-12-30 実測完了・T-16）
- [x] 新規メール受信時に自動通知される（連携済みの場合）（V-2 / V-3）
      （2026-12-30 実測完了・T-16）
- [x] 通知失敗がメール配信に影響しない（V-5）
      （2026-12-30 実測完了・T-16）
- [x] `/help/slack` の手順だけで連携を完了できる（V-8）
      （2026-12-30 実測完了・T-16・実装者以外（ユーザー）による実機計測）
- [x] `terraform plan` / `apply` が成功し、既存リソースに意図しない差分がない（T-11）（2026-12-30 実施済み・最終 plan exit=0）
- [x] `ng test` 全成功 / バンドル 1mb 以下（T-4 / T-17）（2026-12-30 実測: **35/35 成功 / initial 982.37 kB**）
- [x] `adr/README.md`・（必要なら）`ARCHITECTURE.md` が更新され、本書の状態が「採用」になる（T-18）（2026-12-30 実施済み）
- [x] **2026-12-31 改訂（レビュー後修正）の apply 後再検証**: `terraform apply` + フロント再デプロイ後、
      V-1（`xoxp-` 拒否）/ V-2 / V-3（SlackNotify 経路の通知配信）/ V-5（失敗分離）/
      V-9（`read/` 移動時のスキップ等の S3 トリガー挙動）をユーザー実測で確認する
      （2026-12-31 実測完了・ユーザー実測。V-9 の「古いメール 5 件以上」項目（レビュー後修正5）を含む）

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