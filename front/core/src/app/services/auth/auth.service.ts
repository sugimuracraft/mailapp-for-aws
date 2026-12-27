import { Injectable, NgZone } from '@angular/core';
import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserPool,
  CognitoUserSession,
} from 'amazon-cognito-identity-js';
import { Observable, Subject, of, switchMap } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface NewPasswordRequiredArgs {
  userAttributes: any;
  requiredAttributes: any;
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  public onError$: Subject<Error>;
  public onNewPasswordRequired$: Subject<NewPasswordRequiredArgs>;
  public onSignIn$: Subject<CognitoUserSession>;
  public onSignOut$: Subject<void>;
  private cognitoUser;
  private sessionUserAttributes: any;
  private userPool: CognitoUserPool;

  constructor(private ngZone: NgZone) {
    this.onError$ = new Subject<Error>();
    this.onNewPasswordRequired$ = new Subject<NewPasswordRequiredArgs>();
    this.onSignIn$ = new Subject<CognitoUserSession>();
    this.onSignOut$ = new Subject<void>();

    const poolData = {
      UserPoolId: environment.cognito.userPoolId, // CognitoユーザープールID
      ClientId: environment.cognito.clientId, // CognitoアプリクライアントID
    };
    this.userPool = new CognitoUserPool(poolData);
    this.cognitoUser = this.userPool.getCurrentUser();

    // サインアウトしないままブラウザを閉じたり、タブが破棄されたりしても
    // セッション状態（cognitoUser / sessionUserAttributes）を確実に破棄する。
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => this.clearSession());
    }
  }

  getCurrentUser$(): Observable<CognitoUserSession | null> {
    return new Observable((observer) => {
      if (!this.cognitoUser) {
        observer.next(null);
        observer.complete();
        return;
      }
      this.cognitoUser.getSession((err: Error | null, session: CognitoUserSession | null) => {
        if (err || !session) {
          this.clearSession();
        }
        observer.next(session);
        observer.complete();
      });
    });
  }

  isSignedin$(): Observable<boolean> {
    return this.getCurrentUser$().pipe(
      switchMap((value: CognitoUserSession | null) => {
        if (!value) return of(false);
        return of(true);
      }),
    );
  }

  signin(username: string, password: string): void {
    const authenticationDetails = new AuthenticationDetails({
      Username: username,
      Password: password,
    });

    this.cognitoUser = new CognitoUser({
      Username: username,
      Pool: this.userPool,
    });

    this.cognitoUser.authenticateUser(authenticationDetails, {
      onSuccess: (session) => this.runInAngularZone(() => this.onSignIn$.next(session)),
      onFailure: (err) => this.runInAngularZone(() => this.onError$.next(err)),
      newPasswordRequired: (userAttributes, requiredAttributes) => {
        // User was signed up by an admin and must provide new
        // password and required attributes, if any, to complete
        // authentication.

        // the api doesn't accept this field back
        delete userAttributes.email_verified;
        delete userAttributes.email;

        // store userAttributes on global variable
        this.sessionUserAttributes = userAttributes;

        this.runInAngularZone(() => {
          this.onNewPasswordRequired$.next({
            userAttributes: userAttributes,
            requiredAttributes: requiredAttributes,
          });
        });
      },
    });
  }

  newPassword(password: string): void {
    if (!this.sessionUserAttributes) {
      this.onError$.next(new Error('Invalid flow, sessionUserAttributes does not exists.'));
      return;
    }
    if (!this.cognitoUser) {
      this.onError$.next(new Error('Invalid flow, cognitoUser does not exists.'));
      return;
    }

    this.cognitoUser.completeNewPasswordChallenge(password, this.sessionUserAttributes, {
      onSuccess: (session) => {
        this.sessionUserAttributes = null;
        this.runInAngularZone(() => this.onSignIn$.next(session));
      },
      onFailure: (err) => {
        this.onError$.next(err);
      },
    });
  }

  /**
   * self-service パスワード再設定（ForgotPassword）フロー:
   * 登録済みメールアドレスに確認コードを送信する。
   */
  forgotPassword$(username: string): Observable<void> {
    const cognitoUser = this.getOrCreateCognitoUser(username);
    return new Observable<void>((observer) => {
      cognitoUser.forgotPassword({
        onSuccess: () => this.runInAngularZone(() => { observer.next(); observer.complete(); }),
        onFailure: (err) => this.runInAngularZone(() => observer.error(err)),
      });
    });
  }

  /**
   * self-service パスワード再設定（ForgotPassword）フロー:
   * 確認コードと新しいパスワードで確定する。
   */
  confirmForgotPassword$(username: string, code: string, newPassword: string): Observable<void> {
    const cognitoUser = this.getOrCreateCognitoUser(username);
    return new Observable<void>((observer) => {
      cognitoUser.confirmPassword(code, newPassword, {
        onSuccess: () => this.runInAngularZone(() => { observer.next(); observer.complete(); }),
        onFailure: (err) => this.runInAngularZone(() => observer.error(err)),
      });
    });
  }

  signout(): void {
    if (!this.cognitoUser) {
      this.clearSession();
      return;
    }
    // トークン失効（revokeTokens）を伴う signOut。enable_token_revocation = true の
    // ため、失効したトークンの検証を API Gateway 側で行える。
    // 失効に失敗してもローカルのセッション破棄は継続する。
    this.cognitoUser.signOut((err?: Error) => {
      if (err) {
        // トークン失効の失敗はユーザー体験を阻害しないためエラーとしては出さず無視する。
      }
      this.runInAngularZone(() => {
        this.clearSession();
        this.onSignOut$.next();
      });
    });
  }

  /**
   * セッション状態を破棄する。signout() / beforeunload / セッション検証失敗から呼ばれる。
   * 画面単位の state（メール一覧キャッシュ等）は onSignOut$ を購読する各サービス側で
   * 破棄する（EmailService.reset() 参照）。
   */
  private clearSession(): void {
    this.cognitoUser = null;
    this.sessionUserAttributes = null;
  }

  private getOrCreateCognitoUser(username: string): CognitoUser {
    if (!this.cognitoUser) {
      this.cognitoUser = new CognitoUser({
        Username: username,
        Pool: this.userPool,
      });
    }
    return this.cognitoUser;
  }

  private runInAngularZone(fn: () => void): void {
    // Cognito SDK のコールバックは Angular ゾーン外で呼ばれるため、
    // 購読側（Router.navigate 等）が変更検知されるようゾーン内に戻す。
    this.ngZone.run(fn);
  }
}
