import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatMenuTrigger } from '@angular/material/menu';
import { By } from '@angular/platform-browser';

import { AppMenuComponent } from './app-menu.component';

describe('AppMenuComponent', () => {
  let component: AppMenuComponent;
  let fixture: ComponentFixture<AppMenuComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppMenuComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(AppMenuComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('renders menu icon button with menu icon', () => {
    const el = fixture.nativeElement as HTMLElement;
    const trigger = el.querySelector('button[mat-icon-button]');
    expect(trigger).toBeTruthy();
    expect(el.querySelector('button[mat-icon-button] mat-icon')?.textContent).toContain('menu');
  });

  it('renders menu items: settings / slack manual / divider / signout', async () => {
    // MatMenu のパネルはオーバーレイ（document.body 配下）に遅延描画されるため、
    // MatMenuTrigger を直接開いてから body 側で検査する。
    const trigger = fixture.debugElement.query(By.directive(MatMenuTrigger));
    expect(trigger).toBeTruthy();
    (trigger.injector.get(MatMenuTrigger) as MatMenuTrigger).openMenu();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const items = Array.from(document.querySelectorAll('[role="menuitem"]')).map((item) =>
      item.textContent?.trim(),
    );
    expect(items.some((t) => t?.includes('設定'))).toBeTrue();
    expect(items.some((t) => t?.includes('Slack 通知マニュアル'))).toBeTrue();
    expect(items.some((t) => t?.includes('サインアウト'))).toBeTrue();
    // サインアウト項目に logout アイコンがある（0008 3-d の logout アイコンをメニュー側で維持）。
    const signoutItem = Array.from(document.querySelectorAll('[role="menuitem"]')).find((item) =>
      item.textContent?.includes('サインアウト'),
    );
    expect(signoutItem?.querySelector('mat-icon')?.textContent).toContain('logout');
    // 区切り線（mat-divider）がパネル内に描画されている。
    expect(document.querySelector('.cdk-overlay-container mat-divider')).toBeTruthy();
  });
});