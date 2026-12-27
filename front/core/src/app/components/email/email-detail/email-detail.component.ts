import { CommonModule } from '@angular/common';
import { Component, Input, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import PostalMime from 'postal-mime';

import { Email, EmailService } from '../../../services/email/email.service';
import { Subscription } from 'rxjs';

@Component({
  selector: 'app-email-detail',
  imports: [CommonModule],
  templateUrl: './email-detail.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './email-detail.component.scss',
})
export class EmailDetailComponent implements OnDestroy {
  protected email: Email | null;
  protected parsedBody: any;

  private subscriptions = new Subscription();

  constructor(
    private emailService: EmailService,
    private router: Router,
  ) {
    this.email = null;
    this.parsedBody = null;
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
    if (this.email.body) {
      const parser = new PostalMime();
      this.parsedBody = await parser.parse(this.email.body);
    }
  };

  backToList(): void {
    this.router.navigate(['/emails']);
  }

  delete(): void {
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
