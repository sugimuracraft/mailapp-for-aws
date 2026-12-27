import { Component, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Subscription } from 'rxjs';

import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../services/auth/auth.service';

/**
 * self-service パスワード再設定（ForgotPassword）フロー。2 ステップ構成:
 * 1. ユーザー名入力 → 登録済みメールアドレスへ確認コード送信（forgotPassword$）
 * 2. 確認コード + 新パスワード入力 → 確定（confirmForgotPassword$）
 */
@Component({
  selector: 'app-forgot-password',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
  ],
  templateUrl: './forgot-password.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './forgot-password.component.scss',
})
export class ForgotPasswordComponent implements OnDestroy {
  /** サービス名（ADR-0008 Phase 6）: environment.mailAppName を参照する。 */
  protected appName = environment.mailAppName;

  errorMessage: string;
  successMessage: string;
  /** true のとき確認コード + 新パスワード入力ステップを表示する。 */
  protected codeStep: boolean;
  requestForm: FormGroup;
  confirmForm: FormGroup;

  private subscriptions = new Subscription();

  constructor(
    private authService: AuthService,
    private formBuilder: FormBuilder,
    private router: Router,
  ) {
    this.errorMessage = '';
    this.successMessage = '';
    this.codeStep = false;
    this.requestForm = this.formBuilder.group({
      username: ['', [Validators.required]],
    });
    this.confirmForm = this.formBuilder.group({
      code: ['', [Validators.required]],
      password: ['', [Validators.required]],
      passwordConfirm: ['', [Validators.required]],
    });

    this.subscriptions.add(this.authService.onError$.subscribe(this.handleError.bind(this)));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  /** ステップ1: 確認コード送信をリクエストする。 */
  onRequestCode(): void {
    this.errorMessage = '';
    this.successMessage = '';
    const formData = this.requestForm.value;
    // エラーは subscribe 側で表示する（onError$ は他フローと共有のため）。
    this.subscriptions.add(
      this.authService.forgotPassword$(formData.username).subscribe({
        next: () => {
          this.codeStep = true;
          this.successMessage = '確認コードを登録済みメールアドレスに送信しました。';
        },
        error: (err) => this.handleError(err),
      }),
    );
  }

  /** ステップ2: 確認コードと新パスワードで再設定を確定する。 */
  onConfirm(): void {
    this.errorMessage = '';
    const formData = this.confirmForm.value;
    if (formData.password !== formData.passwordConfirm) {
      this.errorMessage = 'password does not match.';
      return;
    }
    // 再設定成功時はこの画面に留まり、サインインへ誘導する。
    this.subscriptions.add(
      this.authService
        .confirmForgotPassword$(this.requestForm.value.username, formData.code, formData.password)
        .subscribe({
          next: () => {
            this.successMessage = 'パスワードを再設定しました。サインインしてください。';
          },
          error: (err) => this.handleError(err),
        }),
    );
  }

  backToSignin(): void {
    this.router.navigate(['/']);
  }

  handleError(err: Error) {
    this.errorMessage = err.message;
  }
}
