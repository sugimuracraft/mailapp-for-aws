import { CommonModule } from '@angular/common';
import { Component, Input, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import PostalMime from 'postal-mime';

import { Email, EmailService } from '../../../services/email/email.service';
import { Subscription } from 'rxjs';

@Component({
  selector: 'app-email-detail',
  imports: [
    CommonModule,
    MatButtonModule,
    MatCardModule,
    MatDividerModule,
    MatIconModule,
    MatTooltipModule,
  ],
  templateUrl: './email-detail.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './email-detail.component.scss',
})
export class EmailDetailComponent implements OnDestroy {
  protected email: Email | null;
  protected parsedBody: any;
  /** 削除確認バーの表示状態（ADR-0008 4-a。MatDialog を追加バンドルせず削除確認を実現する）。 */
  protected confirmingDelete: boolean;

  private subscriptions = new Subscription();

  constructor(
    private emailService: EmailService,
    private router: Router,
  ) {
    this.email = null;
    // parsedBody は空オブジェクトで初期化する（null 参照と前メールの本文残存を防ぐ: ADR-0008 4-a）。
    this.parsedBody = {};
    this.confirmingDelete = false;
  }

  @Input()
  set id(messageId: string) {
    // 前メールの購読を解除してから新しい retrieve を開始する。
    this.subscriptions.unsubscribe();
    this.subscriptions = new Subscription();
    this.subscriptions.add(this.emailService.retrieve$(messageId).subscribe(this.handleRetrieveEmail.bind(this)));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  handleRetrieveEmail = async (email: Email) => {
    this.email = email;
    // 前メールの本文残存を防ぐため毎回リセットする。
    this.parsedBody = {};
    if (this.email.body) {
      const parser = new PostalMime();
      this.parsedBody = await parser.parse(this.email.body);
    }
  };

  backToList(): void {
    this.router.navigate(['/emails']);
  }

  /** 削除ボタン押下で確認バーを表示する（ADR-0008 4-a）。 */
  askDelete(): void {
    this.confirmingDelete = true;
  }

  /** 確認を取り消してバーを閉じる。 */
  cancelDelete(): void {
    this.confirmingDelete = false;
  }

  /** 削除を確定する。 */
  confirmDelete(): void {
    this.confirmingDelete = false;
    if (!this.email) {
      return;
    }
    // delete$ 内で EmailService.items から削除済み（onChanged$ 発火）。
    // 一覧に戻った際に削除済みメールが復活表示されない。
    this.subscriptions.add(
      this.emailService.delete$(this.email.messageId).subscribe(() => {
        this.backToList();
      }),
    );
  }
}
