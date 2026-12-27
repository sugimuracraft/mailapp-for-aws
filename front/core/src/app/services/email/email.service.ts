import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, OnDestroy, inject } from '@angular/core';
import { Observable, Subject, Subscription, of, switchMap } from 'rxjs';

import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';

export interface Email {
  user: string;
  receivedAt: string;
  status: string; // 'new', 'read'
  messageId: string;
  from?: string;
  subject?: string;
  body?: string;
  /** 一覧画面のチェック状態。EmailService.items が唯一のストアとして保持する（ADR-0006 4-a）。 */
  checked?: boolean;
}

export interface EmailLastEvaluatedKey {
  user: string;
  receivedAt: string;
}

export interface EmailListResponse {
  ScannedCount: number;
  Count: number;
  Items: Email[];
  LastEvaluatedKey?: { [param: string]: string };
}

const orderByReceivedAtDesc = (a: Email, b: Email) => {
  return a.receivedAt < b.receivedAt ? 1 : -1;
};

@Injectable({
  providedIn: 'root',
})
export class EmailService implements OnDestroy {
  public count: number;
  public hasNext: boolean;
  public items: Email[] | null; // stored items.
  public lastEvaluatedKey: { [param: string]: string } | null; // if not all items have been retrieved, this value is set.
  public stored: boolean; // whether items retrieve from api or not.
  public totalCount: number;
  /**
   * メール一覧のステータス変化（既読化・削除）を通知する Subject。
   * 一覧画面はこれと items を購読して表示を導出する（画面単位の state は廃止）。
   */
  public onChanged$: Subject<void>;

  private authService = inject(AuthService);
  private subscriptions = new Subscription();

  constructor(private http: HttpClient) {
    this.count = 0;
    this.hasNext = false;
    this.items = null;
    this.lastEvaluatedKey = null;
    this.stored = false;
    this.totalCount = 0;
    this.onChanged$ = new Subject<void>();

    // サインアウト時（およびサインイン成功時）にキャッシュをリセットする。
    // これがないと別アカウントでサインインした際に前ユーザーのメール一覧が見えてしまう。
    this.subscriptions.add(this.authService.onSignOut$.subscribe(() => this.reset()));
    this.subscriptions.add(this.authService.onSignIn$.subscribe(() => this.reset()));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  /**
   * キャッシュされたメール一覧の状態をすべてリセットする。
   */
  reset(): void {
    this.count = 0;
    this.hasNext = false;
    this.items = null;
    this.lastEvaluatedKey = null;
    this.stored = false;
    this.totalCount = 0;
  }

  list$(forceReload: boolean = false): Observable<Email[]> {
    if (this.items && !forceReload) {
      return of(this.items);
    }
    return this.http.get<EmailListResponse>(`${environment.api.url}/emails/`).pipe(
      switchMap((responseData: any) => {
        const value: EmailListResponse = JSON.parse(responseData.body);
        this.count = value.Count;
        if (!value.LastEvaluatedKey) {
          this.hasNext = false;
          this.lastEvaluatedKey = null;
        } else {
          this.hasNext = true;
          this.lastEvaluatedKey = value.LastEvaluatedKey;
        }
        this.items = value.Items.sort(orderByReceivedAtDesc);
        this.stored = true;
        this.totalCount = value.ScannedCount;
        return of(this.items);
      }),
    );
  }

  listNext$(): Observable<Email[]> {
    if (!this.items) {
      return of([]);
    }
    if (!this.lastEvaluatedKey) {
      return of(this.items);
    }
    return this.http
      .get<EmailListResponse>(`${environment.api.url}/emails/`, {
        params: new HttpParams().append('k', this.lastEvaluatedKey['receivedAt']),
      })
      .pipe(
        switchMap((responseData: any) => {
          const value: EmailListResponse = JSON.parse(responseData.body);
          this.count += value.Count;
          if (!value.LastEvaluatedKey) {
            this.hasNext = false;
            this.lastEvaluatedKey = null;
          } else {
            this.hasNext = true;
            this.lastEvaluatedKey = value.LastEvaluatedKey;
          }
          if (!this.items) {
            this.items = [];
          }
          this.items = this.items.concat(value.Items.sort(orderByReceivedAtDesc));
          return of(this.items);
        }),
      );
  }

  retrieve$(messageId: string): Observable<Email> {
    return this.http.get<Email>(`${environment.api.url}/emails/${messageId}/`).pipe(
      switchMap((responseData: any) => {
        const value: Email = JSON.parse(responseData.body);
        // バックエンドの retrieve は未読を既読にする（兼務仕様）。
        // キャッシュ上のステータスも同期し、onChanged$ で一覧へ伝播する。
        this.markRead([value.messageId]);
        return of(value);
      }),
    );
  }

  delete$(messageId: string): Observable<any> {
    return this.http.delete<any>(`${environment.api.url}/emails/${messageId}/`).pipe(
      switchMap((responseData: any) => {
        const value: any = JSON.parse(responseData.body);
        this.remove([messageId]);
        return of(value);
      }),
    );
  }

  /**
   * 指定 messageId のメールを既読にする（キャッシュ上）。
   * bulkRead / detail 表示での既読化を一覧表示へ伝播させるために使う。
   */
  markRead(messageIds: string[]): void {
    if (!this.items) return;
    const idSet = new Set(messageIds);
    this.items.forEach((email) => {
      if (idSet.has(email.messageId)) {
        email.status = 'read';
      }
    });
    this.onChanged$.next();
  }

  /**
   * 指定 messageId のメールをキャッシュから削除する。
   * bulkDelete / detail 削除を一覧表示へ伝播させるために使う。
   */
  remove(messageIds: string[]): void {
    if (!this.items) return;
    const idSet = new Set(messageIds);
    this.items = this.items.filter((email) => !idSet.has(email.messageId));
    this.count = Math.max(0, this.count - messageIds.length);
    this.totalCount = Math.max(0, this.totalCount - messageIds.length);
    this.onChanged$.next();
  }
}
