import { Component, ChangeDetectionStrategy } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { environment } from '../environments/environment';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './app.component.scss',
})
export class AppComponent {
  // サービス名（ADR-0008 Phase 6）: environment.mailAppName に一元管理する。
  // テンプレートでは未使用（C-1 で h1 削除済み）だが、document.title に反映する。
  title = environment.mailAppName;

  constructor() {
    // index.html の <title> は JS 読み込み前の静的フォールバック。実行時に environment の値で上書きする。
    document.title = this.title;
  }
}
