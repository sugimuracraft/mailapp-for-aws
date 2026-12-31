import { Component, OnDestroy, OnInit, inject, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatRadioModule } from '@angular/material/radio';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';

import {
  SlackDestinationType,
  SlackSettings,
  SettingsService,
} from '../../../services/settings/settings.service';

/**
 * 個人設定画面（ADR-0011 D-1 / T-13）。
 * MVP は「Slack 通知」セクションのみ（連携の入力・編集・解除・テスト通知）。
 * セクション追加可能な構成にする（D-4 のネスト構造と同じ考え方）。
 */
@Component({
  selector: 'app-settings',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatRadioModule,
    MatSnackBarModule,
    MatToolbarModule,
    MatTooltipModule,
  ],
  templateUrl: './settings.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './settings.component.scss',
})
export class SettingsComponent implements OnInit, OnDestroy {
  /** Slack 通知フォーム（reactive form。signin 等と同 style）。 */
  protected slackForm: FormGroup;
  /** 保存済みの連携状態（null = 未連携）。 */
  protected slackSettings: SlackSettings | null;
  /** 初回ロード完了フラグ（未連携とロード中の誤表示を防ぐ）。 */
  protected loaded: boolean;
  /**
   * 初回取得の失敗フラグ（レビュー後修正4・2026-12-31）。
   * 取得失敗を「未連携」と区別する。連携済みユーザーで GET が失敗すると
   * slackSettings は null のままになるが、実際の Slack 連携は解除されていないため、
   * 「未連携です」と表示してはならない（独立した失敗状態 + 再取得操作を表示する）。
   */
  protected loadFailed: boolean;
  /** API 処理中のフラグ（ボタン連打防止）。 */
  protected saving: boolean;
  protected testing: boolean;
  protected deleting: boolean;
  /** 連携解除の確認状態（インライン確認。MatDialog は導入しない）。 */
  protected confirmingDelete: boolean;

  private snackbar = inject(MatSnackBar);
  private subscriptions = new Subscription();

  constructor(
    private settingsService: SettingsService,
    private formBuilder: FormBuilder,
    private router: Router,
  ) {
    this.slackForm = this.formBuilder.group({
      botToken: ['', Validators.required],
      destinationType: ['dm' as SlackDestinationType, Validators.required],
      destinationId: ['', Validators.required],
    });
    this.slackSettings = null;
    this.loaded = false;
    this.loadFailed = false;
    this.saving = false;
    this.testing = false;
    this.deleting = false;
    this.confirmingDelete = false;
  }

  ngOnInit(): void {
    this.loadSlackSettings();
  }

  /** Slack 連携状態の取得（初回ロードと失敗時の再取得で共用する）。 */
  private loadSlackSettings(): void {
    this.subscriptions.add(this.settingsService.getSlack$().subscribe({
      next: (settings) => this.handleSettingsLoaded(settings),
      error: (error) => {
        // 取得失敗時も loaded = true とし、その後の保存は許可する（従来動作の維持）。
        // ただし loadFailed = true で「未連携」とは独立した失敗状態として表示する
        // （レビュー後修正4: 実際の Slack 連携は解除されていないため「未連携です」を出さない）。
        this.loaded = true;
        this.loadFailed = true;
        this.showError(error, '設定の取得に失敗しました。');
      },
    }));
  }

  /** 再取得（取得失敗時に表示するボタンから呼ぶ）。 */
  protected retryLoad(): void {
    // 保存中 / 解除中は再取得しない（古い GET 応答が最新状態を上書きするのを防ぐ）。
    if (this.saving || this.deleting) {
      return;
    }
    this.loadFailed = false;
    // 再取得中は未ロード扱い（完了まで保存をブロック。PUT 結果を古い GET が
    // 上書きする競合 — レビュー後修正3 と同種 — を防ぐ）。
    // 成功時は handleSettingsLoaded で loaded = true、失敗時は error ハンドラが戻す。
    this.loaded = false;
    this.loadSlackSettings();
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  protected backToEmails(): void {
    this.router.navigate(['/emails']);
  }

  protected toSlackManual(): void {
    this.router.navigate(['/help/slack']);
  }

  /** 送信先種別のラベル表示用。 */
  protected destinationTypeLabel(type: SlackDestinationType | undefined): string {
    return type === 'channel' ? 'チャンネル' : 'DM';
  }

  /** Slack 連携の保存（PUT）。invalid_auth 等は保存されない（D-3）。 */
  protected saveSlack(): void {
    // !loaded: 初回取得が完了するまで保存を開始しない（レビュー後修正3・2026-12-31）。
    //   待機中の初回 GET が PUT 成功後に古い {configured:false} を返すと、
    //   保存済みの表示が未連携に上書きされテスト通知ボタンが消える。
    //   取得失敗時は error ハンドラで loaded = true になるため、その後の保存は可能。
    // deleting: 連携解除と相互排除（レビュー後修正3・2026-12-31）。
    //   解除成功後に待機中の保存が完了すると、削除した設定が再作成される。
    if (this.slackForm.invalid || this.saving || this.deleting || !this.loaded) {
      return;
    }
    const { botToken, destinationType, destinationId } = this.slackForm.value;
    this.saving = true;
    this.subscriptions.add(
      this.settingsService.putSlack$({ botToken, destinationType, destinationId }).subscribe({
        next: (settings) => {
          this.saving = false;
          this.handleSettingsLoaded(settings);
          // トークンはマスクで再表示できないため入力欄を空にする（再保存時は再入力）。
          this.slackForm.patchValue({ botToken: '' });
          this.snackbar.open('Slack 連携を保存しました。', 'OK', { duration: 3000 });
        },
        error: (error) => {
          this.saving = false;
          this.showError(error, 'Slack 連携の保存に失敗しました。');
        },
      }),
    );
  }

  /** テスト通知の送信（POST /settings/slack/test）。 */
  protected testSlack(): void {
    if (this.testing || !this.slackSettings?.configured) {
      return;
    }
    this.testing = true;
    this.subscriptions.add(
      this.settingsService.testSlack$().subscribe({
        next: () => {
          this.testing = false;
          this.snackbar.open('テスト通知を送信しました。Slack を確認してください。', 'OK', { duration: 3000 });
        },
        error: (error) => {
          this.testing = false;
          this.showError(error, 'テスト通知の送信に失敗しました。');
        },
      }),
    );
  }

  /** 連携解除の確認（インライン）を表示する。 */
  protected askDeleteSlack(): void {
    this.confirmingDelete = true;
  }

  /** 連携解除の確認をキャンセルする。 */
  protected cancelDeleteSlack(): void {
    this.confirmingDelete = false;
  }

  /** Slack 連携の解除（DELETE）。 */
  protected deleteSlack(): void {
    // saving: 保存と相互排除（レビュー後修正3・2026-12-31）。
    //   保存中でも解除を開始すると、待機中の保存が解除成功後に完了して
    //   削除した設定が再作成される（連携がユーザーの意図に反して有効になる）。
    if (this.deleting || this.saving) {
      return;
    }
    this.deleting = true;
    this.subscriptions.add(
      this.settingsService.deleteSlack$().subscribe({
        next: () => {
          this.deleting = false;
          this.confirmingDelete = false;
          this.slackSettings = null;
          this.slackForm.reset({ botToken: '', destinationType: 'dm', destinationId: '' });
          this.snackbar.open('Slack 連携を解除しました。', 'OK', { duration: 3000 });
        },
        error: (error) => {
          this.deleting = false;
          this.showError(error, 'Slack 連携の解除に失敗しました。');
        },
      }),
    );
  }

  private handleSettingsLoaded(settings: SlackSettings): void {
    this.loaded = true;
    // 取得成功（初回 / 再取得 / 失敗後の保存成功）時は失敗状態をクリアする。
    this.loadFailed = false;
    this.slackSettings = settings;
    if (settings.configured) {
      // 送信先は編集可能な状態で初期表示する（トークンはマスクのみで再入力不可）。
      this.slackForm.patchValue({
        destinationType: settings.destinationType ?? 'dm',
        destinationId: settings.destinationId ?? '',
      });
    }
  }

  /**
   * エラーを snackbar で表示する（T-13）。
   * invalid_auth / channel_not_found 等の Slack エラーはマニュアルへの誘導を添える。
   * Lambda は {statusCode, body: JSON.stringify({message})} のエンベロープを返すため、
   * HttpErrorResponse.error から message を取り出す。
   */
  private showError(error: any, fallback: string): void {
    const detail = this.extractErrorMessage(error);
    console.error('settings api error:', error);
    const ref = this.snackbar.open(`${fallback} ${detail}`.trim(), 'マニュアルを開く', {
      duration: 8000,
    });
    ref.onAction().subscribe(() => this.toSlackManual());
  }

  private extractErrorMessage(error: any): string {
    const envelope = error?.error;
    if (envelope && typeof envelope.body === 'string') {
      try {
        const payload = JSON.parse(envelope.body);
        if (payload?.message) {
          return payload.message;
        }
      } catch {
        // 非 JSON ボディはフォールバックに任せる。
      }
    }
    return error?.message ?? '';
  }
}