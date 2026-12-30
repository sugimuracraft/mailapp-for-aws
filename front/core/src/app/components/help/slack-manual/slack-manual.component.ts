import { Component, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatToolbarModule } from '@angular/material/toolbar';

/**
 * Slack 通知マニュアル（ADR-0011 D-7 / T-15）。
 * 静的 HTML テンプレート（API 呼び出しなし）。D-7 アウトラインの全セクション
 * （概要 / 前提 / 手順 1〜4 / 連携の解除・再連携 / トラブルシュート / セキュリティ注意）を含む。
 */
@Component({
  selector: 'app-slack-manual',
  imports: [MatButtonModule, MatCardModule, MatIconModule, MatToolbarModule],
  templateUrl: './slack-manual.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './slack-manual.component.scss',
})
export class SlackManualComponent {
  /**
   * マニュアル手順 1 で提示する app manifest の例（D-7）。
   * テンプレートに JSON を直接書くと Angular テンプレートパーサが `{...}` を式と
   * 誤解釈するため（Angular 22 で Parser Error: Unexpected token ':'）、
   * プロパティとして保持し補間で描画する。
   *
   * 2026-12-30 修正: `features.bot_user` を追加。bot スコープ
   * （oauth_config.scopes.bot）を宣言する際に bot user 定義が必須で、
   * 欠如すると Slack が `OAuth requires bot_user` で拒否する（V-8 で実測）。
   * 公式スキーマ: https://docs.slack.dev/reference/app-manifest
   */
  protected readonly manifestExample = `{
  "display_information": {
    "name": "Example Mail"
  },
  "features": {
    "bot_user": {
      "display_name": "Example Mail",
      "always_online": true
    }
  },
  "oauth_config": {
    "scopes": {
      "bot": ["chat:write", "im:write"]
    }
  },
  "settings": {
    "org_deploy_enabled": false,
    "socket_mode_enabled": false,
    "token_rotation_enabled": false
  }
}`;

  constructor(private router: Router) {}

  protected backToEmails(): void {
    this.router.navigate(['/emails']);
  }

  /** ページ内から設定画面へ遷移するリンク（D-7 / T-15）。 */
  protected toSettings(): void {
    this.router.navigate(['/settings']);
  }
}