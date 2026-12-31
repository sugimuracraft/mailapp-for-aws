import { HttpClient } from '@angular/common/http';
import { Injectable, OnDestroy, inject } from '@angular/core';
import { Observable, Subscription, of, switchMap } from 'rxjs';

import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';

/** Slack 通知の送信先種別（ADR-0011 D-2）。 */
export type SlackDestinationType = 'dm' | 'channel';

/** GET /settings/slack のレスポンス（botToken はマスク済み。完全なトークンは返らない）。 */
export interface SlackSettings {
  configured: boolean;
  /** マスク済みトークン（`****<末尾4桁>`）。未連携時は undefined。 */
  botToken?: string;
  teamName?: string;
  destinationType?: SlackDestinationType;
  destinationId?: string;
  updatedAt?: string;
}

/** PUT /settings/slack のリクエストボディ。 */
export interface SlackSettingsRequest {
  botToken: string;
  destinationType: SlackDestinationType;
  destinationId: string;
}

/** POST /settings/slack/test のレスポンス。 */
export interface SlackTestResponse {
  sent: boolean;
}

/**
 * 個人設定 API クライアント（ADR-0011 D-5 / T-12）。
 * EmailService に倣い `environment.api.url` + `JSON.parse(response.body)` の
 * エンベロープ契約（{ statusCode, body: JSON.stringify(...) }）でやり取りする。
 */
@Injectable({
  providedIn: 'root',
})
export class SettingsService implements OnDestroy {
  /** 直近に取得した Slack 設定のキャッシュ（未連携は null）。 */
  public slack: SlackSettings | null;

  private authService = inject(AuthService);
  private subscriptions = new Subscription();

  constructor(private http: HttpClient) {
    this.slack = null;
    // サインアウト時にキャッシュをリセットする（EmailService と同じパターン。
    // 別アカウントでサインインした際に前ユーザーの設定が見えてしまうのを防ぐ）。
    this.subscriptions.add(this.authService.onSignOut$.subscribe(() => this.reset()));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  /** キャッシュされた設定をリセットする。 */
  reset(): void {
    this.slack = null;
  }

  /** Slack 連携状態の取得（マスク済みトークン / teamName / 送信先）。 */
  getSlack$(): Observable<SlackSettings> {
    return this.http.get<any>(`${environment.api.url}/settings/slack`).pipe(
      switchMap((responseData: any) => {
        const value: SlackSettings = JSON.parse(responseData.body);
        this.slack = value;
        return of(value);
      }),
    );
  }

  /** Slack 連携の作成 / 更新（auth.test 検証後に保存）。 */
  putSlack$(request: SlackSettingsRequest): Observable<SlackSettings> {
    return this.http.put<any>(`${environment.api.url}/settings/slack`, request).pipe(
      switchMap((responseData: any) => {
        const value: SlackSettings = JSON.parse(responseData.body);
        this.slack = value;
        return of(value);
      }),
    );
  }

  /** Slack 連携の解除（settings item を削除）。 */
  deleteSlack$(): Observable<SlackSettings> {
    return this.http.delete<any>(`${environment.api.url}/settings/slack`).pipe(
      switchMap((responseData: any) => {
        const value: SlackSettings = JSON.parse(responseData.body);
        this.slack = null;
        return of(value);
      }),
    );
  }

  /** テスト通知の送信（保存済み設定の送信先へエンドツーエンド確認）。 */
  testSlack$(): Observable<SlackTestResponse> {
    return this.http.post<any>(`${environment.api.url}/settings/slack/test`, {}).pipe(
      switchMap((responseData: any) => {
        const value: SlackTestResponse = JSON.parse(responseData.body);
        return of(value);
      }),
    );
  }
}