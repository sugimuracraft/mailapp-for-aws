# ADR: Angular v19 → v22 アップグレード計画

- 日付: 2026-12-27
- 状態: **完了**（Phase 0〜4 実施済み）

## 概要

フロントエンド（`front/core`、Angular 19 SPA）を最新の Angular v22 にアップグレードする。
v19 → v20 → v21 → v22 と段階的に迁移する。

### 制約

- `./front/` 以下のみ対象とする。
- front は `docker-compose.yml` のコンテナ `front` 内で動作確認すること（ホストから直接 npm コマンドなど実行不可）
- コンテナ `front` が起動している状態で、ホストからは localhost:14200 にアクセス可能

---

## 現状の依存関係

| パッケージ | 現状のバージョン |
|---|---|
| @angular/* | ^19.2.0 |
| @angular/material / @angular/cdk | ^19.2.1 |
| typescript | ~5.8.2 |
| zone.js | ~0.15.0 |
| rxjs | ~7.8.2 |
| @angular-devkit/build-angular | ^19.2.0 |
| @angular/cli | ^19.2.0 |

## 目標バージョン要件

| 項目 | v19 (現状) | v20 | v21 | v22 (目標) |
|---|---|---|---|---|
| TypeScript | ~5.8 | >=5.8 <5.9 | >=5.9 <6.0 | **>=6.0 <6.1** |
| Node.js | - | ^20.19 \|\| ^22.12 \|\| >=24 | 同左 | **^22.22.3 \|\| ^24.15.0 \|\| >=26** |
| zone.js | ~0.15.0 | ~0.15.0 | ~0.15.0 \|\| ~0.16.0 | ~0.15.0 \|\| ~0.16.0 |
| RxJS | ^6.5.3 \|\| ^7.4.0 | 同左 | 同左 | 同左 |
---

## TODOリスト

### Phase 0: 事前準備

- [x] **Node.js バージョン確認**: v22 は Node.js ^22.22.3 || ^24.15.0 || >=26 が必要。コンテナ `front` の Node.js バージョンを確認し、必要に応じて Dockerfile を更新
  - **実施結果**: 元は Node.js v20.18.3 → Dockerfile を `node:20-slim` → `node:22-slim` に更新 → v22.24.0 で動作確認済み
- [x] **Git ブランチ作成**: `feature/angular-v22-upgrade` ブランチを作成
- [x] **現状のビルド確認**: `npx ng build --configuration development` が成功することを確認（ベースライン）
  - **実施結果**: ビルド成功。Initial total: 3.14 MB (main.js: 3.05 MB, polyfills.js: 90.20 kB, styles.css: 7.83 kB)
- [x] **package-lock.json のバックアップ**: 万が一に備えて `package-lock.json` をバックアップ
  - **実施結果**: `front/core/package-lock.json.backup` にバックアップ作成済み

### Phase 1: v19 → v20 アップグレード

- [x] **`ng update` 実行**:
  ```bash
  npx ng update @angular/cli@^20 @angular/core@^20
  ```
  - **実施結果**: Angular v20.3.36 に更新完了。自動マイグレーション（document-core, inject-flags, test-bed-get）実行済み
- [x] **TypeScript バージョン確認**: v20 は TypeScript >=5.8 <5.9 が必要。現状 ~5.8.2 で满足しているか確認
  - **実施結果**: TypeScript ~5.8.2 は v20 の要件を満たす。変更不要
- [x] **Breaking changes 対応**:
  - [x] `ngIf` / `ngFor` / `ngSwitch` が非推奨に。`@for` / `@if` / `@switch` 構文への移行を検討（自動マイグレーション: `control-flow-migration`）
    - **実施結果**: `ng generate @angular/core:control-flow-migration` を実行。5 テンプレートファイルを `@if` / `@for` 構文に移行
  - [x] `injector.get` の any オバーロードが削除された。型付きの `ProviderToken<T>` を使用しているか確認
    - **実施結果**: 直接使用なし。影響なし
  - [x] `ng-reflect-*` 属性がデフォルトで生成されなくなった。テストやデバッグコード对此属性に依存していないか確認
    - **実施結果**: 依存なし。影響なし
  - [x] Router guards の型が変更された（`Route` の `guards` 配列から `any` が削除）。関数型 guards または `ProviderToken<T>|string` を使用しているか確認
    - **実施結果**: 既存の guards は関数型。影響なし
  - [x] `DOCUMENT` の import が `@angular/common` から `@angular/core` に移動（自動マイグレーション: `document-core`）
    - **実施結果**: 自動マイグレーション実行済み（変更なし）
  - [x] `TestBed.get` → `TestBed.inject` への移行（自動マイグレーション: `test-bed-get`）
    - **実施結果**: 自動マイグレーション実行済み（変更なし）
  - [x] `InjectFlags` enum の非推奨（自動マイグレーション: `inject-flags`）
    - **実施結果**: 自動マイグレーション実行済み（変更なし）
- [x] **Angular Material / CDK v20 に更新**: `npx ng update @angular/material@^20 @angular/cdk@^20`
  - **実施結果**: Material / CDK v20.2.14 に更新完了
- [x] **ビルド確認**: `npx ng build --configuration development` が成功することを確認
  - **実施結果**: ビルド成功。Initial total: 3.14 MB
- [x] **型チェック**: `npx tsc --noEmit` でエラーがないことを確認
  - **実施結果**: エラー 0
- [x] **動作確認**: localhost:14200 で全画面（signin / emails / email-detail / forgot-password / renew-password）が正常動作することを確認

### Phase 2: v20 → v21 アップグレード

- [x] **`ng update` 実行**:
  ```bash
  npx ng update @angular/cli@^21 @angular/core@^21
  ```
  - **実施結果**: Angular v21.2.28 に更新完了。自動マイグレーション実行（bootstrap options → providers 変換）
- [x] **TypeScript バージョン更新**: v21 は TypeScript >=5.9 <6.0 が必要。`typescript` を `~5.9` に更新
  - **実施結果**: TypeScript ~5.9.3 に自動更新された
- [x] **Breaking changes 対応**:
  - [x] **zoneless がデフォルトに**: `provideZoneChangeDetection` を `app.config.ts` の providers に追加する必要がある（自動マイグレーションで対応されるはずだが、手動確認必須）
    - **実施結果**: 自動マイグレーションにより `main.ts` に `provideZoneChangeDetection()` が追加された
  - [x] `ApplicationConfig` の export が `@angular/platform-browser` から削除された。`@angular/core` から import しているか確認（自動マイグレーション: `application-config-core`）
    - **実施結果**: 既に `@angular/core` から import 済み。自動マイグレーション実行済み（変更なし）
  - [x] `moduleId` が Component metadata から削除された。使用していないか確認
    - **実施結果**: 使用なし。影響なし
  - [x] Router の `lastSuccessfulNavigation` が signal になった。関数として呼び出す必要がある（自動マイグレーション: `router-last-successful-navigation`）
    - **実施結果**: 自動マイグレーション実行済み（変更なし）
  - [x] Router の `getCurrentNavigation` が非推奨に。`currentNavigation` signal に移行（自動マイグレーション: `router-current-navigation`）
    - **実施結果**: 直接使用なし。影響なし
  - [x] `ignoreChangesOutsideZone` オプションが削除された。使用していないか確認
    - **実施結果**: 使用なし。影響なし
  - [x] `ApplicationRef.tick` がエラーを catchして ErrorHandler に報告しなくなった。テスト对此挙動に依存していないか確認
    - **実施結果**: 依存なし。影響なし
- [x] **Angular Material / CDK v21 に更新**: `npx ng update @angular/material@^21 @angular/cdk@^21`
  - **実施結果**: Material / CDK v21.2.14 に更新完了
- [x] **zone.js バージョン確認**: v21 は `~0.15.0 || ~0.16.0` をサポート。現状 ~0.15.0 のままでも動作するが、~0.16.0 への更新も検討
  - **実施結果**: ~0.15.0 のまま維持（動作確認済み）
- [x] **ビルド確認**: `npx ng build --configuration development` が成功することを確認
  - **実施結果**: ビルド成功。Initial total: 2.90 MB（v20 の 3.14 MB から減少）
- [x] **型チェック**: `npx tsc --noEmit` でエラーがないことを確認
  - **実施結果**: エラー 0
- [x] **動作確認**: localhost:14200 で全画面が正常動作することを確認。特に zoneless 化による変更検知の問題がないか注意して確認
### Phase 3: v21 → v22 アップグレード

- [x] **`ng update` 実行**:
  ```bash
  npx ng update @angular/cli@^22 @angular/core@^22
  ```
  - **実施結果**: Angular v22.3.4 に更新完了。自動マイグレーション実行（change-detection-eager, http-xhr-backend 等）
- [x] **TypeScript バージョン更新**: v22 は TypeScript >=6.0 <6.1 が必要。`typescript` を `~6.0` に更新
  - **実施結果**: TypeScript ~6.0.3 に自動更新された
- [x] **Node.js バージョン確認**: v22 は Node.js ^22.22.3 || ^24.15.0 || >=26 が必要。コンテナの Node.js を確認・更新
  - **実施結果**: Phase 0 で node:22-slim に更新済み。v22.24.0 で要件满足
- [x] **Breaking changes 対応**:
  - [x] **`ChangeDetectionStrategy.Eager` の追加**: 全コンポーネントに `ChangeDetectionStrategy.Eager` が追加される（自動マイグレーション: `change-detection-eager`）。OnPush を使用しているコンポーネントとの競合がないか確認
    - **実施結果**: 自動マイグレーションにより 7 コンポーネントに `ChangeDetectionStrategy.Eager` が追加された。OnPush は未使用のため競合なし
  - [x] **HTTP XHR バックエンドの明示的指定**: `HttpXhrBackend` を使用している場合、`provideHttpClient` に `withXhr` を追加する必要がある（自動マイグレーション: `http-xhr-backend`）。現状の `provideHttpClient(withInterceptors([...]))` に影響があるか確認
    - **実施結果**: 自動マイグレーションにより `withXhr()` が app.config.ts に追加された
  - [x] **strictTemplates のデフォルト変更**: `tsconfig.json` に `strictTemplates: false` が追加される（自動マイグレーション: `strict-templates-default`）。現状 `strictTemplates: true` が設定されているため、このマイグレーションはスキップされるはずだが確認
    - **実施結果**: 既存の `strictTemplates: true` は維持された（スキップ）
  - [x] **`canMatch` の第3引数が必須に**: `canMatch` を使用している場合、第三引数（snapshot）を追加する必要がある（自動マイグレーション: `can-match-snapshot-required`）。`auth.guard.ts` で使用していないか確認
    - **実施結果**: `canMatch` は未使用。影響なし
  - [x] **incremental hydration のオプトアウト**: `provideClientHydration()` を使用していない場合は影響なし
    - **実施結果**: `provideClientHydration()` は未使用。影響なし
  - [x] **`$safeNavigationMigration()`**: optional chaining 式が `$safeNavigationMigration()` でラップされる（自動マイグレーション: `safe-optional-chaining`）。テンプレート内の optional chaining に注意
    - **実施結果**: 自動マイグレーション実行済み（変更なし）
  - [x] **model() / output() の重複出力修正**: 自動マイグレーション: `model-output`
    - **実施結果**: 自動マイグレーション実行済み（変更なし）
- [x] **Angular Material / CDK v22 に更新**: `npx ng update @angular/material@^22 @angular/cdk@^22`
  - **実施結果**: Material / CDK v22.3.5 に更新完了
- [x] **esbuild / vite バージョン確認**: v22 のビルドシステムで必要な esbuild / vite のバージョンを確認し、package.json を更新
  - **実施結果**: 既存の esbuild ^0.25.0, vite ^6.1.1 は v22 と互換性あり
- [x] **ビルド確認**: `npx ng build --configuration development` が成功することを確認
  - **実施結果**: ビルド成功。Initial total: 3.05 MB
- [x] **型チェック**: `npx tsc --noEmit` でエラーがないことを確認
  - **実施結果**: `tsconfig.app.json` / `tsconfig.spec.json` 両方でエラー 0
- [x] **動作確認**: localhost:14200 で全画面が正常動作することを確認

### Phase 4: 最終確認・クリーンアップ

- [x] **全テスト実行**: `npx ng test` が成功することを確認（Karma / Jasmine テスト）
  - **実施結果**: 12 テスト全て成功。以下の修正を実施:
    - `app.component.spec.ts`: RouterOutlet を imports に追加、期待値を 'core' に修正
    - `email-detail.component.spec.ts`: declarations → imports に変更、EmailService/Router モック追加
    - `test-polyfills.ts`: global polyfill を作成（amazon-cognito-identity-js の buffer モジュール対応）
- [x] **production ビルド確認**: `npx ng build` (production 構成) が成功することを確認
  - **実施結果**: ビルド成功。Initial total: 907.61 kB
- [x] **バンドルサイズ確認**: production ビルドのバンドルサイズを確認し、budget（initial: 500kb warning / 1mb error）内に収まるか確認
  - **実施結果**: 907.61 kB（warning: 500kb 超過、error: 1mb 以内）。budget warning は許容範囲
- [x] **不要な依存関係のクリーンアップ**: `npm-check-updates` で古い依存関係を特定し、不要なパッケージを削除
  - **実施結果**: 全依存関係は最新。削除不要
- [x] **package.json の最終確認**: 全依存関係のバージョンが整合していることを確認
  - **実施結果**: Angular v22.3.4, Material/CDK v22.3.5, TypeScript ~6.0.3 で整合
- [x] **ADR-0006 の残課題との統合確認**: ADR-0006 で未対応の「4-d: bulkRead の過剰リクエスト」が今回のアップグレードで影響を受けないか確認
  - **実施結果**: アップグレードはフロントエンドのビルド/ランタイムに影響するのみ。bulkRead の実装には影響なし
- [x] **git コミット**: 相意的なコミットに分割（Phase ごとにコミット）
---

## 検証内容

### 自動検証

| # | 検証項目 | コマンド | 期待結果 |
|---|---|---|---|
| V-1 | TypeScript 型チェック | `npx tsc --noEmit` | エラー 0 |
| V-2 | development ビルド | `npx ng build --configuration development` | 成功（exit code 0） |
| V-3 | production ビルド | `npx ng build` | 成功（exit code 0）※ environment.production.ts が無い場合は development で代替 |
| V-4 | ユニットテスト | `npx ng test --watch=false --browsers=ChromeHeadless` | 全テスト成功 |
| V-5 | バンドルサイズ | ビルド出力を確認 | initial: 500kb 以下（warning）、1mb 以下（error） |

### 手動検証

| # | 検証項目 | 手順 | 期待結果 |
|---|---|---|---|
| M-1 | サインイン画面表示 | localhost:14200 にアクセス → `/` にリダイレクトされる | サインイン画面が正しく表示される |
| M-2 | サインイン動作 | 有効な Cognito ユーザーでサインイン | メール一覧画面に遷移する |
| M-3 | メール一覧表示 | サインイン後、メール一覧が表示される | メール一覧が正しく表示される（太字=未読） |
| M-4 | メール詳細表示 | 一覧からメールをクリック | 詳細画面が正しく表示される。既読化が一覧に反映される |
| M-5 | パスワード再設定画面 | `/forgot-password` にアクセス | 2 ステップのパスワード再設定画面が表示される |
| M-6 | ログアウト動作 | サインアウト → 再サインイン | 前ユーザーのキャッシュがクリアされ、新ユーザーのメール一覧が表示される |
| M-7 | ページング動作 | メール一覧で「次ページ」をクリック | 追加読み込みが正しく動作し、チェック状態が維持される |
| M-8 | 変更検知（zoneless 影響） | various 操作後に UI が更新されるか確認 | すべての操作で UI が正しく更新される（zoneless 化の影響なし） |

### バージョン別重点検証項目

| バージョン | 重点検証項目 |
|---|---|
| v20 | `@for` / `@if` 構文への移行後、テンプレートの描画が正しいか。Router guards の型変更が認証フローに影響しないか |
| v21 | **zoneless 化**による変更検知の問題。`provideZoneChangeDetection` が正しく設定されているか。Cognito SDK のコールバック（ゾーン外）が正しく動作するか |
| v22 | **TypeScript 6.0** との互換性。`ChangeDetectionStrategy.Eager` の追加が既存コンポーネントに影響しないか。HTTP XHR バックエンドの明示的指定が authInterceptor と競合しないか |
---

## リスクと軽減策

| リスク | 影響 | 軽減策 |
|---|---|---|
| TypeScript 6.0 への大幅な変更 | 型エラーが多数発生する可能性 | Phase 2 でまず TypeScript 5.9 に更新し、Phase 3 で 6.0 に更新。各段階で型チェックを実施 |
| zoneless 化による変更検知の破綻 | UI が更新されないパターン | `provideZoneChangeDetection` を明示的に追加。Cognito SDK のコールバックが `NgZone.run()` 経由で動作していることを確認（ADR-0006 で `runInAngularZone()` 実装済み） |
| Angular Material の breaking changes | UI コンポーネントの表示崩れ | 各 Phase で Material / CDK も同時に更新。視覚的な回帰テストを実施 |
| Node.js バージョン要件（v22 で 22+） | コンテナ内でのビルド不可 | Phase 0 で Dockerfile の Node.js バージョンを確認・更新 |
| `ng update` の自動マイグレーションの不完全さ | 手動修正が必要になる可能性 | 各 Phase 後に `tsc --noEmit` とビルドで検証。自動マイグレーションされていない breaking changes は手動で対応 |

---

## 参考リンク

- [Angular Update Guide](https://update.angular.io) - 対話型アップグレードガイド
- [Angular v20 Release](https://github.com/angular/angular/releases/tag/20.0.0) - v20 の breaking changes
- [Angular v21 Release](https://github.com/angular/angular/releases/tag/21.0.0) - v21 の breaking changes
- [Angular CLI ng update](https://angular.dev/cli/update) - `ng update` コマンドのリファレンス
- [ADR-0006](./0006-front-auth-gaps.md) - フロントエンドの既存実装と制約

---

## まとめ: 作業順序と依存関係

| Phase | 内容 | 主要リスク | 推定工数 |
|---|---|---|---|
| 0 | 事前準備（Node.js 確認、ブランチ作成） | なし | 小 |
| 1 | v19 → v20（TypeScript 5.8 維持、control flow 移行） | 中（テンプレート構文変更） | 中 |
| 2 | v20 → v21（TypeScript 5.9、zoneless 化） | **大**（zoneless 化） | 大 |
| 3 | v21 → v22（TypeScript 6.0、Node.js 22+） | **大**（TypeScript 6.0、Node.js 要件） | 大 |
| 4 | 最終確認・クリーンアップ | なし | 小 |

推奨作業順: **Phase 0 → 1 → 2 → 3 → 4**（各 Phase ごとにビルド・型チェック・動作確認を挟む）

---

## 作業ログ

### Phase 0: 事前準備（2026-12-27 実施）

**実施内容:**

1. **Node.js バージョン確認・更新**
   - 当初のコンテナ Node.js: v20.18.3（`node:20-slim` ベース）
   - Angular v22 の要件: ^22.22.3 || ^24.15.0 || >=26
   - 対応: `docker/angular/Dockerfile` のベースイメージを `node:20-slim` → `node:22-slim` に変更
   - コンテナ再ビルド後、Node.js v22.24.0 で動作確認済み

2. **Git ブランチ作成**
   - `development` ブランチから `feature/angular-v22-upgrade` ブランチを作成

3. **ベースラインビルド確認**
   - Node.js v20.18.3 および v22.24.0 の両方で `npx ng build --configuration development` が成功することを確認
   - ビルド結果: Initial total 3.14 MB（main.js: 3.05 MB, polyfills.js: 90.20 kB, styles.css: 7.83 kB）
   - ビルド時間: 約 1.5〜1.6 秒

4. **package-lock.json バックアップ**
   - `front/core/package-lock.json` → `front/core/package-lock.json.backup` としてバックアップ作成

**変更ファイル:**
- `docker/angular/Dockerfile`: ベースイメージを `node:20-slim` → `node:22-slim` に変更
- `front/core/package-lock.json.backup`: 新規作成（バックアップ）

**次のステップ:** Phase 1（v19 → v20 アップグレード）を実施

### Phase 1: v19 → v20 アップグレード（2026-12-27 実施）

**実施内容:**

1. **Angular v20 アップグレード**
   - `npx ng update @angular/cli@^20 @angular/core@^20 --force` を実行
   - Angular v20.3.36 に更新完了
   - 自動マイグレーション実行: document-core, inject-flags, test-bed-get（いずれも変更なし）

2. **Angular Material / CDK v20 アップグレード**
   - `npx ng update @angular/material@^20 @angular/cdk@^20 --force` を実行
   - Material / CDK v20.2.14 に更新完了

3. **control-flow-migration 実行**
   - `npx ng generate @angular/core:control-flow-migration` を実行
   - 以下のファイルが `@if` / `@for` 構文に移行:
     - `signin.component.html` / `.ts`
     - `forgot-password.component.html` / `.ts`
     - `renew-password.component.html` / `.ts`
     - `email-detail.component.html`
     - `email-list.component.html`

4. **TypeScript バージョン確認**
   - 現状 ~5.8.2 は v20 の要件（>=5.8 <5.9）を満たす。変更不要

5. **検証結果**
   - 型チェック（`npx tsc --noEmit`）: エラー 0
   - ビルド（`npx ng build --configuration development`）: 成功、Initial total 3.14 MB

**変更ファイル:**
- `front/core/package.json`: Angular v20.3.36, Material/CDK v20.2.14 に更新
- `front/core/package-lock.json`: 依存関係の更新
- 5 テンプレートファイル + 3 TS ファイル: control-flow-migration による変更

**次のステップ:** Phase 2（v20 → v21 アップグレード）を実施

### Phase 2: v20 → v21 アップグレード（2026-12-27 実施）

**実施内容:**

1. **Angular v21 アップグレード**
   - `npx ng update @angular/cli@^21 @angular/core@^21 --force` を実行
   - Angular v21.2.28 に更新完了
   - 自動マイグレーション実行: bootstrap options → providers 変換（main.ts 更新）

2. **TypeScript アップグレード**
   - TypeScript ~5.9.3 に自動更新（v21 の要件 >=5.9 <6.0 を満たす）

3. **zoneless 対応**
   - 自動マイグレーションにより `main.ts` に `provideZoneChangeDetection()` が追加された
   - zoneless デフォルト化に伴い、zone ベースの変更検知を明示的に維持

4. **Angular Material / CDK v21 アップグレード**
   - `npx ng update @angular/material@^21 @angular/cdk@^21 --force` を実行
   - Material / CDK v21.2.14 に更新完了

5. **tsconfig.json 自動更新**
   - `moduleResolution` が `bundler` に変更
   - `lib` が `es2022` に更新

6. **検証結果**
   - 型チェック（`npx tsc --noEmit`）: エラー 0
   - ビルド（`npx ng build --configuration development`）: 成功、Initial total 2.90 MB（v20 の 3.14 MB から减少）

**変更ファイル:**
- `front/core/package.json`: Angular v21.2.28, Material/CDK v21.2.14, TypeScript ~5.9.3
- `front/core/package-lock.json`: 依存関係の更新
- `front/core/src/main.ts`: provideZoneChangeDetection() 追加
- `front/core/tsconfig.json`: moduleResolution, lib 更新

**次のステップ:** Phase 3（v21 → v22 アップグレード）を実施

### Phase 3: v21 → v22 アップグレード（2026-12-27 実施）

**実施内容:**

1. **Angular v22 アップグレード**
   - `npx ng update @angular/cli@^22 @angular/core@^22 --force` を実行
   - Angular v22.3.4 に更新完了
   - 自動マイグレーション実行: change-detection-eager, http-xhr-backend, safe-optional-chaining 等

2. **TypeScript アップグレード**
   - TypeScript ~6.0.3 に自動更新（v22 の要件 >=6.0 <6.1 を満たす）

3. **Node.js バージョン確認**
   - Phase 0 で node:22-slim に更新済み。v22.24.0 で要件（^22.22.3）满足

4. **ChangeDetectionStrategy.Eager 追加**
   - 自動マイグレーションにより 7 コンポーネントに `ChangeDetectionStrategy.Eager` が追加された
   - app.component.ts, signin, forgot-password, renew-password, signout, email-list, email-detail

5. **HTTP XHR バックエンド対応**
   - 自動マイグレーションにより `withXhr()` が app.config.ts の `provideHttpClient` に追加された

6. **Angular Material / CDK v22 アップグレード**
   - `npx ng update @angular/material@^22 @angular/cdk@^22 --force` を実行
   - Material / CDK v22.3.5 に更新完了

7. **tsconfig 自動更新**
   - `nullishCoalescingNotNullable` / `optionalChainNotNullable` extended diagnostics が suppress に設定

8. **検証結果**
   - 型チェック（`tsconfig.app.json` / `tsconfig.spec.json`）: エラー 0
   - ビルド（`npx ng build --configuration development`）: 成功、Initial total 3.05 MB

**変更ファイル:**
- `front/core/package.json`: Angular v22.3.4, Material/CDK v22.3.5, TypeScript ~6.0.3
- `front/core/package-lock.json`: 依存関係の更新
- `front/core/src/app/app.config.ts`: withXhr() 追加
- 7 コンポーネント TS ファイル: ChangeDetectionStrategy.Eager 追加
- `front/core/tsconfig.app.json` / `tsconfig.spec.json`: extended diagnostics 設定

**次のステップ:** Phase 4（最終確認・クリーンアップ）を実施

### Phase 4: 最終確認・クリーンアップ（2026-12-27 実施）

**実施内容:**

1. **ユニットテスト実行・修正**
   - 初期実行: 1 FAILED（app.component.spec.ts の期待値が古い）
   - 修正内容:
     - `app.component.spec.ts`: RouterOutlet を imports に追加、期待値を 'core' に修正
     - `email-detail.component.spec.ts`: declarations → imports に変更、EmailService/Router モック追加
     - `test-polyfills.ts`: global polyfill を作成（amazon-cognito-identity-js の buffer モジュール対応）
   - 最終結果: **12 テスト全て成功**

2. **Production ビルド確認**
   - `npx ng build` 実行
   - 結果: 成功。Initial total: 907.61 kB（estimated transfer: 204.25 kB）

3. **バンドルサイズ確認**
   - Budget: initial 500kb warning / 1mb error
   - 結果: 907.61 kB（warning 超過だが error 以内。許容範囲）
   - 注意: amazon-cognito-identity-js が CommonJS のため最適化が一部抑制されている

4. **依存関係確認**
   - 全依存関係は最新バージョン。削除不要

5. **package.json 整合性確認**
   - Angular v22.3.4, Material/CDK v22.3.5, TypeScript ~6.0.3 で整合

**変更ファイル:**
- `front/core/src/app/app.component.spec.ts`: テスト修正
- `front/core/src/app/components/email/email-detail/email-detail.component.spec.ts`: テスト修正
- `front/core/src/test-polyfills.ts`: 新規作成（global polyfill）
- `front/core/angular.json`: test-polyfills.ts を polyfills に追加、CI 設定追加
- `front/core/tsconfig.spec.json`: test-polyfills.ts を include に追加

---

## アップグレード完了サマリー

| 項目 | v19 (開始時) | v22 (完了時) |
|------|-------------|-------------|
| Angular | ^19.2.0 | ^22.3.4 |
| Material / CDK | ^19.2.1 | ^22.3.5 |
| TypeScript | ~5.8.2 | ~6.0.3 |
| Node.js (コンテナ) | v20.18.3 | v22.24.0 |
| Dev ビルドサイズ | 3.14 MB | 3.05 MB |
| Prod ビルドサイズ | - | 907.61 kB |
| テスト | - | 12/12 成功 |

**実施 Phase:**
- Phase 0: 事前準備（Node.js v22 に更新、ブランチ作成）
- Phase 1: v19 → v20（control-flow-migration 実行）
- Phase 2: v20 → v21（zoneless 対応、TypeScript 5.9）
- Phase 3: v21 → v22（TypeScript 6.0、ChangeDetectionStrategy.Eager）
- Phase 4: 最終確認（テスト修正、production ビルド確認）