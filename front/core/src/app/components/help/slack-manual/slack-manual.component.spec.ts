import { ComponentFixture, TestBed } from '@angular/core/testing';

import { SlackManualComponent } from './slack-manual.component';

describe('SlackManualComponent', () => {
  let component: SlackManualComponent;
  let fixture: ComponentFixture<SlackManualComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SlackManualComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(SlackManualComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // ADR-0011 T-15: D-7 アウトラインの全セクションが描画される。
  it('renders all manual sections from D-7 outline', () => {
    const el = fixture.nativeElement as HTMLElement;
    const headings = Array.from(el.querySelectorAll('h2')).map((h) => h.textContent?.trim());
    expect(headings.some((text) => text?.includes('概要'))).toBeTrue();
    expect(headings.some((text) => text?.includes('前提'))).toBeTrue();
    expect(headings.some((text) => text?.includes('手順 1'))).toBeTrue();
    expect(headings.some((text) => text?.includes('手順 2'))).toBeTrue();
    expect(headings.some((text) => text?.includes('手順 3'))).toBeTrue();
    expect(headings.some((text) => text?.includes('手順 4'))).toBeTrue();
    expect(headings.some((text) => text?.includes('連携の解除'))).toBeTrue();
    expect(headings.some((text) => text?.includes('トラブルシュート'))).toBeTrue();
    expect(headings.some((text) => text?.includes('セキュリティ注意'))).toBeTrue();
  });

  // manifest 例（chat:write / im:write の最小スコープ + bot_user 定義）が掲載されている。
  // bot_user は bot スコープ宣言に必須（欠如すると Slack が OAuth requires bot_user で拒否する）。
  it('renders the app manifest example', () => {
    const el = fixture.nativeElement as HTMLElement;
    const code = el.querySelector('pre.manual-code code')?.textContent ?? '';
    expect(code).toContain('"chat:write"');
    expect(code).toContain('"im:write"');
    expect(code).toContain('"bot_user"');
    expect(code).toContain('"display_name"');
  });

  // トラブルシュート表に主要な Slack エラーが掲載されている。
  it('renders troubleshooting table with common Slack errors', () => {
    const el = fixture.nativeElement as HTMLElement;
    const table = el.querySelector('table.manual-table')?.textContent ?? '';
    expect(table).toContain('invalid_auth');
    expect(table).toContain('not_in_channel');
    expect(table).toContain('channel_not_found');
    expect(table).toContain('missing_scope');
  });

  // ページ内から設定画面へのリンクがある（T-15）。
  it('has a link to the settings page', () => {
    const el = fixture.nativeElement as HTMLElement;
    const button = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('設定画面へ'),
    );
    expect(button).toBeTruthy();
  });

  // Slack UI の確認日が明記されている（リスク対策: マニュアルの陳腐化防止）。
  it('states the Slack UI verification date', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('2026-12-29');
  });
});