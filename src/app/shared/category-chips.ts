import { Component, computed, inject, input, output, viewChild } from '@angular/core';

import { LibraryStore } from '../core/library/library-store';
import { Category, StreamKind } from '../core/xtream/xtream.models';
import { categoryLabel } from './category-drawer';
import { ExtraCategory } from './category-list';
import { CategoryToggle } from './category-toggle';
import { isSavedList } from './saved-lists';

/** Pinned categories offered as chips; the rest are in the drawer. */
const PINNED_CHIPS = 4;

/** Shorter names for the saved lists, which share a row with the categories. */
const SHORT_LABELS: Record<string, string> = {
  recent: 'Recent',
  continue: 'Continue watching',
};

/**
 * The button that opens the category drawer, first so that it is never
 * scrolled out of a narrow column, then chips for All, the saved lists and
 * the first pinned categories. The button names the selected category when
 * no chip does.
 */
@Component({
  selector: 'app-category-chips',
  imports: [CategoryToggle],
  template: `
    <button
      appCategoryToggle
      class="chip picker"
      [label]="drawerLabel()"
      [count]="categories().length"
      [expanded]="expanded()"
      [attr.aria-pressed]="drawerLabel() !== 'Categories'"
      (click)="drawerToggle.emit()"
    ></button>
    <button
      type="button"
      class="chip"
      [attr.aria-pressed]="selected() === undefined"
      (click)="selectedChange.emit(null)"
    >
      All
    </button>
    @for (extra of extras(); track extra.id) {
      <button
        type="button"
        class="chip"
        [attr.aria-pressed]="selected() === extra.id"
        (click)="selectedChange.emit(extra.id)"
      >
        {{ shortLabel(extra) }}
      </button>
    }
    @for (pinned of pinned(); track pinned.category_id) {
      <button
        type="button"
        class="chip"
        [attr.aria-pressed]="selected() === pinned.category_id"
        (click)="selectedChange.emit(pinned.category_id)"
      >
        {{ pinned.category_name }}
      </button>
    }
  `,
  host: {
    role: 'group',
    'aria-label': 'Lists',
  },
  styles: `
    :host {
      display: flex;
      gap: 0.4rem;
      overflow-x: auto;
      scrollbar-width: none;
    }
    button {
      flex: none;
    }
  `,
})
export class CategoryChips {
  private readonly library = inject(LibraryStore);

  readonly kind = input.required<StreamKind>();
  readonly extras = input<readonly ExtraCategory[]>([]);
  readonly categories = input<readonly Category[]>([]);
  readonly selected = input<string>();
  /** Whether the drawer is open. */
  readonly expanded = input(false);

  readonly selectedChange = output<string | null>();
  readonly drawerToggle = output<void>();

  private readonly toggle = viewChild.required(CategoryToggle);

  protected readonly pinned = computed(() => {
    const byId = new Map(this.categories().map((c) => [c.category_id, c]));
    return this.library
      .categoryPrefs(this.kind())
      .pinned.flatMap((id) => byId.get(id) ?? [])
      .slice(0, PINNED_CHIPS);
  });
  protected readonly drawerLabel = computed(() => {
    const selected = this.selected();
    const inChips =
      selected === undefined ||
      isSavedList(selected) ||
      this.pinned().some((c) => c.category_id === selected);
    return inChips ? 'Categories' : categoryLabel(selected, this.extras(), this.categories());
  });

  protected shortLabel(extra: ExtraCategory): string {
    return SHORT_LABELS[extra.id] ?? extra.label;
  }

  /** Focus goes back to the drawer button when the drawer closes. */
  focus(): void {
    this.toggle().focus();
  }
}
