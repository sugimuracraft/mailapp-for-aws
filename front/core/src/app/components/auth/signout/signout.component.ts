import { Component, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';

import { AuthService } from '../../../services/auth/auth.service';

@Component({
  selector: 'app-signout',
  imports: [ReactiveFormsModule, MatButtonModule, MatIconModule, MatTooltipModule],
  templateUrl: './signout.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './signout.component.scss',
})
export class SignoutComponent implements OnDestroy {
  form: FormGroup;

  private subscriptions = new Subscription();

  constructor(
    private authService: AuthService,
    private formBuilder: FormBuilder,
    private router: Router,
  ) {
    this.form = this.formBuilder.group({});

    this.subscriptions.add(this.authService.onSignOut$.subscribe(this.handleSignout.bind(this)));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  onSubmit(): void {
    this.authService.signout();
  }

  handleSignout(): void {
    this.router.navigate(['/']);
  }
}
