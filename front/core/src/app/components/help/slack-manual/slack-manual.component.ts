import { Component, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatToolbarModule } from '@angular/material/toolbar';

/**
 * Slack 通知マニュアル（ADR-0011 D-7 / T-3）。
 * Phase 1 はプレースホルダ（戻る + タイトルのツールバー + 空の本文）。
 * Phase 4（T-15）で静的コンテンツを実装する。
 */
@Component({
  selector: 'app-slack-manual',
  imports: [MatButtonModule, MatIconModule, MatToolbarModule],
  templateUrl: './slack-manual.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './slack-manual.component.scss',
})
export class SlackManualComponent {
  constructor(private router: Router) {}

  protected backToEmails(): void {
    this.router.navigate(['/emails']);
  }
}