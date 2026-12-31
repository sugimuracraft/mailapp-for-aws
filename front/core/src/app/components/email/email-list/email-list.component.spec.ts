import { ComponentFixture, TestBed } from '@angular/core/testing';

import { EmailListComponent } from './email-list.component';

describe('EmailListComponent', () => {
  let component: EmailListComponent;
  let fixture: ComponentFixture<EmailListComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [EmailListComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(EmailListComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // ADR-0011 T-2: ツールバー右端がアプリメニュー（<app-menu>）に差し替わっている。
  it('renders app menu in toolbar instead of signout button', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-menu')).toBeTruthy();
    expect(el.querySelector('app-signout')).toBeNull();
  });
});
