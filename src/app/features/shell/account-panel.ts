import { DatePipe, PercentPipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';

import { SessionStore } from '../../core/session/session-store';
import { UpdateStore } from '../../core/updates/update-store';

/**
 * Account details, app updates and sign out. Sits at the foot of the sidebar on
 * wide windows and on the Account page on narrow ones.
 */
@Component({
  selector: 'app-account-panel',
  imports: [DatePipe, PercentPipe],
  template: `
    @if (session.account(); as account) {
      <div class="account">
        <strong>{{ account.user_info.username }}</strong>
        @if (session.expiresAt(); as expires) {
          <span>Expires {{ expires | date: 'mediumDate' }}</span>
        }
        <span
          >{{ account.user_info.active_cons }}/{{
            account.user_info.max_connections
          }}
          connections</span
        >
      </div>
    }
    @if (updates.supported() && updates.showBanner()) {
      <div class="update" role="status">
        <strong>Version {{ updates.update()?.version }} is available</strong>
        @if (updates.state() === 'downloading') {
          <span
            >Downloading{{
              updates.progress() === null ? '…' : ' ' + (updates.progress() | percent)
            }}</span
          >
        } @else {
          <div class="actions">
            <button type="button" class="primary" (click)="updates.install()">
              Update and restart
            </button>
            <button type="button" (click)="updates.dismiss()">Later</button>
          </div>
        }
      </div>
    }
    <div class="version">
      @if (updates.currentVersion(); as version) {
        <span>Version {{ version }}</span>
      }
      @if (updates.supported()) {
        <button
          type="button"
          class="link"
          [disabled]="updates.state() === 'checking' || updates.state() === 'downloading'"
          (click)="updates.check(true)"
        >
          {{ updates.state() === 'checking' ? 'Checking…' : 'Check for updates' }}
        </button>
        @switch (updates.state()) {
          @case ('upToDate') {
            <span>You're up to date</span>
          }
          @case ('error') {
            <span class="error" [title]="updates.error()">Update failed</span>
          }
        }
      }
    </div>
    <button type="button" class="sign-out" (click)="signOut()">Sign out</button>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .account {
      display: flex;
      flex-direction: column;
      font-size: 0.8rem;
      color: var(--text-muted);

      strong {
        color: var(--text);
      }
    }
    .update {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      padding: 0.75rem;
      border: 1px solid var(--accent);
      border-radius: var(--radius);
      font-size: 0.8rem;
      color: var(--text-muted);

      strong {
        color: var(--text);
      }
      .actions {
        display: flex;
        gap: 0.5rem;
      }
      button {
        padding: 0.35rem 0.6rem;
      }
    }
    .version {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      font-size: 0.75rem;
      color: var(--text-muted);

      .link {
        padding: 0;
        border: none;
        background: none;
        color: var(--accent);
      }
      .error {
        color: var(--danger);
      }
    }
    @media (hover: hover) {
      .version .link:hover:not(:disabled) {
        color: var(--text);
      }
    }
    @media (pointer: coarse) {
      .version .link,
      .update button,
      .sign-out {
        min-height: 44px;
      }
    }
  `,
})
export class AccountPanel {
  protected readonly session = inject(SessionStore);
  protected readonly updates = inject(UpdateStore);
  private readonly router = inject(Router);

  protected async signOut(): Promise<void> {
    await this.session.signOut();
    await this.router.navigateByUrl('/login');
  }
}
