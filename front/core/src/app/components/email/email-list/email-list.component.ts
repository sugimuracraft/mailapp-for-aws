import { CommonModule } from '@angular/common';
import { Component, ElementRef, inject, OnDestroy, OnInit, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatTableModule } from '@angular/material/table';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar, MatSnackBarRef, TextOnlySnackBar } from '@angular/material/snack-bar';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';

import { environment } from '../../../../environments/environment';
import { Email, EmailService } from '../../../services/email/email.service';
import { AppMenuComponent } from '../../layout/app-menu/app-menu.component';
import { forkJoin, Subscription } from 'rxjs';

@Component({
  selector: 'app-email-list',
  imports: [
    CommonModule,
    FormsModule,
    AppMenuComponent,
    MatCheckboxModule,
    MatTableModule,
    MatSelectModule,
    MatButtonModule,
    MatToolbarModule,
    MatCardModule,
    MatIconModule,
  ],
  templateUrl: './email-list.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './email-list.component.scss',
})
export class EmailListComponent implements OnInit, OnDestroy {
  @ViewChild('checkboxTable', { static: true }) checkboxTable!: ElementRef;

  /** サービス名（ADR-0008 Phase 6）: environment.mailAppName を参照する。 */
  protected appName = environment.mailAppName;

  protected snackbar: MatSnackBar;
  protected snackbarRef: MatSnackBarRef<TextOnlySnackBar> | null;
  protected stored: boolean;
  protected hasNext: boolean;
  /** 初回ロード完了フラグ。空状態表示の誤表示（ロード中の一瞬）を防ぐために使う（ADR-0008 3-c）。 */
  protected loaded: boolean;
  protected actions: any[];
  protected selectedAction: string;
  protected bulkRequesting: boolean;
  protected displayedColumns: string[];

  private subscriptions = new Subscription();

  constructor(
    private emailService: EmailService,
    private router: Router,
  ) {
    this.snackbar = inject(MatSnackBar);
    this.snackbarRef = null;
    this.stored = false;
    this.hasNext = false;
    this.loaded = false;
    this.actions = [
      { value: 'bulkRead', label: '選択したメールを既読にする' },
      { value: 'bulkDelete', label: '選択したメールを削除する' },
    ];
    this.selectedAction = 'bulkRead';
    this.bulkRequesting = false;
    this.displayedColumns = ['select', 'from', 'subject', 'receivedAt'];
  }

  ngOnInit(): void {
    this.snackbarRef = this.snackbar.open('Request emails...');
    // EmailService.items が唯一のステータスストア。onChanged$ で更新を購読し、
    // bulkRead / bulkDelete / detail 遷移からの既読化・削除を即座に反映する。
    this.subscriptions.add(this.emailService.onChanged$.subscribe(() => this.handleList()));
    this.subscriptions.add(this.emailService.list$().subscribe(() => this.handleList()));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  /** EmailService.items を直接参照する（画面単位の state は廃止）。 */
  protected get emails(): Email[] {
    return this.emailService.items ?? [];
  }

  private handleList(): void {
    if (this.snackbarRef) {
      this.snackbarRef.dismiss();
      this.snackbarRef = null;
    }
    if (this.emails.length <= 0) {
      this.snackbar.open('No message.', 'OK', { duration: 3000 });
    }
    this.stored = this.emailService.stored;
    this.hasNext = this.emailService.hasNext;
    this.loaded = true;
  }

  protected toggleCheckbox(email: Email, $event: any): void {
    email.checked = $event.checked;
  }

  protected toggleAllCheckboxes($event: any): void {
    this.emails.forEach((email) => {
      email.checked = $event.checked;
    });
  }

  protected areAllChecked(): boolean {
    return this.emails.every((email) => email.checked);
  }

  protected isChecked(): boolean {
    return this.emails.some((email) => email.checked);
  }

  private getCheckedMessageIds(): string[] {
    return this.emails.filter((email) => email.checked).map((email) => email.messageId);
  }

  protected handleActionChanged($event: any) {
    this.selectedAction = $event.target.value;
  }

  protected handleBulkAction($event: any): void {
    $event.preventDefault(false);
    if (!this.isChecked() || this.bulkRequesting) {
      return;
    }
    switch (this.selectedAction) {
      case 'bulkRead':
        this.bulkRead();
        break;
      case 'bulkDelete':
        this.bulkDelete();
        break;
    }
  }

  private bulkRead(): void {
    this.snackbarRef = this.snackbar.open('Reading emails...');
    const checkedMessageIds = this.getCheckedMessageIds();
    // retrieve は既読化をバックエンドが兼務する仕様。成功時に EmailService.items を
    // 更新し onChanged$ 経由で表示へ伝播させる（markRead は retrieve$ 内でも呼ばれるが、
    // 選択 ID 全体を確実に既読化するためここで明示的に呼ぶ）。
    const readRequests = checkedMessageIds.map((messageId) => this.emailService.retrieve$(messageId));
    forkJoin(readRequests).subscribe(() => {
      this.emailService.markRead(checkedMessageIds);
      if (this.snackbarRef) {
        this.snackbarRef.dismiss();
        this.snackbarRef = null;
      }
      this.snackbar.open('Read completed.', 'OK', { duration: 3000 });
    });
  }

  private bulkDelete(): void {
    this.snackbarRef = this.snackbar.open('Deleting emails...');
    const checkedMessageIds = this.getCheckedMessageIds();
    const deleteRequests = checkedMessageIds.map((messageId) => this.emailService.delete$(messageId));
    forkJoin(deleteRequests).subscribe(() => {
      // delete$ 内で EmailService.items から削除済み（onChanged$ 発火）。
      // checked 状態も整理する。
      this.emailService.remove(checkedMessageIds);
      if (this.snackbarRef) {
        this.snackbarRef.dismiss();
        this.snackbarRef = null;
      }
      this.snackbar.open('Delete completed.', 'OK', { duration: 3000 });
    });
  }

  protected listNext(): void {
    this.snackbarRef = this.snackbar.open('Request emails...');
    this.subscriptions.add(this.emailService.listNext$().subscribe(() => this.handleList()));
  }

  protected toDetail(messageId: string): void {
    this.router.navigate([`/emails/${messageId}`]);
  }
}
