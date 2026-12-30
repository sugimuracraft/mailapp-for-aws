import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Subject, of } from 'rxjs';

import { SettingsComponent } from './settings.component';
import { SettingsService, SlackSettings } from '../../../services/settings/settings.service';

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

// 競合ガードの検証（ADR-0011 レビュー後修正3・2026-12-31）:
//   ① 初回取得が完了するまで保存を開始しない
//      （待機中の初回 GET が PUT 成功後に古い {configured:false} を返すと、
//       保存済みの表示が未連携に上書きされテスト通知ボタンが消える）
//   ② 保存と解除を相互に禁止する
//      （解除成功後に待機中の保存が完了すると、削除した設定が再作成される）
describe('SettingsComponent race guards', () => {
  let component: SettingsComponent;
  let fixture: ComponentFixture<SettingsComponent>;
  let getSlack$: Subject<SlackSettings>;
  let putSlack$: Subject<any>;
  let deleteSlack$: Subject<any>;
  let putCalls: any[];
  let deleteCalls: number;

  beforeEach(async () => {
    getSlack$ = new Subject<SlackSettings>();
    putSlack$ = new Subject<any>();
    deleteSlack$ = new Subject<any>();
    putCalls = [];
    deleteCalls = 0;

    const settingsServiceMock = {
      getSlack$: () => getSlack$.asObservable(),
      putSlack$: (request: any) => {
        putCalls.push(request);
        return putSlack$.asObservable();
      },
      deleteSlack$: () => {
        deleteCalls++;
        return deleteSlack$.asObservable();
      },
      testSlack$: () => of({ sent: true }),
    };

    await TestBed.configureTestingModule({
      imports: [SettingsComponent],
      providers: [
        { provide: SettingsService, useValue: settingsServiceMock },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SettingsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges(); // ngOnInit → 初回 GET を購読（この時点では未応答）
  });

  /** フォームを有効な値で埋める（botToken / destinationType / destinationId）。 */
  const fillValidForm = (): void => {
    (component as any).slackForm.patchValue({
      botToken: 'xoxb-test-token',
      destinationType: 'dm',
      destinationId: 'U0123456789',
    });
  };

  const findButton = (text: string): HTMLButtonElement | undefined => {
    const buttons = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ) as HTMLButtonElement[];
    return buttons.find((btn) => btn.textContent?.includes(text));
  };

  it('disables the save button until the initial fetch completes', () => {
    fillValidForm();
    fixture.detectChanges();
    expect(findButton('保存')?.disabled).toBeTrue();

    getSlack$.next({ configured: false });
    fixture.detectChanges();
    expect(findButton('保存')?.disabled).toBeFalse();
  });

  it('does not send PUT before the initial fetch completes', () => {
    fillValidForm();
    (component as any).saveSlack();
    expect(putCalls.length).toBe(0);

    getSlack$.next({ configured: false });
    (component as any).saveSlack();
    expect(putCalls.length).toBe(1);
  });

  it('blocks delete while a save is in flight', () => {
    getSlack$.next({ configured: false });
    fillValidForm();
    (component as any).saveSlack(); // PUT 送信中（saving = true）
    (component as any).deleteSlack();
    expect(deleteCalls).toBe(0);
  });

  it('blocks save while a delete is in flight', () => {
    getSlack$.next({ configured: true });
    (component as any).deleteSlack(); // DELETE 送信中（deleting = true）
    fillValidForm();
    (component as any).saveSlack();
    expect(putCalls.length).toBe(0);
  });

  it('disables the unlink button while a save is in flight', () => {
    getSlack$.next({
      configured: true,
      botToken: '****6789',
      teamName: 'Example Workspace',
      destinationType: 'dm',
      destinationId: 'U0123456789',
    });
    fixture.detectChanges();
    fillValidForm();
    (component as any).saveSlack(); // PUT 送信中（saving = true）
    fixture.detectChanges();
    expect(findButton('連携解除')?.disabled).toBeTrue();
  });
});