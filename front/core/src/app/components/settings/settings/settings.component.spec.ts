import { ComponentFixture, TestBed } from '@angular/core/testing';

import { SettingsComponent } from './settings.component';

describe('SettingsComponent', () => {
  let component: SettingsComponent;
  let fixture: ComponentFixture<SettingsComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SettingsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(SettingsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // ADR-0011 T-13: Slack 通知セクションのフォームが初期値（dm）で描画される。
  it('renders slack notification form with dm as default destination', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('mat-card-title')?.textContent).toContain('Slack 通知');
    const radios = Array.from(el.querySelectorAll('mat-radio-button, .mat-mdc-radio-button')).map((radio) =>
      radio.textContent?.trim(),
    );
    expect(radios.some((text) => text?.includes('DM'))).toBeTrue();
    expect(radios.some((text) => text?.includes('チャンネル'))).toBeTrue();
  });
});