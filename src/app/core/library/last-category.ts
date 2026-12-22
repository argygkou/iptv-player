import { computed, inject, Service, signal } from '@angular/core';

import { isCategoryHidden } from '../../shared/category-groups';
import { SessionStore } from '../session/session-store';
import { LibraryStore } from './library-store';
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
  private readonly library = inject(LibraryStore);
  private readonly saved = signal(read());
  private readonly account = computed(
    () => this.session.profile()?.id ?? this.session.account()?.user_info.username ?? '',
  );

  /**
   * The saved category, if it is still in `categories` and not hidden (or a
   * saved list such as the favourites): providers rename and drop categories.
   */
  get(kind: StreamKind, categories: readonly Category[]): string | undefined {
    const id = this.saved()[this.account()]?.[kind];
    if (!id) {
      return undefined;
    }
    if (isSavedList(id)) {
      return id === RECENT.id ? undefined : id;
    }
    // Not one the user has hidden since.
    const prefs = this.library.categoryPrefs(kind);
    const category = categories.find((c) => c.category_id === id);
    return category && !isCategoryHidden(category, prefs) ? id : undefined;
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
