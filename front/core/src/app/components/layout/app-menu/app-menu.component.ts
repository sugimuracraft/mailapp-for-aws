import { Component, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';

import { AuthService } from '../../../services/auth/auth.service';

/**
 * ツールバー右端のアプリメニュー（ADR-0011 D-1 / T-1）。
 * メニューアイコン押下で MatMenu を開き、設定 / Slack 通知マニュアル / サインアウトを提供する。
 * SignoutComponent の責務（onSignOut$ 購読 → navigate('/')）を吸収する。
 */
@Component({
  selector: 'app-menu',
  imports: [MatButtonModule, MatDividerModule, MatIconModule, MatMenuModule, MatTooltipModule],
  templateUrl: './app-menu.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './app-menu.component.scss',
})
export class AppMenuComponent implements OnDestroy {
  private subscriptions = new Subscription();

  constructor(
    private authService: AuthService,
    private router: Router,
  ) {
    this.subscriptions.add(this.authService.onSignOut$.subscribe(this.handleSignout.bind(this)));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  protected toSettings(): void {
    this.router.navigate(['/settings']);
  }

  protected toSlackManual(): void {
    this.router.navigate(['/help/slack']);
  }

  protected onSignout(): void {
    this.authService.signout();
  }

  private handleSignout(): void {
    this.router.navigate(['/']);
  }
}