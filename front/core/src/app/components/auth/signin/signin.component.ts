import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { CognitoUserSession } from 'amazon-cognito-identity-js';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { Subscription } from 'rxjs';

import { environment } from '../../../../environments/environment';
import { AuthService, NewPasswordRequiredArgs } from '../../../services/auth/auth.service';

@Component({
  selector: 'app-signin',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSnackBarModule,
  ],
  templateUrl: './signin.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./signin.component.scss'],
})
export class SigninComponent implements OnInit, OnDestroy {
  /** サービス名（ADR-0008 Phase 6）: environment.mailAppName を参照する。 */
  protected appName = environment.mailAppName;

  errorMessage: string;
  form: FormGroup;

  private subscriptions = new Subscription();

  constructor(
    private authService: AuthService,
    private formBuilder: FormBuilder,
    private router: Router,
  ) {
    this.errorMessage = '';
    this.form = this.formBuilder.group({
      username: '',
      password: '',
    });

    this.subscriptions.add(authService.onError$.subscribe(this.handleError.bind(this)));
    this.subscriptions.add(authService.onSignIn$.subscribe(this.handleSignIn.bind(this)));
    this.subscriptions.add(authService.onNewPasswordRequired$.subscribe(this.handleNewPasswordRequired.bind(this)));
  }

  ngOnInit(): void {
    this.subscriptions.add(
      this.authService.isSignedin$().subscribe((value) => {
        if (value) {
          this.router.navigate(['/emails']);
        }
      }),
    );
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  onSubmit() {
    const formData = this.form.value;
    this.authService.signin(formData.username, formData.password);
  }

  handleSignIn(session: CognitoUserSession) {
    this.router.navigate(['/emails']);
  }

  handleError(err: Error) {
    this.errorMessage = err.message;
  }

  handleNewPasswordRequired(args: NewPasswordRequiredArgs) {
    this.router.navigate(['/renew-password']);
  }

  toForgotPassword(): void {
    this.router.navigate(['/forgot-password']);
  }
}
