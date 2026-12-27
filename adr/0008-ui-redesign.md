# ADR: フロントエンド UI デザイン刷新（見栄え改善）

- 日付: 2026-12-27
- 状態: **完了（Phase 1〜6 すべて完了）**

## 概要

`front/core`（Angular 22 SPA）の UI が現状「機能的には動くが見た目が貧弱」である。
Angular Material は導入されているが、画面ごとに使い方がばらつき、特に認証系画面
（forgot-password / renew-password）は Material を使わず生 HTML のまま放置されている。
全画面で統一されたデザインシステムを構築し、見栄えを改善する。

### 制約

- `./front/` 以下のみ対象とする。
- front は `docker-compose.yml` のコンテナ `front` 内で動作確認すること（ホストから直接 npm コマンドなど実行不可）
- コンテナ `front` が起動している状態で、ホストからは localhost:14200 にアクセス可能
- Angular v22 + Material v22（ADR-0007 でアップグレード済み）の機能を使う
- 画面・ルーティング・認証フローの**仕様は変えない**（純粋な見た目の改善）

---

## 現状の課題（調査記録・2026-12-27）

| # | 箇所 | 現状 | 課題 |
|---|---|---|---|
| C-1 | `app.component.html` | 全画面共通で `<h1>{{ title }}</h1>`（"Core"）を常時表示 | アプリ名がサインイン画面にもメール一覧にも出る。不要でダサい |
| C-2 | `signin` | Material card + form があるが、背景は白一色。エラーは素の `<p>` | 画面に奥行きがない。エラー表示が `mat-error` でなくスタイルされていない |
| C-3 | `forgot-password` / `renew-password` | **Material 未使用**。生 HTML の `<label>/<input>/<button>` | Material と見た目が完全不統一。最優先で修正すべき |
| C-4 | `email-list` | Material table があるが、ヘッダー・ツールバーのレイアウトなし。未読は太字のみ | 一覧の視認性が低い（未読が分かるのは太字だけ）。ツールバーが表と混在 |
| C-5 | `email-detail` | **完全に生 HTML**（scss は空）。Delete ボタンも素の `<button>` | 詳細画面が白紙状態。Material コンポーネントゼロ |
| C-6 | `signout` | 素の `<button>` を email-list 内に埋め込み | スタイルなし。配置も不定形 |
| C-7 | テーマ | `@angular/material/prebuilt-themes/azure-blue.css` をそのまま使用 | Material 標準の青。ブランドカラー・カスタムテーマ未定義 |
| C-8 | タイポグラフィ | Roboto のみ（index.html の Google Fonts） | 日本語表示時の書体指定がない。見出し・本文の階層スタイルなし |
| C-9 | `index.html` | `<title>Core</title>`、favicon は ng 標準 | タイトルがアプリのサービス名に合っていない（example-mail.net のメールサービス） |

---

## 目標

- [x] Material Design に沿った統一されたデザインシステムを構築する
- [x] 認証系画面（signin / forgot-password / renew-password）に共通のレイアウトを適用する
- [x] メール一覧・詳細を Material コンポーネントで完成させる（toolbar / card / button）
- [x] 未読メールの視認性を上げる（太字 + アイコン / 背景色など）
- [x] カスタムテーマ（M3）でブランドカラーを定義する（primary = #005cbb: Phase 1 で azure トーン 40 をブランド青として確定）

---

## TODOリスト

### Phase 1: デザイン基盤（テーマ・レイアウト・共通スタイル）

- [x] **1-a. Angular Material 3 テーマへの移行**
  - `styles.scss` に M3 テーマを定義（`@use '@angular/material' as mat;` + `mat.theme(...)`）
  - ブランドカラー（例: メールの「青」を基調にしたカスタムパレット）を primary / accent に設定
  - `angular.json` の `styles` から `prebuilt-themes/azure-blue.css` を削除し、M3 テーマに置換
  - ダークモード対応は**スコープ外**（必要なら別 ADR）
- [x] **1-b. タイポグラフィの整備**
  - `index.html` の Google Fonts に日本語対応フォントを追加（例: Noto Sans JP）
  - `styles.scss` に見出し・本文のタイポグラフィスケールを定義（h1〜h4, body）
  - Roboto の weight 300/400/500 を見出し用途に合わせて調整
- [x] **1-c. 共通レイアウトの整備**
  - `app.component.html` の `<h1>Core</h1>` を削除（C-1）。認証画面は中央寄せ、アプリ本体はツールバー + コンテンツのレイアウト
  - 認証系画面共通の「中央寄せカード」ラッパースタイルを `styles.scss` に定義（`.auth-layout` 等）
  - メール一覧・詳細共通のページレイアウト（最大幅・余白・背景）を定義
- [x] **1-d. 検証**: ビルド成功 + 既存画面の見た目が崩れていないことを確認

### Phase 2: 認証系画面修正（最優先・C-2 / C-3）

- [x] **2-a. signin 画面の改善**
  - エラーメッセージを `mat-error` に変更（`<p>` → `<mat-error>`、form field 内に配置）
  - ロゴ / アプリ名（example-mail.net）をカード上部に配置
  - カードに影・角丸・背景グラデーションなど装飾を追加
  - 「パスワードを忘れた方」リンクを `mat-button` / `mat-flat-button` の variant に
- [x] **2-b. forgot-password 画面の全面的な作り直し**（C-3）
  - 生 HTML → Material に統一: `mat-card` + `mat-form-field`（appearance="outline"）+ `mat-button`
  - 2 ステップ（①ユーザー名 → ②確認コード + 新パスワード）を `mat-stepper` またはカード内ステップ表示で整理
  - エラーメッセージを `mat-error` に
  - 「サインインに戻る」リンクを `mat-button` の variant に
- [x] **2-c. renew-password 画面の全面的な作り直し**（C-3）
  - 生 HTML → Material に統一: `mat-card` + `mat-form-field` + `mat-button`
  - エラーメッセージを `mat-error` に
- [x] **2-d. 検証**: 3 画面の表示・動作確認（サインイン、コード送信フロー、初回パスワード設定）

### Phase 3: メール一覧の改善（C-4 / C-6）

- [x] **3-a. ツールバーの整備**
  - `mat-toolbar` を導入し、アプリ名・サインアウトボタン（C-6）を右寄せに配置
  - 一括操作（アクション選択 + 実行ボタン）をツールバー下のアクションバーに整理
- [x] **3-b. テーブルの改善**
  - `mat-table` を `mat-card` で囲み、角丸・影を付与
  - 未読メールの視認性向上: 太字 + `markunread` アイコン（Material Icons）+ 行の左端にアクセントカラー
  - 既読メールは通常表示（現状維持）で対比を明確化
  - 行ホバー時のハイライト、クリック可能行（件名）のポインタカーソル
- [x] **3-c. ページング・空状態の改善**
  - 「次のページを取得」ボタンを `mat-stroked-button` に変更し、配置を中央に
  - メールが 0 件のときの空状態表示（アイコン + メッセージ）を追加
- [x] **3-d. signout ボタンの整備**（C-6）
  - 素の `<button>` → `mat-icon-button`（logout アイコン）+ tooltip、ツールバー右端に配置
- [x] **3-e. 検証**: 一覧表示・未読/既読の判別・一括操作・ページング動作確認

### Phase 4: メール詳細の改善（C-5）

- [x] **4-a. 詳細画面の全面的な作り直し**
  - `mat-card` でラップし、ヘッダー（件名・送信者・受信日時）を整理
  - Delete ボタン: 素の `<button>` → `mat-raised-button color="warn"` + 確認ダイアログ（`mat-dialog` または `confirm()` 相当）
  - 「一覧に戻る」ボタン（`mat-icon-button` + arrow_back アイコン）を追加
  - 本文表示領域: HTML メールは `iframe`（sandbox 付き、ADR-0006 のサニタイズ未対応リスクの軽減）、card 内のスクロール領域、テキストメールは `<pre>` を整える
- [x] **4-b. 検証**: 詳細表示・削除動作・一覧への戻り確認

### Phase 5: ブランディング・仕上げ（C-7 / C-8 / C-9）

- [x] **5-a. アプリ名・タイトルの整備**（C-9）
  - `index.html` の `<title>` をサービス名（例: "example-mail.net"）に変更
  - favicon を独自デザインに差し替え（`src/assets/` に配置、ng 標準の丸型を削除）
- [x] **5-b. ロゴ・アイコンの整備**
  - 認証画面共通のロゴ（テキストベースでも可: メールアイコン + サービス名）
  - Material Icons の利用範囲を整理（markunread / logout / arrow_back / delete 等）
- [x] **5-c. レスポンシブ調整**
  - モバイル幅（〜600px）でカード・テーブルが崩れないことを確認
  - メール一覧は狭い幅で横スクロール or カードリスト表示を検討（材料があれば）
- [x] **5-d. 最終検証**: production ビルド + バンドルサイズ確認（budget: initial 500kb warning / 1mb error）+ 全画面動作確認

### Phase 6: アプリ名の一元管理（environment 化）

- [x] **6-a. environment にサービス名を追加**
  - `src/environments/environment.development.ts` に `mailAppName: 'example-mail.net'` を追加
  - fileReplacements（production ビルド）と karma テストは development 構成を経由しないため、`environment.ts`（ベース）と `environment.production.ts` にも型整合のため追加
- [x] **6-b. 固定文字列を参照に置き換え**
  - `app.component.ts`: `title` を `environment.mailAppName` 参照に変更（あわせて `document.title` に反映）
  - signin / forgot-password / renew-password: `.auth-brand__name` の固定文字列 → `{{ appName }}`
  - email-list: ツールバーの `.mail-toolbar__title` の固定文字列 → `{{ appName }}`
  - `index.html` の `<title>` は TS を参照できないため JS 読み込み前の静的フォールバックとして維持（実行時に `document.title` で上書き）
- [x] **6-c. 検証**: 型チェック / dev・prod ビルド / ユニットテスト / バンドルサイズ / DOM 描画確認

---

## 検証内容

### 自動検証

| # | 検証項目 | コマンド | 期待結果 |
|---|---|---|---|
| V-1 | TypeScript 型チェック | `npx tsc --noEmit` | エラー 0 |
| V-2 | development ビルド | `npx ng build --configuration development` | 成功（exit code 0） |
| V-3 | production ビルド | `npx ng build` | 成功（exit code 0） |
| V-4 | ユニットテスト | `npx ng test --watch=false --browsers=ChromeHeadless` | 全テスト成功（12 テスト） |
| V-5 | バンドルサイズ | ビルド出力を確認 | initial: 1mb 以下（error）。500kb warning は許容 |

### 手動検証

| # | 検証項目 | 手順 | 期待結果 |
|---|---|---|---|
| M-1 | サインイン画面表示 | localhost:14200 にアクセス → `/` | 中央寄せカード、ロゴ、Material フォームで表示される |
| M-2 | サインイン動作 | 有効な Cognito ユーザーでサインイン | メール一覧へ遷移。ツールバー・テーブルが新デザインで表示される |
| M-3 | 未読メールの判別 | 一覧に未読（`new`）メールがある状態で確認 | アイコン + 太字 + アクセントで未読が一目で分かる |
| M-4 | メール詳細表示 | 一覧からメールをクリック | 件名・送信者・日時が整理され、本文が正しく表示される。Delete に確認ダイアログが出る |
| M-5 | パスワード再設定画面 | `/forgot-password` にアクセス | Material のカード + フォームで 2 ステップ表示される（生 HTML ではない） |
| M-6 | 初回パスワード設定画面 | `/renew-password` にアクセス | Material のカード + フォームで表示される（生 HTML ではない） |
| M-7 | サインアウト動作 | ツールバーのサインアウトアイコンをクリック | 正常にサインアウトされ `/` へ遷移する |
| M-8 | レスポンシブ確認 | ブラウザ幅を 375px にして全画面を確認 | 崩れず、操作可能である |

---

## リスクと軽減策

| リスク | 影響 | 軽減策 |
|---|---|---|
| M3 テーマ移行による既存コンポーネントの表示崩れ | 全画面でスタイル変化 | Phase 1 で基盤を作り、以降の Phase で 1 画面ずつ検証。azure-blue テーマからの移行は M3 の色系統が近い |
| Material Icons フォントの読み込み遅延 | アイコンが一瞬表示されない | `index.html` の既存 `<link>` を活用（Material Icons は既にある）。フォント display=swap 済み |
| 日本語フォント追加によるバンドル・ロード時間増加 | 初回表示の遅延 | Google Fonts の CDN + `display=swap`。self-host が必要になってから検討 |
| email-detail の HTML メール表示（iframe / sandbox） | 既存の `[innerHTML]` 表示との互換性 | ADR-0006 の既知事項（サニタイズ未対応）として記録済み。Phase 4 で iframe 化を検討するが、表示崩れの場合は `[innerHTML]` 維持も可 |
| テーブルの行クリック領域拡大（件名のみ → 行全体） | 誤クリック | 行全体のクリックを許可する場合、チェックボックス列は `click` を止める |

---

## 参考リンク

- [Angular Material theming (M3)](https://material.angular.dev/guides/migrating-v18-to-m3) - M3 テーマ移行ガイド
- [Angular Material components](https://material.angular.dev/components/overview) - コンポーネント一覧
- [Material Icons](https://fonts.google.com/icons) - アイコン集（`markunread`, `logout`, `arrow_back`, `delete` 等）
- [ADR-0006](./0006-front-auth-gaps.md) - フロントエンドの既存実装と制約（サニタイズ未対応等の既知事項）
- [ADR-0007](./0007-angular-v22-upgrade.md) - Angular v22 アップグレード（本 ADR の前提）

---

## まとめ: 作業順序と依存関係

| Phase | 内容 | 主要リスク | 推定工数 |
|---|---|---|---|
| 1 | デザイン基盤（M3 テーマ・タイポグラフィ・レイアウト） | 中（テーマ移行の崩れ） | 中 |
| 2 | 認証系画面的板修正（signin / forgot-password / renew-password） | 低 | 中 |
| 3 | メール一覧（ツールバー・テーブル・未読表示・signout） | 低 | 中 |
| 4 | メール詳細（card・本文表示・削除確認） | 低〜中（HTML 表示方式の判断） | 中 |
| 5 | ブランディング・仕上げ（タイトル・favicon・レスポンシブ） | 低 | 小 |

推奨作業順: **Phase 1 → 2 → 3 → 4 → 5**（各 Phase ごとにビルド・型チェック・動作確認を挟む）

---

## 作業ログ

### 2026-12-27: Phase 1 完了（デザイン基盤）

**変更ファイル:**

| ファイル | 内容 |
|---|---|
| `front/core/angular.json` | build / test 両方の `styles` から `prebuilt-themes/azure-blue.css` を削除（1-a） |
| `front/core/src/styles.scss` | M3 テーマ定義（`mat.theme()`）+ タイポグラフィスケール + `.auth-layout` / `.page-layout`（1-a/b/c） |
| `front/core/src/index.html` | Google Fonts に Noto Sans JP（400/500/700）追加。Roboto も M3 仕様に合わせ 300/400/500 → 400/500/700 に調整（1-b） |
| `front/core/src/app/app.component.html` | `<h1>{{ title }}</h1>` とラップ div を削除（C-1 / 1-c） |
| `front/core/src/app/app.component.spec.ts` | h1 アサートを「h1 を描画しない」に更新（C-1 削除に伴うテスト修正） |

**設計判断:**

- primary = `mat.$azure-palette`。tone 40 が `#005cbb` で旧 azure-blue テーマの primary と**完全一致** → ADR のリスク軽減策「azure-blue からの移行は M3 の色系統が近い」を担保し、テーマ移行による表示崩れを最小化
- tertiary = `mat.$blue-palette`（補助青）。`theme-type: light` 固定（ダークモードはスコープ外）
- 独自のトーンパレットへの差し替えは Phase 5（ブランディング確定後）に `map.merge(mat.$azure-palette, (...))` で検討（styles.scss 内にコメント記載）
- M3 タイポグラフィの weight は regular=400 / medium=500 / bold=700 のため、Google Fonts のロード weight もこれに合わせた（300 は M3 で未使用）
- h1〜h4 に M3 typescale トークン（`--mat-sys-headline-medium` 等）を `font:` shorthand で適用
- `.auth-layout` / `.page-layout` は**定義のみ**（認証画面への適用は Phase 2、一覧・詳細への適用は Phase 3 以降）
- prebuilt テーマはシステムトークン（`--mat-sys-*` 157 個）のみでコンポーネント CSS を含まない（v22 では各コンポーネントにバンドル済み）ため、`mat.theme()` への置換は完全な置き換えになることを確認済み

**検証結果（コンテナ `front` 内で実施）:**

| # | 項目 | 結果 |
|---|---|---|
| V-1 | 型チェック | ⚠️ `npx tsc --noEmit`（素）は spec ファイルの jasmine 型エラー（`describe` / `it` / `expect` 解決不可）で**既存時点から失敗**（本変更と無関係。未変更の `email.service.spec.ts` 等も同様。ルート `tsconfig.json` に `types` / `include` 未設定が原因）。`npx tsc --noEmit -p tsconfig.app.json` は**エラー 0** |
| V-2 | development ビルド | ✅ 成功（exit 0） |
| V-3 | production ビルド | ✅ 成功（exit 0。js-cookie / isomorphic-unfetch の CJS warning は既存） |
| V-4 | ユニットテスト | ✅ **12 / 12 成功**（`CHROME_BIN=/usr/bin/chromium npx ng test --watch=false --configuration ci`） |
| V-5 | バンドルサイズ | ✅ initial 846KB（1mb error budget 以下。500kb warning は ADR 通り許容） |
| 手動 | localhost:14200 | ✅ HTTP 200。提供 CSS に `--mat-sys-primary: #005cbb`・Noto Sans JP スタック・`.auth-layout` / `.page-layout` を確認。`prefers-color-scheme` は未出力（light 固定） |

**残課題 / 次回への引き継ぎ:**

- Phase 2 で `.auth-layout` を signin / forgot-password / renew-password に適用する
- V-1 の素の `tsc --noEmit` を通すにはルート `tsconfig.json` の整備が必要（Phase 1 スコープ外のため未対応。V-4 の karma + tsconfig.spec.json で型は担保済み）
- コンテナ内に `ng update @angular/cli@^20` の residual プロセス（sleep 状態、pts/0 にアタッチ）が残存していることを確認。package.json 等には影響なしだが、不要なら要 kill

### 2026-12-27: Phase 2 完了（認証系画面修正）

**変更ファイル:**

| ファイル | 内容 |
|---|---|
| `front/core/src/styles.scss` | 認証画面共通クラスを追加: `.auth-card`（影・角丸 1.5rem・primary 7% の上部グラデーション背景）/ `.auth-brand`（ロゴ: mark_email_unread アイコン + example-mail.net）/ `.auth-actions`（送信ボタン + リンクの縦積み）/ `.auth-success`（成功メッセージ）。`.auth-layout` を 3 画面に適用（2-a/b/c） |
| `front/core/src/app/components/auth/signin/signin.component.html` | `.auth-layout` ラッパー + ロゴ配置。エラー `<p>` → パスワード form field 内の `mat-error`（C-2）。「パスワードを忘れた方」→ `mat-button`。送信 → `mat-flat-button`。autocomplete 属性追加 |
| `front/core/src/app/components/auth/signin/signin.component.ts` | `MatIconModule` を imports に追加（ロゴ用） |
| `front/core/src/app/components/auth/signin/signin.component.scss` | 共通スタイルに委譲し削除（コメントのみ残す） |
| `front/core/src/app/components/auth/forgot-password/forgot-password.component.html` | **全面的に作り直し**（C-3）。生 HTML → `mat-card` + `mat-form-field`（outline）+ `mat-button` / `mat-flat-button`。2 ステップは**カード内ステップ表示**（`.auth-steps` のピル型インジケータ、active/done 状態付き）で整理。エラー → `mat-error`。成功メッセージは `.auth-success`（mark_email_read アイコン付き）。「サインインに戻る」→ `mat-button` を `mat-card-actions` に配置 |
| `front/core/src/app/components/auth/forgot-password/forgot-password.component.ts` | Material モジュール（button/card/form-field/icon/input）を imports に追加 |
| `front/core/src/app/components/auth/forgot-password/forgot-password.component.scss` | ステップ表示（`.auth-steps` / `.auth-step--active` / `--done`）とカード下部アクションの中央寄せを定義 |
| `front/core/src/app/components/auth/renew-password/renew-password.component.html` | **全面的に作り直し**（C-3）。同上の Material 化 + ロゴ + タイトル「新しいパスワードを設定」+ 案内メッセージ（`.auth-notice`）。エラー → `mat-error` |
| `front/core/src/app/components/auth/renew-password/renew-password.component.ts` | Material モジュール（button/card/form-field/icon/input）を imports に追加 |
| `front/core/src/app/components/auth/renew-password/renew-password.component.scss` | 空 → `.auth-notice` のみ定義（他は共通スタイルに委譲） |

**設計判断:**

- forgot-password の 2 ステップは `mat-stepper` ではなく**カード内ステップ表示**（ピル型インジケータ）を採用。ADR の「mat-stepper またはカード内ステップ表示」の選択肢のうち、依存増が小さく `codeStep` フラグの既存ロジックをそのまま使えるため
- エラーメッセージは `mat-error` を**関連する最後の form field 内**に配置（signin: パスワード / forgot step1: ユーザー名・step2: パスワード確認 / renew: パスワード確認）。`errorMessage` はフォーム全体共有の 1 変数のままで仕様変更なし
- ロゴはテキストベース（mark_email_unread アイコン + example-mail.net）。Phase 5-b の「テキストベースでも可」に準拠し、共通クラス `.auth-brand` として styles.scss に定義（3 画面で共有）
- カードのグラデーションは `color-mix(in srgb, var(--mat-sys-primary) 7%, var(--mat-sys-surface))` で primary トークンから導出 → Phase 5 のブランドカラー差し替え時に自動追従
- コンポーネント側 scss は共通スタイルへの委譲で最小化（signin: 空コメントのみ / forgot: ステップ表示のみ / renew: 案内メッセージのみ）
- ルーティング・認証フロー・フォームの構造（formGroup / メソッド名）は**一切変更なし**（純粋な見た目の改善）

**検証結果（コンテナ `front` 内で実施）:**

| # | 項目 | 結果 |
|---|---|---|
| V-1 | 型チェック | ✅ `npx tsc --noEmit -p tsconfig.app.json` エラー 0（素の `tsc --noEmit` は Phase 1 と同様ルート tsconfig 整備が必要で既存制約） |
| V-2 | development ビルド | ✅ 成功（exit 0。initial 3.09MB は dev のため reference 値） |
| V-3 | production ビルド | ✅ 成功（exit 0。isomorphic-unfetch の CJS warning は既存） |
| V-4 | ユニットテスト | ✅ **12 / 12 成功**（`CHROME_BIN=/usr/bin/chromium npx ng test --watch=false --configuration ci`） |
| 手動 M-1 | signin（`/`） | ✅ headless chromium で DOM レンダリング確認: `.auth-layout` / ロゴ（example-mail.net）/ `mat-form-field` ×2 / `mat-flat-button` を確認 |
| 手動 M-5 | forgot-password（`/forgot-password`） | ✅ `.auth-layout` / `.auth-steps` / Material フォーム / 「サインインに戻る」（mat-button）を確認。生 HTML（label/input/button）は消滅 |
| 手動 M-6 | renew-password（`/renew-password`） | ✅ `.auth-layout` / Material フォーム ×2 / 「パスワード更新」（mat-flat-button）を確認 |
| 手動 | localhost:14200 | ✅ HTTP 200。提供 CSS に `.auth-card` / `.auth-brand` / `.auth-layout` を確認 |

**残課題 / 次回への引き継ぎ:**

- **環境変化**: コンテナ `front` を再作成したため、Phase 1 時に手動インストールしていた chromium が消えていた。本 Phase で `apt-get install -y chromium` を再実行済み（コンテナ内にのみ適用。Dockerfile への追記は未対応 → `docker compose build` し直すと消えるため、恒久化するなら `docker/angular/Dockerfile` への追加を検討）
- M-2（実 Cognito ユーザーでのサインイン）・コード送信フローの実 AWS 到達確認は未実施（Cognito 認証情報が必要なため）。UI 側の動作（フォーム入力 → onSubmit）はコード変更なしのため既存動作を維持
- Phase 3 で `.page-layout` を email-list に適用し、ツールバー・テーブルを改善する

### 2026-12-27: Phase 3 完了（メール一覧の改善）

**変更ファイル:**

| ファイル | 内容 |
|---|---|
| `front/core/src/app/components/email/email-list/email-list.component.html` | `.page-layout` ラッパー + `mat-toolbar color="primary"`（mark_email_unread アイコン + example-mail.net 左寄せ、`<app-signout>` 右寄せ）（3-a）。一括操作をツールバー下 `.action-bar` に整理（select は `appearance="outline"` + ラベル「アクション」、実行は `mat-raised-button color="primary"`）（3-a）。`mat-table` を `mat-card appearance="outlined"` でラップ（3-b）。未読行に `row-unread` クラス（行左端アクセント）+ 件名セルに `markunread` アイコン（3-b）。件名セルに `.cell-subject`（ポインタカーソル + ホバー色変化）。空状態 `.empty-state`（mark_email_unread アイコン + 「メールはありません。」）を `loaded && emails.length === 0` で表示（3-c）。「次のページを取得」→ `mat-stroked-button` 中央配置（3-c）。**バグ修正**: 受信日時の date パイプ `YYYY.MM.dd hh:mm` → `yyyy.MM.dd hh:mm`（後述の設計判断参照）。無効属性 `matHeaderTitle`（ディレクティブ未定義）と `<h2>Emails</h2>` はツールバーのアプリ名に置換して削除 |
| `front/core/src/app/components/email/email-list/email-list.component.ts` | `MatToolbarModule` / `MatCardModule` / `MatIconModule` を imports に追加。初回ロード完了フラグ `loaded` を追加（`handleList()` で true 化。空状態の誤表示＝ロード中の一瞬の「メールはありません。」を防ぐ）（3-c）。その他ロジック（formGroup ではないが bulkRead / bulkDelete / listNext / toDetail 等）は**一切変更なし** |
| `front/core/src/app/components/email/email-list/email-list.component.scss` | ツールバー（角丸 1rem）/ アクションバー / テーブル card（`padding: 0` + `overflow: hidden` で角丸にテーブルを収める）/ 未読行アクセント（`tr.row-unread td:first-child` に primary の border-left）/ 行ホバーハイライト（`color-mix` + primary 6%）/ 件名セル・未読アイコン / 空状態 / `.load-more` 中央配置を定義。既存の `.status.new { font-weight: bold }` は維持（3-b） |
| `front/core/src/app/components/auth/signout/signout.component.html` | 素の `<button>サインアウト</button>` → `mat-icon-button`（logout アイコン）+ `matTooltip="サインアウト"` + `aria-label`。form / onSubmit は維持（3-d） |
| `front/core/src/app/components/auth/signout/signout.component.ts` | `MatButtonModule` / `MatIconModule` / `MatTooltipModule` を imports に追加 |

**設計判断:**

- **DatePipe バグの発見と修正（重要）**: 検証用 spec で実データ行を描画したところ、既存の `date: 'YYYY.MM.dd hh:mm'` の `YYYY`（週ベース年）が Angular 22 の DatePipe 検証（NG02300: "Suspicious use of week-based year"）で**実行時例外**となることを確認。rows が空の既存 spec では発火せず、Phase 1・2 の検証でも実ログインを実施していなかったため検出されていなかった（= ADR-0007 の v22 アップグレードで潜在的に導入された不具合と推定）。メール一覧は実データで必ず描画するため Phase 3 スコープとして `yyyy`（暦年＝本来の意図）に修正。**email-detail にも同一パターンが残存**（Phase 4 で対応、後述の残課題参照）
- ツールバーは `color="primary"`（背景 primary #005cbb・文字 on-primary 白）で認証画面のブランドと統一。角丸 1rem はカード（`.auth-card` / `.mail-table-card`）と調和させるため
- アプリ名は認証画面共通ロゴ（`.auth-brand`: mark_email_unread + example-mail.net）と同じ表記を使用。旧 `<h2 matHeaderTitle>Emails</h2>` の `matHeaderTitle` はディレクティブ未定義の無効属性だったため削除
- 未読のアクセントは行単位（`tr.row-unread` の先頭セル border-left）+ 件名アイコンの二重表現。太字は既存 `.status.new` クラスを維持して対比を明確化（既読は通常表示）
- 空状態は `loaded` フラグで初回ロード完了後にのみ表示（ロード中は「Request emails...」snackbar + テーブルヘッダーのみで二重の空表示を防ぐ）。0 件の snackbar（"No message."）は既存動作として維持
- 行全体のクリックへの拡大は**行わず**（件名セルのみクリック可能・現状維持）。ADR リスク表の「誤クリック」軽減策に準拠
- select の `handleActionChanged($event)`（`$event.target.value` 参照）は既存実装のため**変更なし**（`[(ngModel)]` で selectedAction は更新される仕様を維持）

**検証結果（コンテナ `front` 内で実施）:**

| # | 項目 | 結果 |
|---|---|---|
| V-1 | 型チェック | ✅ `npx tsc --noEmit -p tsconfig.app.json` エラー 0 |
| V-2 | development ビルド | ✅ 成功（exit 0） |
| V-3 | production ビルド | ✅ 成功（exit 0。js-cookie / isomorphic-unfetch の CJS warning は既存） |
| V-4 | ユニットテスト | ✅ **12 / 12 成功**（`CHROME_BIN=/usr/bin/chromium npx ng test --watch=false --configuration ci`） |
| V-5 | バンドルサイズ | ⚠️ initial **962KB**（Phase 1 の 846KB から +116KB。Toolbar / Card / Icon / Tooltip モジュール追加による）。1mb error budget 以下・500kb warning は ADR 通り許容 |
| 構造検証 | 一時的 spec（EmailService モック、**検証後に削除済み**） | ✅ 3 / 3 成功: ① ツールバー・アプリ名・アクションバー・card ラップ table・未読行 `row-unread` + markunread アイコン・既読行は非該当・signout `mat-icon-button`（logout + MatTooltip message「サインアウト」）・日付描画 ② 0 件で空状態表示・テーブル非描画 ③ 初回ロード前は空状態非表示 |
| 手動 M-2 代替 | localhost:14200（コンテナ内 4200） | ✅ HTTP 200。提供 main.js に `mail-toolbar` / `action-bar` / `mail-table-card` / `empty-state` / `load-more` / `row-unread` / `cell-subject` / `markunread` / `example-mail.net` / `page-layout` を確認 |
| 手動 | `/emails` 未認証アクセス | ✅ authGuard 経由でサインイン画面へリダイレクト（ガード挙動は変更なし）。サインイン画面の DOM は Phase 2 と同一で崩れなし（`.auth-layout` / ロゴ / mat-card / フォーム確認） |

**残課題 / 次回への引き継ぎ:**

- **🔴 Phase 4 必須**: `email-detail.component.html` に email-list と同一の `date: 'YYYY.MM.dd hh:mm'` バグが残存（Angular 22 の DatePipe が実行時例外 NG02300）。詳細画面はメールクリックで必ず描画されるため**実データでは必ずクラッシュする**。Phase 4 の全面的な作り直し時に `yyyy` へ修正すること（未修正のまま Phase 4 に進まないこと）
- M-2 の実 Cognito ユーザーでのサインイン → 一覧表示・未読/既読の目視確認・一括操作・ページングの実 AWS 到達確認は未実施（Cognito 認証情報が必要）。UI 構造は一時的 spec の DOM アサート + バンドル確認で担保済み
- バンドルサイズが 962KB まで増加（error budget 1mb の 96%）。Phase 5-d で production ビルド時の budget 再確認が必要。余裕が小さいため、Phase 4・5 で不要モジュールがないかの点検を推奨

### 2026-12-27: Phase 4 完了（メール詳細の改善）

**変更ファイル:**

| ファイル | 内容 |
|---|---|
| `front/core/src/app/components/email/email-detail/email-detail.component.html` | **全面的に作り直し**（C-5）。`.page-layout` + `mat-card appearance="outlined"` でラップ。ヘッダーを行全体で整理: 一覧に戻る（`mat-icon-button` + arrow_back + tooltip、既存 `backToList()` を接続＝旧版は未使用だった）/ 件名（`h2`）/ 送信者・受信日時（`mat-icon` person/schedule のメタ行）。`mat-divider` でヘッダーと本文を分離。Delete: 素の `<button>` → `mat-raised-button color="warn"`（delete アイコン）+ **インライン確認バー**（根拠は設計判断参照）。本文: HTML → **sandbox 付き iframe**（`[srcdoc]` + `sandbox=""`、ADR-0006 サニタイズ未対応の軽減）/ テキスト → `<pre class="mail-text">` / 両方なし → 空状態（mail_outline アイコン +「本文を表示できません。」）。`@else` に読み込み中状態（mail_outline +「メールを読み込んでいます...」）を追加。**バグ修正**: 受信日時の date パイプ `YYYY.MM.dd hh:mm` → `yyyy.MM.dd hh:mm`（Phase 3 引き継ぎの NG02300 実行時例外への 🔴必須対応） |
| `front/core/src/app/components/email/email-detail/email-detail.component.ts` | Material モジュール（button/card/divider/icon/tooltip）を imports に追加。削除確認の状態 `confirmingDelete` と `askDelete()` / `cancelDelete()` / `confirmDelete()` を追加（旧 `delete()` + `performDelete()` を置換。`delete$` → `backToList()` の既存ロジックは維持）。**`parsedBody` を `{}` で初期化 + 毎 retrieve でリセット**（null 参照と前メール本文残存の潜在バグを解消）。`withComponentInputBinding()` による `:id` → `@Input() id` バインドは既存のまま（変更なし） |
| `front/core/src/app/components/email/email-detail/email-detail.component.scss` | 空 → 詳細画面スタイルを定義: `.detail-card`（パディング）/ `__actions`（戻る左・削除右）/ `__subject`（M3 headline-small）/ `__meta`（on-surface-variant・body-small）/ `__confirm`（error 8% 背景 + warning アイコンの確認バー）/ `.mail-frame`（iframe・65vh・角丸・border）/ `.mail-text`（pre・スクロール・pre-wrap）/ `.mail-empty` / `.detail-loading`（中央寄せアイコン + メッセージ） |
| `front/core/src/app/components/email/email-detail/email-detail.component.spec.ts` | 古いモック（存在しない `getEmail`）を修正し、**1 → 11 テストに拡充**: 読み込み状態 / id 入力で取得・描画 / **yyyy 日付フォーマット（NG02300 回帰防止）** / HTML 本文の sandbox iframe + srcdoc パススルー / テキスト本文 pre / 空状態 / 一覧戻る遷移 / 削除確認バーの表示・キャンセル・確定（delete$ + 遷移）/ メール未読込時の削除無効 |

**設計判断:**

- **🔴 DatePipe バグ修正（Phase 3 引き継ぎ・最優先）**: `email-detail.component.html` の `date: 'YYYY.MM.dd hh:mm'`（YYYY = 週ベース年）を `yyyy`（暦年）に修正。Angular 22 の DatePipe は YYYY で NG02300「Suspicious use of week-based year」実行時例外となり、詳細画面は実データで必ずクラッシュしていた（Phase 3 ログの指摘通り）。提供バンドルに `yyyy.MM.dd hh:mm` のみ（YYYY なし）を確認。spec に回帰テストを追加
- **削除確認は MatDialog ではなくインライン確認バー（confirm() 相当）**: ADR は「mat-dialog または confirm() 相当」を許容。当初 `MatDialog` + 汎用 `ConfirmDialogComponent`（common/ 配下）で実装したが、**production ビルドのバンドル budget（initial error 1mb）を 6.46kB 超過**（MatDialog + ConfirmDialog で main が約 +39kB、Phase 3 から 96% まで迫っていた error budget を超過）。Phase 3 ログの「余裕が小さいため Phase 4・5 で不要モジュール点検を推奨」に対応し、**MatDialog を撤去して card 内インライン確認バー**（error 色・warning アイコン・キャンセル/削除ボタン・`role="alert"`）に切替。ADR の「confirm() 相当」に準拠し、ルーティング・認証フローは不変（`app.routes.ts` 無変更）。common/ は削除済み
- **HTML 本文は sandbox 付き iframe + srcdoc**: ADR-0006 の「サニタイズ未対応」リスクを軽減。`[srcdoc]` + `sandbox=""`（空 = 全制限: スクリプト/フォーム/同一オリジン/最上位ナビゲーション不可）で独立した不透明オリジンとして描画。Angular は `srcdoc` をサニタイズせず素通しするため iframe 側 sandbox でセキュリティを担保（spec で srcdoc パススルー + `sandbox=""` を検証）。sandbox により親からの自動リサイズ不可のため高さは 65vh 固定 + iframe 内スクロール（ADR「card 内のスクロール領域」）
- **`parsedBody` の null/stale ガード**: 旧実装は `parsedBody = null` 初期化 + body がある場合のみ代入のため、(a) email 設定直後・parse 完了前の `parsedBody.html` 参照で null 例外、(b) body 無いメールで前メール本文が残る潜在バグがあった。`{}` 初期化 + 毎 retrieve リセットで解消（描画は純粋に改善、仕様不変）
- 件名・送信者は Optional（`subject?` / `from?`）のため `|| '(件名なし)'` / `|| '（送信者不明）'` でプレースホルダ表示。strictTemplates は `@if (email)` 内の nullish 窄化を利用（`email!` 不要）
- ツールバーは**追加しない**（ADR 4-a は card + ヘッダー整理のみを要求。email-list とは異なり詳細は card 集約で十分。Phase 5 のブランディングで必要なら再検討）
- `changeDetection: ChangeDetectionStrategy.Eager` / `withComponentInputBinding()` による `:id` バインド / `delete$` → `backToList()` フローは**既存のまま維持**（純粋な UI 改善 + ADR 必須の確認追加）

**検証結果（コンテナ `front` 内で実施）:**

| # | 項目 | 結果 |
|---|---|---|
| V-1 | 型チェック | ✅ `npx tsc --noEmit -p tsconfig.app.json` エラー 0 |
| V-2 | development ビルド | ✅ 成功（exit 0。initial 3.15MB は dev のため reference 値） |
| V-3 | production ビルド | ✅ 成功（exit 0。**initial total 967.66kB** < 1mb error budget。500kb warning は ADR 通り許容。MatDialog 撤去で main 962.57kB → 923.77kB） |
| V-4 | ユニットテスト | ✅ **22 / 22 成功**（`CHROME_BIN=/usr/bin/chromium npx ng test --watch=false --configuration ci`。email-detail 11 + 既存 11） |
| V-5 | バンドルサイズ | ✅ initial **967.66kB**（1mb error budget 以下。Phase 3 の 962kB + MatDivider/詳細コード約 5.6kB。MatDialog を追加しなかったため error budget 内に収まる） |
| anyComponentStyle | コンポーネントスタイル budget | ✅ warning/error なし（detail scss はコンパイル済み 2kb 以下） |
| 手動 M-4 代替 | localhost:14200（dev サーバー） | ✅ HTTP 200。提供 main.js に `detail-card__confirm` / `mail-frame` / `mail-text` / `mail-empty` / `askDelete` / `cancelDelete` / `confirmDelete` / `confirmingDelete` を確認。日付は `yyyy.MM.dd hh:mm` のみ（YYYY なし） |

**残課題 / 次回への引き継ぎ:**

- M-4 の実データ（実 Cognito ユーザー + 実メール）での目視確認は未実施（認証情報が必要）。UI 構造・削除確認・iframe sandbox・yyyy 日付は spec（22 テスト）+ バンドルマーカーで担保済み。**特に HTML メールの iframe 描画**は実データでの最終確認を推奨（sandbox により自動リサイズ不可のため、長いメールは 65vh 内スクロールになる点了解の上）
- バンドルサイズ 967.66kB は error budget（1mb）の **97%**。Phase 5 でさらなるモジュール追加の余裕がない。Phase 5-d の production ビルド時は budget を再確認し、余裕がなければ email-list の `MatSelectModule` 等の見直しや detail ルートの lazy load（`loadComponent`）を検討
- chromium はコンテナ内にのみインストール済み（Phase 2・3 と同様。`docker compose build` し直すと消える → 恒久化は `docker/angular/Dockerfile` への追記を検討）
- chromium はコンテナ内にのみインストール済み（Phase 2 と同様。`docker compose build` し直すと消える → 恒久化は `docker/angular/Dockerfile` への追記を検討）

### 2026-12-27: Phase 5 完了（ブランディング・仕上げ）

**変更ファイル:**

| ファイル | 内容 |
|---|---|
| `front/core/src/index.html` | `<title>Core</title>` → `<title>example-mail.net</title>`（C-9）。`lang="en"` → `lang="ja"`（UI が日本語のため）。favicon link を `assets/favicon.svg`（SVG 形式）に差し替え。`<meta name="theme-color" content="#005cbb">` 追加（モバイルブラウザのツールバーをブランド色で着色）（5-a / 5-c） |
| `front/core/src/assets/favicon.svg` | **新規**: 独自 favicon。ブランド青（#005cbb = M3 primary）の角丸四角（rx 14）+ 白い封筒（Material "mail" アイコンのパスを ×2 スケールで中央配置）（5-a） |
| `front/core/src/favicon.ico` | **削除**: ng 標準の丸型（C-9）。`angular.json` の build / test 両 `assets` から `"src/favicon.ico"` も除去 |
| `front/core/angular.json` | build / test 両 `assets` を `["src/assets"]` に整理（5-a） |
| `front/core/src/app/app.component.ts` | スキャフォールド残骸の `title = 'core'` → `title = 'example-mail.net'`（テンプレート未使用だがブランド統一のため整合。コメント記載）（5-a） |
| `front/core/src/app/app.component.spec.ts` | title アサートをサービス名に更新（5-a 連動） |
| `front/core/src/app/components/auth/signout/signout.component.html` | logout アイコンに `aria-hidden="true"` 付与（5-b） |
| `front/core/src/app/components/email/email-detail/email-detail.component.html` | arrow_back / delete ×2 のアイコンに `aria-hidden="true"` 付与（5-b） |
| `front/core/src/styles.scss` | `@media (max-width: 600px)`: `.auth-layout` / `.page-layout` の padding を 1.5rem → 1rem に縮小（5-c） |
| `front/core/src/app/components/email/email-list/email-list.component.scss` | `@media (max-width: 600px)`: `.mail-table-card { overflow-x: auto }` + `table { min-width: 34rem }` — 狭い幅では列崩れ防止の横スクロール（5-c） |
| `front/core/src/app/components/email/email-detail/email-detail.component.scss` | `@media (max-width: 600px)`: `.detail-card` の padding を 1rem に縮小（5-c） |

**設計判断:**

- **favicon は SVG のみ**: 現行ブラウザ（Chrome / Firefox / Safari / Edge）は SVG favicon をサポート。ng 標準 ico は ADR 通り削除。SVG 非対応の古いブラウザは `/favicon.ico` が 404 となりアイコン非表示になるが、Angular v22 のモダンブラウザターゲットとして許容。封筒はブランドロゴの `mark_email_unread` ではなく Material "mail"（閉じた封筒）— 未読ドットは favicon サイズ（16〜32px）で判別不能のため、小さいサイズでも鮮明な閉じ封筒を採用
- **theme-color meta**: モバイルブラウザのツールバーをブランド青 #005cbb（M3 primary）で着色。styles.scss の primary と同値（ブランドカラー変更時は手動同期が必要 — 本ログに記録）
- **5-b ロゴ**: 認証画面共通ロゴ `.auth-brand`（mark_email_unread + example-mail.net）は Phase 2 で 3 画面統一済み、email-list ツールバーも同一表記 → コンポーネント化は不要と判断（マークアップ 4 行 × 3 画面の重複だが、バンドル余裕が小さいため抽出は不採用）。Material Icons のインベントリを整理し（下表）、ラベル付きボタン内の装飾アイコンに aria-hidden を付与（ライガチャ文字 "delete" 等のスクリーンリーダー読み上げ防止）
- **5-c は横スクロール采用（カードリストは不採用）**: ADR の選択肢のうち、カードリスト表示は mat-table → 独自リストへの DOM 構造変更が大きく回帰リスクが高いため、横スクロール（`overflow-x: auto` + `min-width: 34rem`）を採用。card の角丸クリップ（`overflow: hidden`）は y 軸を維持し x 軸のみスクロール可能にする。ブレークポイント 600px は Material のモバイルブレークポイントに準拠
- **5-c の他画面**: 認証カード（max-width 26rem）と詳細 card は既に狭幅で自然に収まるため padding 縮小のみ。アクションバー / 確認バー / メタ行は既存の `flex-wrap: wrap` で折り返し確認済み

**Material Icons インベントリ（5-b）:**

| アイコン | 用途 | aria-hidden |
|---|---|---|
| `mark_email_unread` | 認証ロゴ ×3 / 一覧ツールバー / 空状態 | ✅（Phase 2・3 で付与済み） |
| `markunread` | 一覧の未読件名アイコン | ✅ |
| `mark_email_read` | forgot-password 成功メッセージ | ✅ |
| `logout` | signout アイコンボタン | ✅（本 Phase で付与） |
| `arrow_back` | 詳細の一覧に戻る | ✅（本 Phase で付与） |
| `delete` | 詳細の削除 ×2 | ✅（本 Phase で付与） |
| `warning` | 詳細の削除確認バー | ✅ |
| `person` / `schedule` | 詳細のメタ行 | ✅ |
| `mail_outline` | 詳細の空状態 / 読み込み中 | ✅ |

すべて有効な Material Icons 名。装飾アイコンは一律 `aria-hidden="true"`（ボタンには aria-label または可視テキストがあるため二重読み上げ防止）。

**検証結果（コンテナ `front` 内で実施）:**

| # | 項目 | 結果 |
|---|---|---|
| V-1 | 型チェック | ✅ `npx tsc --noEmit -p tsconfig.app.json` エラー 0 |
| V-2 | development ビルド | ✅ 成功（exit 0） |
| V-3 | production ビルド | ✅ 成功（exit 0。**initial total 967.99kB** < 1mb error budget（94.5%）。Phase 4 の 967.66kB から +0.33kB はレスポンシブ scss のみ。budget エラーなし） |
| V-4 | ユニットテスト | ✅ **22 / 22 成功**（`CHROME_BIN=/usr/bin/chromium npx ng test --watch=false --configuration ci`） |
| V-5 | バンドルサイズ | ✅ initial 967.99kB（main 924.04kB / polyfills 34.52kB / styles 9.43kB）。`favicon.svg` が `dist/core/browser/assets/` に配置されることを確認 |
| 手動 M-1 / M-5 / M-6 | 375px 認証画面 | ✅ headless chromium スクリーンショット: signin / forgot-password / renew-password とも中央寄せカード + ロゴ + Material フォームで崩れなし・横オーバーフローなし（`front/core/node_modules/.cache/adr08-shots/`） |
| 手動 M-8（一覧） | 375px + デスクトップ | ✅ デスクトップ: ツールバー / アクションバー / 4 列テーブル / 未読アクセント + 太字 + アイコン / yyyy 日付すべて正常。375px: アクションバー折り返し、テーブルは card 内横スクロール（min-width 生效）、ページレベルの横オーバーフローなし。DOM: 未読行 ×2 + CSS、件名セル ×5 描画確認 |
| 手動 M-8（詳細） | 375px | ✅ card + ヘッダー（件名 / 送信者 / 日時）+ divider + テキスト本文 pre が正常・崩れなし。DOM: `mail-text` 描画確認 |
| ブランディング | title / favicon | ✅ localhost:14200 が `<title>example-mail.net</title>` / `lang="ja"` / theme-color #005cbb / `assets/favicon.svg` 200 / 旧 `favicon.ico` 404 を提供 |

**M-8 のメール画面検証方式:** 実 Cognito 認証情報が無いため**一時的モックパッチ**方式を採用: `authGuard` をバイパス + `EmailService.list$` / `retrieve$` にモックデータ（未読 / 既読混在のメール 5 件 + text/plain 本文）を注入し、headless chromium でスクリーンショット取得後**即復元**（md5 一致確認: `16ec67…` / `ce205c…`、`grep -rn "TEMP MOCK" src/` = 0、dev サーバー再起動で実コード提供を確認）。DOM アサート（row-unread / cell-subject / mail-text）で行・本文の描画を担保。

**残課題 / 次回への引き継ぎ:**

- **🔴 環境知見（重要）**: Angular v22 の dev サーバーは Vite ベースで、その watcher（inotify）は **macOS Docker Desktop 上でホスト側ファイル変更を検知しない** → ホストで編集しても TS モジュールが stale のまま提供される（index.html はリクエストごとにディスクから読むためのみ反映）。**編集後は ng serve の再起動が必須**。なお `pkill -f "ng serve"` は自分自身の sh -c コマンドラインにマッチしてセルフキルするため、パターンは `ng [s]erve` のように使うこと。本 Phase で stale モックによるスクリーンショット誤検証を検知し、この原因を特定した。front の README または ADR-0006 への記載を推奨
- 一時的モックの初版は到達不能コード（元の実装残骸）により TS2322 で ng serve の初期ビルドが失敗した → モックは明示型 `const mock: Email[]` + デッドコード削除で型クリーンに。教訓: 一時的パッチも型チェックを通すこと
- バンドルサイズ 967.99kB は error budget（1mb）の **94.5%**。余裕は約 32kB のみ → 今後のモジュール追加時は budget 再確認が必須（Phase 4 ログの提案有効: detail ルートの lazy load（`loadComponent`）等）
- chromium はコンテナ内にのみインストール済み（Phase 2〜4 と同様。`docker compose build` し直すと消える → 恒久化は `docker/angular/Dockerfile` への追記を検討）
- M-2 の実 Cognito サインイン → 一覧 / 詳細の実データ目視確認は未実施（認証情報が必要）。本 Phase のモック スクリーンショットは UI レイアウト / レスポンシブの担保であり、実データ描画（特に HTML メールの iframe）は引き続き実データでの最終確認を推奨
- 削除ボタン（`color="warn"`）は DOM の `mat-warn` クラス適用 + テーマトークン（`--mat-sys-error: #ba1a1a` / `error-container: #ffdad6`）の存在で確認済み。本 Phase でスタイル変更なし（Phase 4 スコープ）

### 2026-12-27: Phase 6 完了（アプリ名の一元管理・environment 化）

**変更ファイル:**

| ファイル | 内容 |
|---|---|
| `front/core/src/environments/environment.development.ts` | `mailAppName: 'example-mail.net'` を追加（6-a）。**gitignore 対象のためコミットされない（ローカルのみ）** |
| `front/core/src/environments/environment.ts` / `environment.production.ts` / `environment.production-saintsouth.ts` / `environment.production-sugimuracraft.ts` | 同プロパティを追加（6-a。いずれも gitignore 対象）。型整合のため必須（後述の設計判断参照） |
| `front/core/src/environments/environment.sample.ts` | 同プロパティを追加（6-a。**git 追跡される唯一の environment ファイル**。README のコピー運用で形状が揃う） |
| `front/core/src/app/app.component.ts` | `title = environment.mailAppName` 参照に変更。コンストラクタで `document.title` に反映（6-b） |
| `front/core/src/app/components/auth/signin/signin.component.ts` / `.html` | `protected appName = environment.mailAppName` を追加。テンプレートの固定文字列 → `{{ appName }}`（6-b） |
| `front/core/src/app/components/auth/forgot-password/forgot-password.component.ts` / `.html` | 同上（6-b） |
| `front/core/src/app/components/auth/renew-password/renew-password.component.ts` / `.html` | 同上（6-b） |
| `front/core/src/app/components/email/email-list/email-list.component.ts` / `.html` | ツールバーの `.mail-toolbar__title` の固定文字列 → `{{ appName }}`（6-b） |

**設計判断:**

- **プロパティ名**: 依頼文の `$.mailppName` は `mailAppName`（'A' 脱落のタイポと解釈）として採用
- **6 environment ファイルすべてに追加**: fileReplacements により production ビルドは `environment.production.ts`、karma テストはベースの `environment.ts`（test ビルドには fileReplacements なし）を使うため、development のみに追加すると prod ビルド・テストで型エラー（プロパティ不存在）になる。saintsouth / sugimuracraft / sample のバリアントも、README のコピー運用（バリアント → environment.ts）で形状が揃うよう追加
- **値は全ファイル `'example-mail.net'` で統一**: 現状の表示を維持（挙動変更なし）。一元化により、バリアントごとの名称変更は 1 行の修正で可能になる
- **`index.html` の `<title>`**: HTML は TS を参照できないため JS 読み込み前の静的フォールバックとして維持。AppComponent のコンストラクタで `document.title = environment.mailAppName` を実行時に上書きし、タブタイトルも environment 追従にする
- **`appName` はコンポーネントごとの `protected` プロパティとして公開**: email-list の既存慣習（`loaded` 等）に準拠。strictTemplates: true でもテンプレートからの protected アクセスは既存の `codeStep`（forgot-password）/ `loaded`（email-list）で動作実証済み。バンドル余裕が小さいため共通コンポーネント / DI トークンへの抽出は不採用（Phase 5-b と同じ判断）
- **`app.component.spec.ts` のリテラル（`toEqual('example-mail.net')`）は維持**: 期待するサービス名をピニングする回帰防止の役割（ベース environment.ts の値との一致を検証）
- **environment の API URL（`mailapi.*`）は対象外**: エンドポイントであり表示名ではない（別関心事）

**検証結果（コンテナ `front` 内で実施）:**

| # | 項目 | 結果 |
|---|---|---|
| V-1 | 型チェック | ✅ `npx tsc --noEmit -p tsconfig.app.json` エラー 0 |
| V-2 | development ビルド | ✅ 成功（exit 0） |
| V-3 | production ビルド | ✅ 成功（exit 0。**initial total 968.15 kB** < 1mb error budget（94.6%）。Phase 5 の 967.99 kB から +0.16 kB） |
| V-4 | ユニットテスト | ✅ **22 / 22 成功**（`CHROME_BIN=/usr/bin/chromium npx ng test --watch=false --configuration ci`） |
| DOM M-1 / M-5 | headless chromium（`--virtual-time-budget=15000 --dump-dom`） | ✅ signin（`/`）・forgot-password（`/forgot-password`）とも `.auth-brand__name` が `example-mail.net` を描画（`{{ appName }}` 経由）。`<title>example-mail.net</title>` も正常 |
| 提供コード確認 | dev サーバーの `main.js` | ✅ `mailAppName: "example-mail.net"`（environment オブジェクト）+ `this.appName = environment.mailAppName` ×4 + `this.title = environment.mailAppName` を確認 |
| 残存チェック | `grep -rn "example-mail.net" src/`（environments 除く） | ✅ 残るは `index.html` の `<title>`（意図的な静的フォールバック）と spec アサート（意図的）のみ。テンプレートの固定文字列は消滅 |

**残課題 / 次回への引き継ぎ:**

- `environment.development.ts` / `environment.ts` / `environment.production*.ts` は gitignore 対象（既存設計）→ 本変更はコミットされない。git に残るのは `environment.sample.ts` のみ。新しい環境を作る際は sample（またはバリアント）をコピーする運用が従来通り有効
- ng serve は編集後に再起動済み（Phase 5 の教訓: Vite watcher は macOS Docker Desktop 上でホスト側変更を検知しない）。localhost:14200 で稼働中
- email-list ツールバーの `{{ appName }}` は認証が必要ため DOM 検証は未実施（authGuard でサインインへリダイレクト）。認証画面と同一の補間パターンであり、ビルド・テスト・提供コード確認で担保済み
- バンドルサイズ 968.15 kB は error budget（1mb）の 94.6%。Phase 5 とほぼ同水準で余裕は約 32kB
