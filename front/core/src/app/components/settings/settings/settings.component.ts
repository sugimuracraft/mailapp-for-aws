import { Component, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatToolbarModule } from '@angular/material/toolbar';

/**
 * 個人設定画面（ADR-0011 D-1 / T-3）。
 * Phase 1 はプレースホルダ（戻る + タイトルのツールバー + 空の本文）。
 * Phase 3（T-13）で「Slack 通知」セクションを実装する。
 */
@Component({
  selector: 'app-settings',
  imports: [MatButtonModule, MatIconModule, MatToolbarModule],
  templateUrl: './settings.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './settings.component.scss',
})
export class SettingsComponent {
  constructor(private router: Router) {}

  protected backToEmails(): void {
    this.router.navigate(['/emails']);
  }
}