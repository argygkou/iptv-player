import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { SessionStore } from '../../core/session/session-store';
import { UpdateStore } from '../../core/updates/update-store';
import { Shell } from './shell';

describe('Shell', () => {
  async function setup(updateAvailable: boolean) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: SessionStore, useValue: { account: signal(null), expiresAt: signal(null) } },
        {
          provide: UpdateStore,
          useValue: {
            supported: signal(true),
            showBanner: signal(updateAvailable),
            update: signal(updateAvailable ? { version: '9.9.9' } : null),
            state: signal('idle'),
            progress: signal(null),
            error: signal(null),
            currentVersion: signal('0.4.0'),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(Shell);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('links every section and the account page', async () => {
    const el = await setup(false);
    const labels = [...el.querySelectorAll('nav .section .label')].map((a) => a.textContent);

    expect(labels).toEqual(['My List', 'Live TV', 'TV Guide', 'Movies', 'Series']);
    expect(el.querySelector('.account-link')?.getAttribute('href')).toBe('/account');
    expect(el.querySelector('.account-link')?.getAttribute('aria-label')).toBe('Account');
  });

  it('flags an available update on the account link', async () => {
    const el = await setup(true);

    expect(el.querySelector('.account-link')?.getAttribute('aria-label')).toBe(
      'Account, update available',
    );
    expect(el.querySelector('.account-link .dot')).not.toBeNull();
  });
});
