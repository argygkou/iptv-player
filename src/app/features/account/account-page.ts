import { Component } from '@angular/core';

import { AccountPanel } from '../shell/account-panel';

/** Account, updates and sign out on windows too narrow for the sidebar footer. */
@Component({
  selector: 'app-account-page',
  imports: [AccountPanel],
  template: `
    <h1>Account</h1>
    <app-account-panel />
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      max-width: 480px;
      height: 100%;
      padding: 1rem;
      overflow-y: auto;
      box-sizing: border-box;
    }
    app-account-panel {
      align-items: flex-start;
    }
    h1 {
      margin: 0;
      font-size: 1.3rem;
    }
  `,
})
export class AccountPage {}
