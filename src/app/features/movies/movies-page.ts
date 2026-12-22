import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';

import { LastCategory } from '../../core/library/last-category';
import { LibraryStore } from '../../core/library/library-store';
import { LibraryItem, watchedFraction } from '../../core/library/library.models';
import { CatalogueStore, inCategory } from '../../core/xtream/catalogue-store';
import { CatalogueRefresh } from '../../shared/catalogue-refresh';
import { ClearHistory } from '../../shared/clear-history';
import { hiddenCategoryIds, withoutHidden } from '../../shared/category-groups';
import { CategoryDrawer, categoryPath } from '../../shared/category-drawer';
import { CategoryList } from '../../shared/category-list';
import { CategoryToggle } from '../../shared/category-toggle';
import { PosterGrid, PosterItem } from '../../shared/poster-grid';
import { ResumeBanner } from '../../shared/resume-banner';
import { CONTINUE, FAVOURITES, isSavedList } from '../../shared/saved-lists';
import { filterByName } from '../../shared/search';

@Component({
  selector: 'app-movies-page',
  imports: [CatalogueRefresh, CategoryToggle, CategoryList, ClearHistory, PosterGrid, ResumeBanner],
  template: `
    <app-category-list
      #categoryList
      id="categories"
      kind="movie"
      [class.open]="drawer.open()"
      [extras]="extras"
      [categories]="categories.value()"
      [selected]="category() ?? null"
      (selectedChange)="selectCategory($event); drawer.hide(toggle)"
      (keydown.escape)="drawer.hide(toggle)"
    >
      <app-catalogue-refresh [lists]="lists" />
    </app-category-list>
    @if (drawer.open()) {
      <div class="scrim" (click)="drawer.hide(toggle)"></div>
    }
    <!-- The drawer is modal: the page behind it is out of reach while it is open. -->
    <section class="content" [inert]="drawer.open()">
      <div class="head">
        <div class="heading">
          <h1>Movies</h1>
          <span class="count">{{ items().length }} titles</span>
          @if (continuing(); as continuing) {
            <app-clear-history
              list="Continue watching"
              [items]="continuing"
              (cleared)="searchBox.focus()"
            />
          }
        </div>
        <div class="filters">
          <button
            appCategoryToggle
            #toggle
            class="picker"
            [label]="pickerLabel()"
            [expanded]="drawer.open()"
            (click)="drawer.toggle(categoryList, toggle)"
          ></button>
          <input
            #searchBox
            type="search"
            placeholder="Search movies"
            aria-label="Search movies"
            [value]="search()"
            (input)="search.set($any($event.target).value)"
          />
        </div>
      </div>
      <div class="scroll">
        @if (banner(); as banner) {
          <app-resume-banner
            [watched]="banner.watched"
            [title]="banner.title"
            [subtitle]="banner.subtitle"
            [link]="banner.link"
            [queryParams]="banner.queryParams"
          />
        }
        @if (saved(); as saved) {
          <app-poster-grid [items]="saved" />
        } @else if (movies.isLoading()) {
          <p class="status">Loading movies…</p>
        } @else if (movies.error()) {
          <p class="status error">{{ movies.error() }}</p>
        } @else {
          <app-poster-grid [items]="items()" />
        }
      </div>
    </section>
  `,
  styleUrls: ['../../shared/catalogue-layout.scss', '../../shared/catalogue-page.scss'],
})
export class MoviesPage {
  private readonly catalogue = inject(CatalogueStore);
  private readonly router = inject(Router);
  private readonly library = inject(LibraryStore);

  readonly categoryParam = input<string | undefined>(undefined, { alias: 'category' });
  private readonly lastCategory = inject(LastCategory);
  protected readonly search = signal('');
  protected readonly extras = [FAVOURITES, CONTINUE];

  protected readonly drawer = new CategoryDrawer();
  protected readonly pickerLabel = computed(() =>
    categoryPath(this.category(), this.extras, this.categories.value() ?? [], 'All movies'),
  );
  protected readonly categories = this.catalogue.movieCategories.load();
  /** The category in the link, else the one used last; none is All. */
  protected readonly category = computed(
    () => this.categoryParam() ?? this.lastCategory.get('movie', this.categories.value() ?? []),
  );
  protected readonly movies = this.catalogue.movies.load();
  protected readonly lists = [this.categories, this.movies];
  /** What "Continue watching" holds, when that list is selected. */
  protected readonly continuing = computed(() =>
    this.category() === CONTINUE.id
      ? this.library.continueWatching().filter((w) => w.kind === 'movie')
      : null,
  );
  /** The movie to pick up again, above "All". */
  protected readonly banner = computed(() => {
    const watched = this.library.continueWatching().find((w) => w.kind === 'movie');
    return this.category() === undefined && !this.search() && watched
      ? {
          watched,
          title: watched.name,
          subtitle: undefined,
          link: ['/movies', watched.id],
          queryParams: { play: '1' },
        }
      : null;
  });
  /** "All" leaves out the categories the user hid. */
  private readonly listed = computed(() => {
    const category = this.category();
    if (isSavedList(category)) {
      return [];
    }
    const items = this.movies.value();
    if (category !== undefined) {
      return inCategory(items, category);
    }
    const prefs = this.library.categoryPrefs('movie');
    return withoutHidden(items, hiddenCategoryIds(this.categories.value(), prefs));
  });
  /** The favourites or continue-watching list, when one is selected. */
  protected readonly saved = computed(() => {
    const category = this.category();
    const items: LibraryItem[] | null =
      category === FAVOURITES.id
        ? this.library.favouritesOf('movie')
        : category === CONTINUE.id
          ? (this.continuing() ?? [])
          : null;
    return (
      items &&
      filterByName(items, this.search()).map((item) => this.poster(item.id, item.name, item.image))
    );
  });
  protected readonly items = computed<PosterItem[]>(
    () =>
      this.saved() ??
      filterByName(this.listed(), this.search()).map((m) =>
        this.poster(String(m.stream_id), m.name, m.stream_icon),
      ),
  );

  protected selectCategory(categoryId: string | null): void {
    this.lastCategory.set('movie', categoryId);
    void this.router.navigate([], { queryParams: { category: categoryId } });
  }

  private poster(id: string, name: string, image: string): PosterItem {
    return {
      id,
      name,
      image,
      link: ['/movies', id],
      progress: watchedFraction(this.library.watched('movie', id)),
    };
  }
}
