import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';

import { EmailDetailComponent } from './email-detail.component';
import { Email, EmailService } from '../../../services/email/email.service';

describe('EmailDetailComponent', () => {
  let component: EmailDetailComponent;
  let fixture: ComponentFixture<EmailDetailComponent>;
  let navigateSpy: jasmine.Spy;
  let deleteSpy: jasmine.Spy;

  const mockEmail: Email = {
    user: 'test',
    receivedAt: '2026-01-15T12:00:00Z',
    status: 'read',
    messageId: 'msg-1',
    from: 'sender@example.com',
    subject: 'Test Subject',
  };

  beforeEach(async () => {
    navigateSpy = jasmine.createSpy('navigate');
    deleteSpy = jasmine.createSpy('delete$').and.returnValue(of({}));

    await TestBed.configureTestingModule({
      imports: [EmailDetailComponent],
      providers: [
        { provide: EmailService, useValue: { retrieve$: () => of(mockEmail), delete$: deleteSpy } },
        { provide: Router, useValue: { navigate: navigateSpy } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(EmailDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;

  it('should create and show loading state when no email', () => {
    expect(component).toBeTruthy();
    expect(el().querySelector('.detail-loading')).toBeTruthy();
    expect(el().querySelector('mat-card')).toBeNull();
  });

  it('retrieves and renders email via id input', () => {
    component.id = 'msg-1';
    fixture.detectChanges();
    expect(component['email']).toBeTruthy();
    const text = el().textContent ?? '';
    expect(text).toContain('Test Subject');
    expect(text).toContain('sender@example.com');
  });

  it('renders receivedAt with calendar-year (yyyy) format, not week-based (YYYY)', () => {
    component.id = 'msg-1';
    fixture.detectChanges();
    const metaItems = el().querySelectorAll('.detail-card__meta-item');
    const dateText = metaItems[1]?.textContent ?? '';
    // DatePipe は yyyy（暦年）。YYYY だと Angular 22 で NG02300 例外になる。
    expect(dateText).toMatch(/\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}/);
    expect(dateText).toContain('2026');
  });

  it('shows sandboxed iframe with srcdoc for html body', () => {
    component.id = 'msg-1';
    component['parsedBody'] = { html: '<p>Hello <b>world</b></p>' };
    fixture.detectChanges();
    const iframe = el().querySelector('iframe.mail-frame') as HTMLIFrameElement;
    expect(iframe).toBeTruthy();
    // sandbox 属性（空 = 全制限）によりスクリプト等を実行させない。
    expect(iframe.getAttribute('sandbox')).toBe('');
    expect(iframe.getAttribute('srcdoc')).toContain('<p>Hello <b>world</b></p>');
  });

  it('shows pre for text body', () => {
    component.id = 'msg-1';
    component['parsedBody'] = { text: 'Plain text body' };
    fixture.detectChanges();
    const pre = el().querySelector('pre.mail-text');
    expect(pre).toBeTruthy();
    expect(pre?.textContent).toContain('Plain text body');
  });

  it('shows empty message when there is no displayable body', () => {
    component.id = 'msg-1';
    component['parsedBody'] = {};
    fixture.detectChanges();
    expect(el().querySelector('.mail-empty')).toBeTruthy();
  });

  it('backToList navigates to /emails', () => {
    component.backToList();
    expect(navigateSpy).toHaveBeenCalledWith(['/emails']);
  });

  it('askDelete shows the inline confirmation bar', () => {
    component.id = 'msg-1';
    fixture.detectChanges();
    expect(el().querySelector('.detail-card__confirm')).toBeNull();
    component.askDelete();
    fixture.detectChanges();
    expect(component['confirmingDelete']).toBeTrue();
    expect(el().querySelector('.detail-card__confirm')).toBeTruthy();
  });

  it('cancelDelete hides the bar without deleting', () => {
    component.id = 'msg-1';
    component.askDelete();
    component.cancelDelete();
    fixture.detectChanges();
    expect(component['confirmingDelete']).toBeFalse();
    expect(el().querySelector('.detail-card__confirm')).toBeNull();
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it('confirmDelete deletes the email and navigates back to the list', () => {
    component.id = 'msg-1';
    component.confirmDelete();
    expect(deleteSpy).toHaveBeenCalledWith('msg-1');
    expect(navigateSpy).toHaveBeenCalledWith(['/emails']);
  });

  it('confirmDelete does nothing when no email is loaded', () => {
    component.confirmDelete();
    expect(deleteSpy).not.toHaveBeenCalled();
  });
});
