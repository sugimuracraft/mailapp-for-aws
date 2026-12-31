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
  let getSlackSubject: Subject<SlackSettings>;
  let putSlack$: Subject<any>;
  let deleteSlack$: Subject<any>;
  let putCalls: any[];
  let deleteCalls: number;
  /** getSlack$ の購読回数（再取得の検証用）。 */
  let getCalls: number;

  beforeEach(async () => {
    getSlackSubject = new Subject<SlackSettings>();
    putSlack$ = new Subject<any>();
    deleteSlack$ = new Subject<any>();
    putCalls = [];
    deleteCalls = 0;
    getCalls = 0;

    const settingsServiceMock = {
      getSlack$: () => {
        getCalls++;
        return getSlackSubject.asObservable();
      },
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

    getSlackSubject.next({ configured: false });
    fixture.detectChanges();
    expect(findButton('保存')?.disabled).toBeFalse();
  });

  it('does not send PUT before the initial fetch completes', () => {
    fillValidForm();
    (component as any).saveSlack();
    expect(putCalls.length).toBe(0);

    getSlackSubject.next({ configured: false });
    (component as any).saveSlack();
    expect(putCalls.length).toBe(1);
  });

  it('blocks delete while a save is in flight', () => {
    getSlackSubject.next({ configured: false });
    fillValidForm();
    (component as any).saveSlack(); // PUT 送信中（saving = true）
    (component as any).deleteSlack();
    expect(deleteCalls).toBe(0);
  });

  it('blocks save while a delete is in flight', () => {
    getSlackSubject.next({ configured: true });
    (component as any).deleteSlack(); // DELETE 送信中（deleting = true）
    fillValidForm();
    (component as any).saveSlack();
    expect(putCalls.length).toBe(0);
  });

  it('disables the unlink button while a save is in flight', () => {
    getSlackSubject.next({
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

// ---------------------------------------------------------------------------
// SettingsComponent — 取得失敗の独立状態（ADR-0011 レビュー後修正4 / 2026-12-31）
//
// 連携済みユーザーで初回 GET が失敗すると、slackSettings は null のままになる。
// そのまま「未連携です」と表示すると実際の Slack 連携（解除されていない）と
// 誤認させるため、取得失敗を独立した状態で表示し再取得操作を用意する。
// 取得失敗後も保存を許可する従来動作は維持する。
// ---------------------------------------------------------------------------
describe('SettingsComponent load-failed state', () => {
  let component: SettingsComponent;
  let fixture: ComponentFixture<SettingsComponent>;
  // getSlack$ は実際は呼び出しごとに新しい HTTP observable を返すため、
  // モックも呼び出しごとに新しい Subject を作成する。
  // （生の Subject は error() 後、後続の購読者に同期でエラーを
  //   届けるため、再取得の挙動を実態と異なる形で表現してしまう。）
  let getSubjects: Subject<SlackSettings>[];
  let putSlack$: Subject<any>;
  let deleteSlack$: Subject<any>;
  let putCalls: any[];
  let deleteCalls: number;
  /** getSlack$ の購読回数（再取得の検証用）。 */
  let getCalls: number;

  beforeEach(async () => {
    getSubjects = [];
    putSlack$ = new Subject<any>();
    deleteSlack$ = new Subject<any>();
    putCalls = [];
    deleteCalls = 0;
    getCalls = 0;

    const settingsServiceMock = {
      getSlack$: () => {
        getCalls++;
        const subject = new Subject<SlackSettings>();
        getSubjects.push(subject);
        return subject.asObservable();
      },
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

  /** 直前に作成された GET の Subject（コンポーネントは同期で購読する）。 */
  const lastGet = (): Subject<SlackSettings> => getSubjects[getSubjects.length - 1];

  it('shows a distinct load-failed state with retry instead of "not linked"', () => {
    lastGet().error(new Error('network error'));
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    // 「未連携です」を出さず（実際の連携は解除されていない）、失敗状態を表示する。
    expect(el.textContent).toContain('Slack 連携の状態を取得できませんでした');
    expect(el.textContent).not.toContain('未連携です');
    // 再取得操作が用意されている。
    expect(findButton('再取得')).toBeTruthy();
  });

  it('re-fetches on retry and shows the configured state', () => {
    lastGet().error(new Error('network error'));
    fixture.detectChanges();
    expect(getCalls).toBe(1);

    (component as any).retryLoad();
    fixture.detectChanges();
    // 再取得で GET を張り直す。進行中は未ロード扱い（保存をブロック）。
    expect(getCalls).toBe(2);
    expect((component as any).loaded).toBeFalse();

    lastGet().next({
      configured: true,
      botToken: '****6789',
      teamName: 'Example Workspace',
      destinationType: 'dm',
      destinationId: 'U0123456789',
    });
    fixture.detectChanges();

    // 成功後は失敗状態がクリアされ、連携済み表示に戻る。
    expect((component as any).loadFailed).toBeFalse();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('連携済み');
  });

  it('returns to the load-failed state when the retry fails again', () => {
    lastGet().error(new Error('network error'));
    fixture.detectChanges();

    (component as any).retryLoad();
    lastGet().error(new Error('network error again'));
    fixture.detectChanges();

    expect((component as any).loaded).toBeTrue();
    expect((component as any).loadFailed).toBeTrue();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Slack 連携の状態を取得できませんでした');
  });

  it('still allows saving after a load failure', () => {
    // 取得失敗後も保存を許可する従来動作の維持（レビュー後修正4 の要件）。
    lastGet().error(new Error('network error'));
    fixture.detectChanges();

    fillValidForm();
    (component as any).saveSlack(); // loaded = true（error ハンドラが設定）→ 保存可能
    expect(putCalls.length).toBe(1);

    // 保存成功後は失敗状態がクリアされ、連携済み表示になる。
    putSlack$.next({
      configured: true,
      botToken: '****6789',
      teamName: 'Example Workspace',
      destinationType: 'dm',
      destinationId: 'U0123456789',
    });
    fixture.detectChanges();
    expect((component as any).loadFailed).toBeFalse();
  });

  it('disables the retry button while a save is in flight', () => {
    lastGet().error(new Error('network error'));
    fixture.detectChanges();

    fillValidForm();
    (component as any).saveSlack(); // PUT 送信中（saving = true）
    fixture.detectChanges();
    expect(findButton('再取得')?.disabled).toBeTrue();
  });

  it('does not re-fetch while a save is in flight', () => {
    lastGet().error(new Error('network error'));
    fixture.detectChanges();

    fillValidForm();
    (component as any).saveSlack(); // PUT 送信中（saving = true）
    (component as any).retryLoad(); // guard により no-op（古い GET が PUT 結果を上書きするのを防止）
    expect(getCalls).toBe(1);
  });

  it('does not re-fetch while a delete is in flight', () => {
    lastGet().error(new Error('network error'));
    fixture.detectChanges();

    (component as any).deleteSlack(); // DELETE 送信中（deleting = true）
    (component as any).retryLoad(); // guard により no-op
    expect(getCalls).toBe(1);
  });
});