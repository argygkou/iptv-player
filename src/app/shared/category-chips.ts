import { Component, computed, inject, input, linkedSignal, output, viewChild } from '@angular/core';

import { LibraryStore } from '../core/library/library-store';
import { Category, StreamKind } from '../core/xtream/xtream.models';
import { categoryLabel } from './category-drawer';
import { categoryGroupKey, groupCategories, isCategoryHidden } from './category-groups';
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
 * no chip does. A second row lists the countries; a country opens its
 * categories in that row.
 */
@Component({
  selector: 'app-category-chips',
  imports: [CategoryToggle],
  template: `
    <div class="row" (wheel)="scrollSideways($event)">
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
    </div>
    @if (groups().length > 1) {
      <div
        class="row"
        role="group"
        [attr.aria-label]="openGroup() ? openGroup()!.name : 'Countries'"
        (wheel)="scrollSideways($event)"
      >
        @if (openGroup(); as group) {
          <button
            type="button"
            class="chip back"
            [attr.aria-label]="'Back to all countries from ' + group.name"
            (click)="openKey.set(null)"
          >
            ‹ {{ group.name }}
          </button>
          @for (entry of group.categories; track entry.category.category_id) {
            <button
              type="button"
              class="chip"
              [attr.aria-pressed]="selected() === entry.category.category_id"
              (click)="selectedChange.emit(entry.category.category_id)"
            >
              {{ entry.label }}
            </button>
          }
        } @else {
          @for (group of groups(); track group.key) {
            <button type="button" class="chip country" (click)="openKey.set(group.key)">
              {{ group.name }} <span class="count">{{ group.categories.length }}</span>
            </button>
          }
        }
      </div>
    }
  `,
  host: {
    role: 'group',
    'aria-label': 'Lists and countries',
  },
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      min-width: 0;
    }
    .row {
      display: flex;
      gap: 0.4rem;
      overflow-x: auto;
      scrollbar-width: none;
    }
    .country,
    .back {
      color: var(--text-muted);
      border-style: dashed;
    }
    .back {
      color: var(--text);
      border-style: solid;
      font-weight: 600;
    }
    .count {
      margin-left: 0.15rem;
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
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
      this.pinned().some((c) => c.category_id === selected) ||
      !!this.openGroup()?.categories.some((e) => e.category.category_id === selected);
    return inChips ? 'Categories' : categoryLabel(selected, this.extras(), this.categories());
  });

  /**
   * The country groups for the second row, without the ones the user hid.
   * "Other" (categories without a country) is left to the drawer.
   */
  protected readonly groups = computed(() => {
    const prefs = this.library.categoryPrefs(this.kind());
    return groupCategories(this.categories())
      .filter((group) => group.key !== null && !prefs.hiddenGroups.includes(group.key))
      .map((group) => ({
        ...group,
        categories: group.categories.filter((e) => !isCategoryHidden(e.category, prefs)),
      }))
      .filter((group) => group.categories.length);
  });
  /** The country whose categories the second row shows; follows the selection. */
  protected readonly openKey = linkedSignal<string | null>(() => {
    const selected = this.categories().find((c) => c.category_id === this.selected());
    return (selected && categoryGroupKey(selected)) ?? null;
  });
  protected readonly openGroup = computed(() =>
    this.groups().find((group) => group.key === this.openKey()),
  );

  protected shortLabel(extra: ExtraCategory): string {
    return SHORT_LABELS[extra.id] ?? extra.label;
  }

  /** A mouse wheel scrolls a row that overflows sideways, which has no scrollbar. */
  protected scrollSideways(event: WheelEvent): void {
    const row = event.currentTarget as HTMLElement;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && row.scrollWidth > row.clientWidth) {
      row.scrollLeft += event.deltaY;
      event.preventDefault();
    }
  }

  /** Focus goes back to the drawer button when the drawer closes. */
  focus(): void {
    this.toggle().focus();
  }
}
