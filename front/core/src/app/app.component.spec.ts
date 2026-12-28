import { TestBed } from '@angular/core/testing';
import { RouterOutlet } from '@angular/router';

import { environment } from '../environments/environment';
import { AppComponent } from './app.component';

describe('AppComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent, RouterOutlet],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it(`should have the service name as title`, () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    // サービス名は environment.mailAppName に一元管理される（ADR-0008 Phase 6）。
    // デプロイ先ドメインにより名称が変わる（saintsouth.net / sugimuracraft.com / example-mail.net）ため、
    // 特定のリテラルをピニングせず「title が environment を反映する」契約を検証する（ADR-0009 E-1 で表面化した既存不具合を修正）。
    expect(app.title).toEqual(environment.mailAppName);
  });

  it('should not render the app title heading (ADR-0008 C-1)', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')).toBeNull();
  });
});
