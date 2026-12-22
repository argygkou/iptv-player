import { computed, inject, Service, signal } from '@angular/core';

import { SessionStore } from '../session/session-store';
import { isSavedList, RECENT } from '../../shared/saved-lists';
import { Category, StreamKind } from '../xtream/xtream.models';

const KEY = 'iptv.lastCategory';

type Saved = Partial<Record<string, Partial<Record<StreamKind, string>>>>;

function read(): Saved {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Saved;
  } catch {
    return {};
  }
}

/**
 * The category last opened on each kind of list, per account, so a page opens
 * where it was left. Live TV and the TV Guide share the live one.
 */
@Service()
export class LastCategory {
  private readonly session = inject(SessionStore);
  private readonly saved = signal(read());
  private readonly account = computed(
    () => this.session.profile()?.id ?? this.session.account()?.user_info.username ?? '',
  );

  /**
   * The saved category, if it is still in `categories` (or a saved list such
   * as the favourites): providers rename and drop categories.
   */
  get(kind: StreamKind, categories: readonly Category[]): string | undefined {
    const id = this.saved()[this.account()]?.[kind];
    return id &&
      ((isSavedList(id) && id !== RECENT.id) || categories.some((c) => c.category_id === id))
      ? id
      : undefined;
  }

  /** `null` forgets it, for pages where no category means All. */
  set(kind: StreamKind, id: string | null): void {
    const account = this.account();
    if ((this.saved()[account]?.[kind] ?? null) === id) {
      return;
    }
    this.saved.update((saved) => {
      const forAccount = { ...saved[account] };
      if (id === null) {
        delete forAccount[kind];
      } else {
        forAccount[kind] = id;
      }
      return { ...saved, [account]: forAccount };
    });
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(this.saved()));
    } catch {
      // Not saved: the page opens on its default next time.
    }
  }
}
