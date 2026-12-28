import { Routes } from '@angular/router';

import { ForgotPasswordComponent } from './components/auth/forgot-password/forgot-password.component';
import { RenewPasswordComponent } from './components/auth/renew-password/renew-password.component';
import { SigninComponent } from './components/auth/signin/signin.component';
import { EmailListComponent } from './components/email/email-list/email-list.component';
import { authGuard } from './guards/auth/auth.guard';

export const routes: Routes = [
  {
    path: '',
    component: SigninComponent,
  },
  {
    path: 'forgot-password',
    component: ForgotPasswordComponent,
  },
  {
    path: 'renew-password',
    component: RenewPasswordComponent,
  },
  {
    path: 'emails',
    component: EmailListComponent,
    canActivate: [authGuard],
    //children: [
    //  {
    //    path: ':id',
    //    component: EmailDetailComponent,
    //  },
    //]
  },
  {
    // 詳細ルートは遅延ロードし、postal-mime（ここでのみ使用）を初期バンドルから外す（ADR-0009 E-4）。
    // `withComponentInputBinding()` により :id → @Input() id のバインドは遅延ロード後も維持される。
    path: 'emails/:id',
    loadComponent: () =>
      import('./components/email/email-detail/email-detail.component').then(
        (m) => m.EmailDetailComponent,
      ),
    canActivate: [authGuard],
  },
];
