import { afterNextRender, inject, Injector, signal } from '@angular/core';

import { Category } from '../core/xtream/xtream.models';
import { categoryGroupKey, groupCategories } from './category-groups';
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
 * The selected category with its country in front, "Greece › News", as the
 * category list groups it; `all` names no selection.
 */
export function categoryPath(
  selected: string | null | undefined,
  extras: readonly ExtraCategory[],
  categories: readonly Category[],
  all: string,
): string {
  if (selected == null) {
    return all;
  }
  const extra = extras.find((e) => e.id === selected);
  if (extra) {
    return extra.label.replace(/^★\s*/, '');
  }
  const category = categories.find((c) => c.category_id === selected);
  if (!category) {
    return all;
  }
  const key = categoryGroupKey(category);
  const group = key === null ? undefined : groupCategories(categories).find((g) => g.key === key);
  const entry = group?.categories.find((e) => e.category.category_id === selected);
  return group && entry ? `${group.name} › ${entry.label}` : category.category_name;
}

/**
 * Opens and closes the category list, which opens over the page as a drawer
 * (see catalogue-layout.scss). Create it in a component field.
 */
export class CategoryDrawer {
  private readonly injector = inject(Injector);

  readonly open = signal(false);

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
