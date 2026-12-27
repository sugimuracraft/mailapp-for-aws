import { Component, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { CognitoUserSession } from 'amazon-cognito-identity-js';
import { Subscription } from 'rxjs';

import { AuthService } from '../../../services/auth/auth.service';

@Component({
  selector: 'app-renew-password',
  imports: [ReactiveFormsModule],
  templateUrl: './renew-password.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './renew-password.component.scss',
})
export class RenewPasswordComponent implements OnDestroy {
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
      password: '',
      passwordConfirm: '',
    });

    this.subscriptions.add(authService.onError$.subscribe(this.handleError.bind(this)));
    this.subscriptions.add(authService.onSignIn$.subscribe(this.handleSignIn.bind(this)));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  onSubmit() {
    const formData = this.form.value;
    if (formData.password !== formData.passwordConfirm) {
      this.errorMessage = 'password does not match.';
      return;
    }
    this.authService.newPassword(formData.password);
  }

  handleSignIn(session: CognitoUserSession) {
    this.router.navigate(['/emails']);
  }

  handleError(err: Error) {
    this.errorMessage = err.message;
  }
}
