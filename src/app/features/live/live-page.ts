import { DatePipe, formatDate } from '@angular/common';
import {
  afterNextRender,
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  LOCALE_ID,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';

import { LibraryStore } from '../../core/library/library-store';
import { LibraryItem, libraryKey } from '../../core/library/library.models';
import { SessionStore } from '../../core/session/session-store';
import {
  archiveDays,
  canCatchUp,
  catchupMinutes,
  isAiring,
  nowAndNext,
  panelTime,
  progress,
  timeLeft,
} from '../../core/xtream/epg';
import { CatalogueStore, inCategory } from '../../core/xtream/catalogue-store';
import { TvGuide } from '../../core/xtream/tv-guide';
import { XtreamApi } from '../../core/xtream/xtream-api';
import { LiveStream, Programme } from '../../core/xtream/xtream.models';
import { CatalogueRefresh } from '../../shared/catalogue-refresh';
import {
  firstCategory,
  groupCategories,
  hiddenCategoryIds,
  withoutHidden,
} from '../../shared/category-groups';
import { LastCategory } from '../../core/library/last-category';
import { CategoryDrawer, categoryPath } from '../../shared/category-drawer';
import { CategoryList } from '../../shared/category-list';
import { CategoryToggle } from '../../shared/category-toggle';
import { FavouriteButton } from '../../shared/favourite-button';
import { Icon } from '../../shared/icon';
import { Theatre } from '../../shared/theatre';
import { Clock } from '../../shared/clock';
import { InView } from '../../shared/in-view';
import { FAVOURITES, isSavedList } from '../../shared/saved-lists';
import { filterByName } from '../../shared/search';
import { NativePlayback, PlayerInfo } from '../../shared/player/native-playback';
import { liveFormat } from '../../shared/player/live-format';
import { VideoPlayer } from '../../shared/player/video-player';

const HOUR = 60 * 60 * 1000;
/** How far back the programme list goes on a channel with catch-up. */
const CATCHUP_LIST_HOURS = 24;
const UPCOMING_HOURS = 12;
/** Channels rendered at a time; more are added on scroll. */
const CHANNEL_PAGE = 200;
/** How often the channel rows' "on now" is fetched again, and how far ahead. */
const ROW_GUIDE_EVERY = 30 * 60 * 1000;
const ROW_GUIDE_AHEAD = 3 * HOUR;

/** How far a finger must travel on the player to change the channel, in CSS pixels. */
const SWIPE_DISTANCE = 60;

/** What a channel row shows about the programme on now. */
interface OnNow {
  title: string;
  progress: number;
  left: string;
}

@Component({
  selector: 'app-live-page',
  imports: [
    CatalogueRefresh,
    CategoryList,
    CategoryToggle,
    FavouriteButton,
    Icon,
    InView,
    VideoPlayer,
    DatePipe,
  ],
  templateUrl: './live-page.html',
  styleUrls: ['../../shared/catalogue-layout.scss', './live-page.scss'],
  host: {
    '[class.playing]': '!!item()',
    '[class.show-guide]': "phonePanel() === 'guide'",
    '[class.theatre]': 'theatre.on()',
    '(document:keydown)': 'onKeydown($event)',
  },
})
export class LivePage {
  private readonly api = inject(XtreamApi);
  private readonly catalogue = inject(CatalogueStore);
  private readonly router = inject(Router);
  private readonly session = inject(SessionStore);
  private readonly tvGuide = inject(TvGuide);
  private readonly locale = inject(LOCALE_ID);
  protected readonly clock = inject(Clock);
  protected readonly library = inject(LibraryStore);
  protected readonly fullscreen = inject(NativePlayback).fullscreen;
  protected readonly theatre = inject(Theatre);

  /** Query params, bound through `withComponentInputBinding`. */
  readonly categoryParam = input<string | undefined>(undefined, { alias: 'category' });
  readonly channel = input<string>();
  /** Catch-up: start and end of the recorded programme, in Unix seconds. */
  readonly catchup = input<string>();
  readonly until = input<string>();

  protected readonly search = signal('');
  /** Recently watched channels are on My List, not here. */
  protected readonly extras = [FAVOURITES];
  protected readonly favouritesId = FAVOURITES.id;

  protected readonly drawer = new CategoryDrawer();
  /** What the category dropdown says: "All channels", "Favourites" or "Greece › News". */
  protected readonly pickerLabel = computed(() =>
    this.search()
      ? 'Searching every category'
      : categoryPath(
          this.category(),
          this.extras,
          this.categories.value() ?? [],
          'Choose a category',
        ),
  );
  /**
   * On phones, what the space under the player shows. Back to the channels
   * whenever nothing plays, since the switch is only shown with a channel.
   */
  protected readonly phonePanel = linkedSignal<boolean, 'channels' | 'guide'>({
    source: () => !!this.item(),
    computation: () => 'channels',
  });

  protected readonly categories = this.catalogue.liveCategories.load();
  private readonly lastCategory = inject(LastCategory);
  /**
   * The category shown: the one in the link, the playing channel's, the one
   * used last, the favourites, else the first. There is no "All": a panel
   * can have thousands of channels.
   */
  protected readonly category = computed(() =>
    // Nothing until the categories load, so no list shows and jumps away.
    this.categories.isLoading()
      ? this.categoryParam()
      : (this.categoryParam() ??
        this.channelCategory() ??
        this.lastCategory.get('live', this.categories.value() ?? []) ??
        (this.library.favouritesOf('live').length ? FAVOURITES.id : undefined) ??
        firstCategory(this.categories.value() ?? [], this.library.categoryPrefs('live'))),
  );
  /** A channel opened without a category (from My List) shows its own. */
  private readonly channelCategory = computed(() => {
    const id = this.channel();
    const stream = id && this.streams.value().find((s) => String(s.stream_id) === id);
    return stream ? String(stream.category_id) : undefined;
  });
  /** Category names as the list shows them, for search results from every category. */
  protected readonly categoryNames = computed(() => {
    const names = new Map<string, string>();
    for (const group of groupCategories(this.categories.value() ?? [])) {
      for (const entry of group.categories) {
        names.set(
          entry.category.category_id,
          group.key === null ? entry.label : `${group.name} › ${entry.label}`,
        );
      }
    }
    return names;
  });
  /** Every channel; the categories and the saved lists pick from it. */
  protected readonly streams = this.catalogue.liveStreams.load();
  protected readonly lists = [this.categories, this.streams];
  private readonly listed = computed(() => {
    const streams = this.streams.value();
    const category = this.category();
    if (category === FAVOURITES.id) {
      return pick(streams, this.library.favouritesOf('live'));
    }
    if (category === undefined) {
      return [];
    }
    return inCategory(streams, isSavedList(category) ? undefined : category);
  });
  /** Search looks through every channel, outside the categories the user hid. */
  private readonly searchable = computed(() => {
    const prefs = this.library.categoryPrefs('live');
    return withoutHidden(this.streams.value(), hiddenCategoryIds(this.categories.value(), prefs));
  });
  protected readonly visibleStreams = computed(() =>
    this.search() ? filterByName(this.searchable(), this.search()) : this.listed(),
  );
  /**
   * Providers have tens of thousands of channels; rendering them all makes
   * every change detection pass on this page slow.
   */
  protected readonly channelLimit = linkedSignal({
    source: this.visibleStreams,
    computation: () => CHANNEL_PAGE,
  });
  protected readonly shownStreams = computed(() =>
    this.visibleStreams().slice(0, this.channelLimit()),
  );
  protected readonly channelPage = CHANNEL_PAGE;
  /**
   * What is on now on the listed channels, from the full guide only: short
   * EPG would cost a request per channel. Fetched again every half hour.
   */
  private readonly rowGuideParams = computed(
    () => ({
      streams: this.shownStreams(),
      slot: Math.floor(this.clock.now().getTime() / ROW_GUIDE_EVERY),
      version: this.tvGuide.version(),
    }),
    // The clock ticks every 30 seconds; only a new slot loads the guide again.
    {
      equal: (a, b) => a.streams === b.streams && a.slot === b.slot && a.version === b.version,
    },
  );
  private readonly rowGuide = resource({
    params: () => this.rowGuideParams(),
    loader: ({ params: { streams }, abortSignal }) => {
      const now = new Date();
      return this.tvGuide.programmes(
        streams,
        now,
        new Date(now.getTime() + ROW_GUIDE_AHEAD),
        abortSignal,
        { shortEpg: false },
      );
    },
  });
  /** The last guide loaded, kept while the next loads so the rows do not flicker. */
  private readonly rowProgrammes = linkedSignal<
    Map<string, Programme[]> | undefined,
    Map<string, Programme[]>
  >({
    source: () => (this.rowGuide.hasValue() ? this.rowGuide.value() : undefined),
    computation: (loaded, previous) => loaded ?? previous?.value ?? new Map(),
  });
  protected readonly onNow = computed(() => {
    const now = this.clock.now();
    const result = new Map<string, OnNow>();
    for (const [id, list] of this.rowProgrammes()) {
      const current = list.find((p) => isAiring(p, now));
      if (current) {
        result.set(id, {
          title: current.title,
          progress: progress(current, now),
          left: timeLeft(current, now, true),
        });
      }
    }
    return result;
  });

  /** From all channels, so the one playing stays known while another category is browsed. */
  protected readonly selected = computed(
    () => {
      const id = this.channel();
      return this.streams.value().find((s) => String(s.stream_id) === id);
    },
    // The same channel from another list is not a change; it would reload its guide.
    { equal: (a, b) => a?.stream_id === b?.stream_id },
  );

  /** The recorded programme being watched instead of the live channel. */
  protected readonly recording = computed<Programme | undefined>(() => {
    const [start, end] = [Number(this.catchup()), Number(this.until())];
    if (!start || !end || end <= start) {
      return undefined;
    }
    const programme = this.epg.hasValue()
      ? this.epg.value().find((p) => p.start.getTime() === start * 1000)
      : undefined;
    return (
      programme ?? {
        title: 'Catch-up',
        description: '',
        start: new Date(start * 1000),
        end: new Date(end * 1000),
      }
    );
  });

  /** The selected channel as the library stores it. */
  protected readonly item = computed<LibraryItem | undefined>(() => {
    const stream = this.selected();
    return (
      stream && {
        kind: 'live',
        id: String(stream.stream_id),
        name: stream.name,
        image: stream.stream_icon ?? '',
      }
    );
  });

  protected readonly playback = resource({
    params: () => {
      const channel = this.channel();
      const [start, end] = [Number(this.catchup()), Number(this.until())];
      if (!channel) {
        return undefined;
      }
      return {
        channel,
        catchup: start && end > start ? { start, end } : undefined,
        timeZone: this.session.account()?.server_info.timezone,
        formats: this.session.account()?.user_info.allowed_output_formats,
      };
    },
    loader: async ({ params: { channel, catchup, timeZone, formats } }) => {
      const format = liveFormat(formats);
      if (!catchup) {
        return this.api.streamUrl('live', channel, format);
      }
      const programme = {
        title: '',
        description: '',
        start: new Date(catchup.start * 1000),
        end: new Date(catchup.end * 1000),
      };
      return this.api.catchupUrl(
        channel,
        panelTime(programme.start, timeZone),
        catchupMinutes(programme),
        format,
      );
    },
  });

  /**
   * The channel's programmes: from now (or from a day back with catch-up) to
   * 12 hours ahead. "Now" is read when the channel changes, not on every tick.
   */
  protected readonly epg = resource({
    params: () => {
      const stream = this.selected();
      return stream && { stream, version: this.tvGuide.version() };
    },
    loader: async ({ params: { stream }, abortSignal }) => {
      const now = Date.now();
      const back = archiveDays(stream) > 0 ? CATCHUP_LIST_HOURS : 0;
      const guide = await this.tvGuide.programmes(
        [stream],
        new Date(now - back * HOUR),
        new Date(now + UPCOMING_HOURS * HOUR),
        abortSignal,
      );
      return guide.get(String(stream.stream_id)) ?? [];
    },
  });
  /** Without catch-up, past programmes are of no use. */
  protected readonly programmes = computed(() => {
    const list = this.epg.hasValue() ? this.epg.value() : [];
    const stream = this.selected();
    const now = this.clock.now();
    return stream && archiveDays(stream) > 0 ? list : list.filter((p) => p.end > now);
  });

  /** The guide for the fullscreen player, which hides this page. */
  protected readonly playerInfo = computed<PlayerInfo | undefined>(() => {
    const stream = this.selected();
    if (!stream) {
      return undefined;
    }
    const line = (label: string, p: Programme) =>
      `${label} ${this.time(p.start)}–${this.time(p.end)}  ${p.title}`;
    const recording = this.recording();
    if (recording) {
      return {
        title: `${stream.name}: ${recording.title}`,
        details: `${stream.name}\n${line('Catch-up', recording)}`,
        artwork: stream.stream_icon,
      };
    }
    const { current, next } = nowAndNext(this.programmes(), this.clock.now());
    return {
      title: current ? `${stream.name}: ${current.title}` : stream.name,
      details: [stream.name, current && line('Now', current), next && line('Next', next)]
        .filter(Boolean)
        .join('\n'),
      artwork: stream.stream_icon,
    };
  });

  /** The programme on now, for the line under the player. */
  protected readonly current = computed(
    () => this.recording() ?? nowAndNext(this.programmes(), this.clock.now()).current,
  );
  /** Only for what airs now: a recording has no time left on air. */
  protected readonly currentLeft = computed(() => {
    const current = this.current();
    return current && !this.recording() ? timeLeft(current, this.clock.now()) : undefined;
  });

  private readonly epgList = viewChild<ElementRef<HTMLElement>>('epgList');

  protected readonly isAiring = (p: Programme) => isAiring(p, this.clock.now());
  protected readonly progress = (p: Programme) => progress(p, this.clock.now());
  protected readonly canCatchUp = (p: Programme) => {
    const stream = this.selected();
    return !!stream && canCatchUp(stream, p, this.clock.now());
  };
  protected readonly isPlaying = (p: Programme) =>
    this.recording()?.start.getTime() === p.start.getTime();

  constructor() {
    // Theatre mode belongs to this page; other pages get the rail back.
    inject(DestroyRef).onDestroy(() => this.theatre.on.set(false));
    // With nothing playing there is nothing to watch in theatre mode. A phone
    // turned sideways is a small TV: the picture fills it, and swipes zap.
    const landscape = signal(this.landscape.matches);
    const turned = (event: MediaQueryListEvent) => landscape.set(event.matches);
    this.landscape.addEventListener('change', turned);
    inject(DestroyRef).onDestroy(() => this.landscape.removeEventListener('change', turned));
    effect(() => {
      const [playing, sideways] = [!!this.item(), landscape()];
      untracked(() => {
        if (!playing) {
          this.theatre.on.set(false);
          this.wasLandscape = false;
        } else if (sideways !== this.wasLandscape) {
          // Only on turning, so T still works either way round.
          this.theatre.on.set(sideways);
          this.wasLandscape = sideways;
        }
      });
    });
    // A category opened from a link (the guide, My List) becomes the last used too.
    effect(() => {
      const param = this.categoryParam();
      if (param !== undefined) {
        untracked(() => this.lastCategory.set('live', param));
      }
    });
    // Bring what is on (or the recording being watched) into view, past the archive above it.
    // Not on every clock tick, so reading ahead is not interrupted.
    afterRenderEffect(() => {
      if (this.epg.hasValue()) {
        this.epg.value();
      }
      this.recording();
      this.fullscreen();
      // On phones the guide is hidden until its tab is picked, and can't scroll before.
      this.phonePanel();
      const list = this.epgList()?.nativeElement;
      const current =
        list?.querySelector<HTMLElement>('.playing') ?? list?.querySelector<HTMLElement>('.airing');
      if (list && current) {
        list.scrollTop += current.getBoundingClientRect().top - list.getBoundingClientRect().top;
      }
    });
  }

  /** T toggles theatre mode and Escape leaves it, unless typing in a box. */
  protected onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (event.ctrlKey || event.metaKey || event.altKey || target?.closest('input, textarea')) {
      return;
    }
    if ((event.key === 't' || event.key === 'T') && this.item()) {
      this.theatre.toggle();
    } else if (event.key === 'Escape' && this.theatre.on() && !this.drawer.open()) {
      this.theatre.on.set(false);
    } else if (
      (event.key === 'PageUp' || event.key === 'PageDown') &&
      this.item() &&
      !this.drawer.open()
    ) {
      event.preventDefault();
      void this.zap(event.key === 'PageDown' ? 1 : -1);
    }
  }

  /**
   * Channel up or down in the list shown: Page Up / Page Down, or a swipe on
   * the player in landscape on a phone. From the last channel it wraps round.
   */
  protected async zap(step: 1 | -1): Promise<void> {
    const list = this.visibleStreams();
    if (!list.length) {
      return;
    }
    const index = list.findIndex((s) => this.channelId(s) === this.channel());
    // A channel playing from outside the list starts it from either end.
    const from = index < 0 ? (step === 1 ? -1 : list.length) : index;
    const next = list[(from + step + list.length) % list.length];
    // Keep the channel in the rendered page of the list, so it can be scrolled to.
    const position = list.indexOf(next);
    if (position >= this.channelLimit()) {
      this.channelLimit.set(position + 1);
    }
    // Scroll once the new channel is selected and drawn, not the old one.
    await this.selectChannel(next);
    afterNextRender(
      () => {
        this.host
          .querySelector('.channels .active')
          ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      },
      { injector: this.injector },
    );
  }

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly landscape = matchMedia(
    '(orientation: landscape) and (max-height: 599px) and (pointer: coarse)',
  );
  private wasLandscape = false;
  private swipeStart: { x: number; y: number } | null = null;

  protected onTouchStart(event: TouchEvent): void {
    const touch = event.touches[0];
    this.swipeStart =
      event.touches.length === 1 && this.landscape.matches && !this.recording()
        ? { x: touch.clientX, y: touch.clientY }
        : null;
  }

  /** A vertical swipe on the player in landscape changes the channel, like a TV remote. */
  protected onTouchEnd(event: TouchEvent): void {
    const start = this.swipeStart;
    this.swipeStart = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) {
      return;
    }
    const [dx, dy] = [touch.clientX - start.x, touch.clientY - start.y];
    if (Math.abs(dy) > SWIPE_DISTANCE && Math.abs(dy) > Math.abs(dx) * 2) {
      void this.zap(dy < 0 ? 1 : -1);
    }
  }

  protected categoryId(stream: LiveStream): string {
    return String(stream.category_id);
  }

  protected selectCategory(categoryId: string | null): void {
    this.search.set('');
    void this.router.navigate([], {
      queryParams: { category: categoryId },
      queryParamsHandling: 'merge',
    });
  }

  /**
   * Keeps the open category in the link, so a channel picked from the
   * favourites does not move the list to its own category; a search result
   * opens its own.
   */
  protected selectChannel(stream: LiveStream): Promise<boolean> {
    const category = this.search() ? this.categoryId(stream) : this.category();
    return this.router.navigate([], {
      queryParams: { category, channel: String(stream.stream_id), catchup: null, until: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Plays the programme's recording; the one on now starts over. */
  protected watchRecording(programme: Programme): void {
    void this.router.navigate([], {
      queryParams: {
        catchup: Math.floor(programme.start.getTime() / 1000),
        until: Math.floor(programme.end.getTime() / 1000),
      },
      queryParamsHandling: 'merge',
    });
  }

  protected backToLive(): void {
    void this.router.navigate([], {
      queryParams: { catchup: null, until: null },
      queryParamsHandling: 'merge',
    });
  }

  private time(date: Date): string {
    return formatDate(date, 'HH:mm', this.locale);
  }

  protected channelId(stream: LiveStream): string {
    return String(stream.stream_id);
  }

  protected isFavourite(stream: LiveStream): boolean {
    return this.library.isFavourite('live', String(stream.stream_id));
  }
}

/** The channels in `items`, in the order of `items`. */
function pick(streams: readonly LiveStream[], items: LibraryItem[]): LiveStream[] {
  const byId = new Map(streams.map((s) => [libraryKey('live', String(s.stream_id)), s]));
  return items.flatMap((item) => byId.get(libraryKey('live', item.id)) ?? []);
}
