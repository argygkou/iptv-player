import { afterNextRender, DestroyRef, inject, Injector, signal } from '@angular/core';

import { Category } from '../core/xtream/xtream.models';
import { ExtraCategory } from './category-list';

/** What the category picker button says for the selected category. */
export function categoryLabel(
  selected: string | null | undefined,
  extras: readonly ExtraCategory[],
  categories: readonly Category[],
): string {
  if (selected == null) {
    return 'All';
  }
  return (
    extras.find((e) => e.id === selected)?.label ??
    categories.find((c) => c.category_id === selected)?.category_name ??
    'All'
  );
}

/**
 * Opens and closes the category list on windows too narrow to show it beside
 * the content (see catalogue-layout.scss), or at every width with `always`.
 * Create it in a component field.
 */
export class CategoryDrawer {
  private readonly injector = inject(Injector);

  readonly open = signal(false);

  constructor(options: { always?: boolean } = {}) {
    // Past the breakpoint the list is back in the layout, and an open drawer
    // would leave the page inert.
    const wide = options.always ? undefined : globalThis.matchMedia?.('(min-width: 1024px)');
    if (wide) {
      const close = (event: MediaQueryListEvent) => event.matches && this.open.set(false);
      wide.addEventListener('change', close);
      inject(DestroyRef).onDestroy(() => wide.removeEventListener('change', close));
    }
  }

  /** Opens the list with focus in its filter box. */
  show(list: { focusFilter(): void }): void {
    this.open.set(true);
    afterNextRender(() => list.focusFilter(), { injector: this.injector });
  }

  /** Closes the list and gives focus back to the button that opened it. */
  hide(toggle?: { focus(): void }): void {
    if (!this.open()) {
      return;
    }
    this.open.set(false);
    // The button is in the page that stays inert until the next render.
    afterNextRender(() => toggle?.focus(), { injector: this.injector });
  }

  toggle(list: { focusFilter(): void }, toggle: { focus(): void }): void {
    if (this.open()) {
      this.hide(toggle);
    } else {
      this.show(list);
    }
  }
}
