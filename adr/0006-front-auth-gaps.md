# ADR: フロントエンドの未実装機能と既知の不具合（調査記録）

- 日付: 2026-12-27
- 状態: **完了**（2026-12-27 に front/ 以下で実装・動作確認済み。4-d のみバックエンド変更を伴うため別 issue 化）

## 概要

フロントエンド（`front/core`、Angular 19 SPA）の機能ギャップをコード調査した記録。
報告された 4 件（signup / self-password reset / ログアウト後クリーンアップ / list 表示不整合）について、
原因の切り分けと是正方針を以下にまとめる。

### 制約

- `./front/` 以下のみ対象とする。
- front は `docker-compose.yml` のコンテナ `front` 内で動作確認すること (ホストから直接 npm コマンドなど実行不可)
- コンテナ `front` が起動している状態で、ホストからは localhost:14200 にアクセス可能

---

## 1. signup 周りのフローが未実装

### 現状

- `AuthService.signUp$()` は存在する（`services/auth/auth.service.ts:44`）が、
  **UI 側から呼び出されている箇所はゼロ**（grep で定義のみを確認）。
- signup / confirmation-code 入力用のコンポーネントもルートエントリも存在しない
  （`app.routes.ts` は `/`, `/renew-password`, `/emails`, `/emails/:id` の 4 ルートのみ）。
- `renew-password` は「管理者発行的ユーザーの初回ログイン時」フロー
  （SRP 認証応答の `newPasswordRequired` コールバック → `completeNewPasswordChallenge`）であり、
  self-service signup の確認フロー（`confirmRegistration`）とは別物。

### 制約: Cognito 側が self-signup を許可していない

`infra/cognito.tf:56-57`:

```hcl
admin_create_user_config {
  allow_admin_create_user_only = true
  ...
}
```

`allow_admin_create_user_only = true` のため、**Cognito は self-service SignUp API を拒否する**。
ユーザーは apply 後に CLI（`aws cognito-idp admin-create-user`）で作成する運用
（同ファイル末尾のコメント参照。Invite メッセージテンプレートも設定済み）。

### 対応方針（要決定）

| 案 | 内容 | 影響 |
|---|---|---|
| A. 現状維持（管理者発行的） | signup UI を作らない。`signUp$()` は削除して dead code を解消 | フロント変更のみ。インフラ不変 |
| B. self-signup を許可 | `allow_admin_create_user_only = false` に変更 + signup / confirmation-code 画面を実装 | **インフラ変更が必須**（Terraform 差分 → apply）。メール確認フロー・スパム対策も検討要 |

`email_configuration` は SES 経由（`mailmaster@<domain>`）で確認メール送信済みのため、
B を取れば確認メール基盤は使える。

方針

- A. を採用。

**実装内容（完了）**: `AuthService.signUp$()` および未使用の
`CognitoUserAttribute` / `ISignUpResult` import を削除（dead code 解消）。インフラ変更なし。

---

## 2. self-password reset が未実装

### 現状

- `AuthService` に forgotPassword 系のメソッドが**一切ない**。
  ライブラリ側は `forgotPassword()` / `confirmForgotPassword()` が利用可能
  （`amazon-cognito-identity-js` に実装あり、未使用）。
- サインイン画面（`signin.component.html`）に「パスワードを忘れた方」リンクがない。
- `/renew-password` は上記の通り管理者発行的初回設定専用で、self reset には使えない。

### インフラ側は準備済み

`infra/cognito.tf`:
- `account_recovery_setting`: `verified_email`（priority 1）設定済み → ForgotPassword フローが機能する状態
- password_policy の `temporary_password_validity_days = 7`、email_configuration（SES）も設定済み

### 対応方針

インフラ変更不要。フロントのみで実装可能:

1. `AuthService` に `forgotPassword$(username)` / `confirmForgotPassword$(username, code, newPassword)` を追加
2. 「パスワード再設定」画面（メール → 確認コード + 新パスワード入力、2 ステップ）を追加

**実装内容（完了）**:

1. `AuthService` に `forgotPassword$(username)` / `confirmForgotPassword$(username, code, newPassword)` を追加
   （ライブラリ側は `forgotPassword()` / `confirmPassword()` を使用）
2. 新規 `components/auth/forgot-password/`（2 ステップ画面: ①ユーザー名 → 確認コード送信、
   ②確認コード + 新パスワード → 確定）と `/forgot-password` ルートを追加
3. `signin.component.html` に「パスワードを忘れた方」リンクを追加

## 3. ログアウト後のクリーンアップが不完全（別アカウントで前ユーザーのメールが見える）

### 症状

アカウント A でサインアウト → アカウント B でサインインすると、
**A のメール一覧がそのまま表示される**。ブラウザーリロードで解消する。

### 原因（複数重なる）

#### 3-a. EmailService のキャッシュがサインアウト時にクリアされない（主原因）

`services/email/email.service.ts:36-51` の EmailService は `providedIn: 'root'`（シングルトン）で、
以下をインスタンス変数に保持する:

- `items`（取得済みメール一覧）
- `stored` / `hasNext` / `lastEvaluatedKey` / `count` / `totalCount`

`list$()` は `items` が非 null なら **API を呼ばずにキャッシュを返す**（`email.service.ts:53-56`）。

```typescript
list$(): Observable<Email[]> {
  if (this.items) {
    return of(this.items);   // ← キャッシュがあれば API を叩かない
  }
  ...
}
```

`AuthService.signout()`（`auth.service.ts:139-145`）は Cognito の signOut と
`onSignOut$` emit のみで、**EmailService のキャッシュをリセットしない**。
SPA 内でサインアウト → サインインしても EmailService インスタンスは生き続けるため、
B の一覧画面で A の `items` が返る。リロードで DI が再生成され解消する、という症状と一致。

#### 3-b. AuthService.cognitoUser が直前に残る（副次原因）

`signout()` は `this.cognitoUser = null` するが、**`sessionUserAttributes` はクリアしない**。
また `signin()` 冒頭で `new CognitoUser(...)` を代入するため、
「サインイン画面で一度も signin していない」状態で guard / interceptor が
`getCurrentUser$()` を呼ぶと、前ユーザーの `cognitoUser` でセッション判定が行われる。
（A がサインアウト済みなら getSession は null を返すため通常は露出しないが、
状態遷移の安全性を担保するにはセッション破棄とセットで消すべき）

#### 3-c. コンポーネントの購読が解除されない（メモリリーク / 誤発火）

各コンポーネントは `authService.onError$` / `onSignIn$` / `onNewPasswordRequired$` /
`onSignOut$` を constructor で subscribe するが、**unsubscribe していない**
（`signin.component.ts:44-46`, `signout.component.ts:23`, `renew-password.component.ts:30-31`）。
AuthService は root singleton のため購読が蓄積し、画面遷移のたびに重複ハンドラが動く。
`takeUntilDestroyed()` 等でのクリーンアップが必要。

#### 3-d. token revocation が行われていない（セキュリティ）

`signout()` はローカルの `cognitoUser.signOut()` のみで、
トークンの失効（`globalSignOut()` 相当のサーバー側無効化）をしていない。
client は `enable_token_revocation = true`（`infra/cognito.tf:94`）のため、
失効したトークンの検証が API Gateway 側で可能になっている。

### 是正方針（推奨）

1. **AuthService に `clearSession()` を新設**し、`signout()` から呼ぶ:
   - `cognitoUser = null`
   - `sessionUserAttributes = null`
2. **EmailService に `reset()` を追加**し、サインアウト時（およびサインイン成功時）に呼ぶ:
   - `items = null` / `stored = false` / `hasNext = false` / `lastEvaluatedKey = null` / `count = 0` / `totalCount = 0`
   - AuthService を inject 前提の設計とする。(`onSignOut$` 追加)
   - EmailService は AuthService を購読する。
3. コンポーネントの subscribe は `takeUntilDestroyed()`（`DestroyRef`）で束縛
4. 検討: `signOut({ revokeTokenCallback })` または globalSignOut でトークンを失効させる
   - 明示的なSignOutのほか、サインアウトしないままブラウザを閉じる、など予期しないアクションでも確実に clearSession される構造にする

**実装内容（完了）**:

1. `AuthService` に private `clearSession()` を新設（`cognitoUser` / `sessionUserAttributes` の両方をクリア）。
   `signout()` / `beforeunload` イベント / セッション検証失敗（`getCurrentUser$` で session が null）の
   すべてから呼ばれる構造にした（3-b / 方針 4 の「予期しないアクションでも確実に clearSession」を満たす）
2. `EmailService` に `reset()` を追加。constructor で `AuthService.onSignOut$` / `onSignIn$` を購読し、
   サインアウト時・サインイン成功時に自動でキャッシュをクリア（3-a 解消）
3. 全コンポーネント（signin / signout / renew-password / email-list / email-detail / forgot-password）の
   subscribe を `Subscription` + `ngOnDestroy()` で解除（3-c 解消。`takeUntilDestroyed()` ではなく
   RxJS `Subscription` で統一）
4. `signout()` を `cognitoUser.signOut(revokeTokenCallback)` 版に変更しトークン失効を実施（3-d 解消）。
   失効に失敗してもローカルのセッション破棄は継続する。globalSignOut は不使用
   （revokeTokens で refresh token を失効させる方式。`enable_token_revocation = true` と整合）

補足: Cognito SDK のコールバックは Angular ゾーン外で呼ばれるため、`NgZone.run()` を経由する
`runInAngularZone()` を追加し、購読側（`Router.navigate` 等）の変更検知を担保した。

---

## 4. list 画面でメールの実際の状況と表示が不整合を起こす

### 原因（複数）

#### 4-a. EmailService.items と表示用配列の乖離（主原因）

`email-list.component.ts:76-78` の `handleList()`:

```typescript
this.emails = emails.map((email) => {
  return {...email, checked: false}   // ← 行は shallow copy。EmailService.items との同期は片方向
});
```

`emails.map()` は**行オブジェクトを shallow copy するが、EmailService.items との同期は片方向**。
その後の状態変化が EmailService に反映されない:

- **bulkRead**（`email-list.component.ts:132-137`）: `email.status = 'read'` を
  **コンポーネント側の行オブジェクト**にのみ書き込む。EmailService.items は更新されない。
  → 一覧から離れて再入場すると `list$()` がキャッシュ（旧 status）を返すため、
  **既読にしたのに未読（太字）で再表示される**。
- **bulkDelete**（`email-list.component.ts:151`）: コンポーネント側配列から filter するのみで、
  EmailService.items からは削除されない。→ 再入場で**削除済みメールが復活表示**される。
- **detail 画面の delete**（`email-detail.component.ts:42-44`）: EmailService.items に一切反映されず、
  一覧に戻ると削除済みメールが残る。

#### 4-b. detail 表示による既読化が一覧に反映されない

バックエンドの retrieve は未読（`new`）を `read` に更新して S3 上も移動する
（ARCHITECTURE.md / `lambda-functions/api/emails/retrieve.mjs`）。
つまり detail を開くと**実体は既読になるが、一覧の表示（太字）は変わらない**。
4-a と同根で、EmailService.items のステータス更新が一覧に伝播しない。

#### 4-c. ページング追加時の表示破綻（副次）

`listNext$()` → `handleList()` の経路でも、EmailService.items は concat で増えるが
コンポーネント側の `emails` は **`checked: false` で全行再マップ**される。
チェック状態が全解除される（minor。仕様として許容するなら明記する）。

#### 4-d. bulkRead の過剰リクエスト（副次・性能）

bulkRead は選択 ID 数ぶん `retrieve$()` を発火する
（`email-list.component.ts:130-131`、retrieve = 既読化をバックエンドが兼務する仕様）。
50 件選択すると GET 50 リクエストになる。既読化専用 API（PATCH 等）の追加が望ましい
（バックエンド変更を伴うため別issue化推奨）。

### 是正方針

1. **EmailService.items を唯一のステータスストア**とする:
   - bulkRead / bulkDelete / detail-delete の成功時に **EmailService.items を更新する**
     メソッド（`markRead(messageIds)` / `remove(messageId)`）を EmailService に追加し、
     コンポーネントはそこから表示を導出する
   - もしくは一覧画面の表示用コピーをやめ、EmailService.items を直接参照する
2. detail 遷移から戻った際の再読込: `list$()` のキャッシュ無効化オプション
   （`forceReload` 引数）を追加し、detail の delete / 既読化後に一覧を再取得する
3. checked 状態も EmailService 側に整理する (画面単位の state は廃止、EmailService を参照する)

**実装内容（完了）**:

1. 一覧画面の表示用コピー（`emails.map(...)` の shallow copy）を廃止し、getter で
   `emailService.items` を直接参照する方式を採用（4-a 解消）
2. `EmailService` に `markRead(messageIds)` / `remove(messageIds)` を追加し、
   `onChanged$` Subject で変更を通知。一覧画面はこれを購読して表示を更新
3. `retrieve$()` 内で `markRead` を呼ぶようになり、detail 表示による既読化（4-b）が一覧に伝播
4. `delete$()` 内で `remove` を呼ぶようになり、bulkDelete / detail-delete（4-a）が
   items に反映され、再入場で削除済みメールが復活表示されない
5. `list$(forceReload = false)` のキャッシュ無効化オプションを追加（方針 2）
6. `Email` 型に `checked?: boolean` を追加し、checked 状態を items 側に集約（方針 3）。
   ページング追加時の全行再マップがなくなり、4-c（チェック状態の全解除）も解消
7. 4-d（bulkRead の過剰リクエスト）は**未対応**。バックエンド変更（既読化専用 API）を
   伴うため別 issue 化推奨（ADR 記載どおり）

---

## まとめ: 優先度と依存関係

| # | 問題 | 種別 | 影響 | 修正規模 | 状態 |
|---|---|---|---|---|---|
| 3-a | EmailService キャッシュがサインアウトでクリアされない | **不具合（データ混在）** | 他アカウントのメールが見える（重大） | 小（フロントのみ） | ✅ 完了 |
| 4-a/b | EmailService.items と表示の乖離 | **不具合（表示不整合）** | 既読/削除状態が再入場で消失・復活 | 中（フロントのみ） | ✅ 完了 |
| 2 | self-password reset 未実装 | 機能ギャップ | パスワード紛失時に管理者介入が必要 | 中（フロントのみ、インフラ準備済み） | ✅ 完了 |
| 1 | signup 未実装 | 機能ギャップ or 仕様 | **インフラ判断が先**（admin_create_user_only） | 要決定 | ✅ 完了（方針 A: `signUp$()` 削除） |
| 3-b/c/d | cognitoUser 残存 / 購読リーク / token 失効なし | 不具合・衛生 | 状態遷移の安全性・セキュリティ | 小（3-a とセット） | ✅ 完了 |
| 4-c | ページング時のチェック状態全解除 | 不具合（minor） | チェック状態の消失 | 小 | ✅ 完了（items 直接参照化で解消） |
| 4-d | bulkRead の過剰リクエスト | 性能 | 選択数ぶんの GET リクエスト | 大（バックエンド変更） | ⏭ 別 issue 化推奨 |

推奨作業順: **3（クリーンアップ一式）→ 4（items の状態管理統一）→ 2（reset フロー）→ 1（signup は ADR で方針決定後）**

---

## 実装・検証記録（2026-12-27）

### 変更ファイル（`front/core/src/app/` 以下のみ）

| ファイル | 変更内容 |
|---|---|
| `services/auth/auth.service.ts` | `signUp$()` 削除、`clearSession()` / `forgotPassword$()` / `confirmForgotPassword$()` / `runInAngularZone()` 追加、`signout()` のトークン失効化、`beforeunload` ハンドラ追加 |
| `services/email/email.service.ts` | `reset()` / `markRead()` / `remove()` / `onChanged$` 追加、`list$(forceReload)` 引数追加、`retrieve$()` / `delete$()` でのキャッシュ同期、`AuthService` 購読、`Email.checked?` 追加 |
| `components/auth/signin/signin.component.{ts,html}` | 購読クリーンアップ、「パスワードを忘れた方」リンク追加 |
| `components/auth/signout/signout.component.ts` | 購読クリーンアップ |
| `components/auth/renew-password/renew-password.component.ts` | 購読クリーンアップ |
| `components/auth/forgot-password/`（新規） | self-service パスワード再設定画面（2 ステップ） |
| `components/email/email-list/email-list.component.ts` | items 直接参照化、`onChanged$` 購読、bulkRead / bulkDelete の EmailService 反映 |
| `components/email/email-detail/email-detail.component.ts` | 購読クリーンアップ、`Location.back()` → `Router.navigate(['/emails'])` 変更 |
| `app.routes.ts` | `/forgot-password` ルート追加 |

### 検証結果（制約どおりコンテナ `front` 内で実施）

- `npx ng build --configuration development`: **成功**
  （ホストの production 構成は `environment.production.ts` が無くビルド不可のため development 構成で検証）
- `npx tsc --noEmit`: **エラー 0**
- dev サーバー起動後、ホストから localhost:14200 で `/`・`/forgot-password` とも **HTTP 200**、
  配信バンドルに新規実装（`ForgotPasswordComponent` / `clearSession` / `markRead` 等）が含まれ、
  `signUp$` が消滅していることを確認
- **手動動作確認: OK**（2026-12-27、ユーザー確認済み）

### 残課題

- **4-d**: bulkRead の過剰リクエスト（既読化専用 API の追加）。バックエンド変更を伴うため別 issue 推奨

---