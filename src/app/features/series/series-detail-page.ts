import { Location } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
  untracked,
} from '@angular/core';

import { LibraryStore } from '../../core/library/library-store';
import {
  isFinished,
  LibraryItem,
  resumePosition,
  watchedFraction,
} from '../../core/library/library.models';
import { XtreamApi } from '../../core/xtream/xtream-api';
import { Episode, SeriesInfo } from '../../core/xtream/xtream.models';
import { Icon } from '../../shared/icon';
import { FavouriteButton } from '../../shared/favourite-button';
import { VideoPlayer } from '../../shared/player/video-player';

/** Normalises the `episodes` payload, which panels send as an object or an array. */
export function episodesBySeason(info: SeriesInfo): Map<string, Episode[]> {
  const entries = Array.isArray(info.episodes)
    ? info.episodes.map((list) => [String(list[0]?.season ?? ''), list] as const)
    : Object.entries(info.episodes);
  return new Map(
    entries
      .filter(([season, list]) => season !== '' && list.length > 0)
      .sort(([a], [b]) => Number(a) - Number(b)),
  );
}

/** An episode as the library stores it, named so it reads well in lists. */
export function episodeItem(seriesId: string, info: SeriesInfo, episode: Episode): LibraryItem {
  return {
    kind: 'episode',
    id: String(episode.id),
    name: `S${episode.season}E${episode.episode_num} · ${episode.title}`,
    image: episode.info?.movie_image || info.info.cover || '',
    seriesId,
    seriesName: info.info.name,
  };
}

/** How long the Up next card counts down before the next episode starts. */
const UP_NEXT_SECONDS = 10;

interface Playing {
  episode: Episode;
  item: LibraryItem;
  url: string;
  start: number;
}

@Component({
  selector: 'app-series-detail-page',
  imports: [FavouriteButton, Icon, VideoPlayer],
  templateUrl: './series-detail-page.html',
  styleUrls: ['../movies/detail.scss', './series-detail-page.scss'],
})
export class SeriesDetailPage {
  private readonly api = inject(XtreamApi);
  private readonly library = inject(LibraryStore);
  protected readonly location = inject(Location);

  /** Route param. */
  readonly id = input.required<string>();
  /** Query param: an episode to play straight away, from the saved position. */
  readonly episode = input<string>();

  protected readonly details = resource({
    params: () => this.id(),
    loader: ({ params }) => this.api.seriesInfo(params),
  });
  protected readonly seasons = computed(() =>
    this.details.hasValue() ? episodesBySeason(this.details.value()) : new Map<string, Episode[]>(),
  );
  protected readonly seasonKeys = computed(() => [...this.seasons().keys()]);
  protected readonly season = linkedSignal(() => this.seasonKeys()[0] ?? null);
  protected readonly episodes = computed(() => this.seasons().get(this.season() ?? '') ?? []);

  protected readonly item = computed<LibraryItem | undefined>(() => {
    if (!this.details.hasValue()) {
      return undefined;
    }
    const { info } = this.details.value();
    return { kind: 'series', id: this.id(), name: info.name, image: info.cover ?? '' };
  });

  /**
   * The episode the Resume button plays: the one last left part-way, or the
   * first one when none was.
   */
  protected readonly next = computed(() => {
    const all = [...this.seasons().values()].flat();
    const left = this.library
      .continueWatching()
      .find((w) => w.kind === 'episode' && w.seriesId === this.id());
    const resumed = left && all.find((e) => String(e.id) === left.id);
    const episode = resumed ?? all[0];
    return episode && { episode, season: String(episode.season), resume: !!resumed };
  });
  protected readonly backdrop = computed(() => {
    const url = this.details.hasValue() ? this.details.value().info.backdrop_path?.[0] : undefined;
    return url ? `url("${url}")` : null;
  });

  protected readonly playing = signal<Playing | null>(null);
  /** The episode after the one playing, across seasons. */
  protected readonly following = computed(() => {
    const current = this.playing()?.episode;
    if (!current) {
      return undefined;
    }
    const all = [...this.seasons().values()].flat();
    const index = all.findIndex((e) => String(e.id) === String(current.id));
    return index < 0 ? undefined : all[index + 1];
  });
  /** Seconds until the next episode starts, once one ended; `null` when not counting. */
  protected readonly countdown = signal<number | null>(null);
  private countdownTimer: ReturnType<typeof setInterval> | undefined;
  protected readonly playError = signal<string | null>(null);

  constructor() {
    inject(DestroyRef).onDestroy(() => clearInterval(this.countdownTimer));
    effect(() => {
      const id = this.episode();
      const seasons = this.seasons();
      const episode = [...seasons.values()].flat().find((e) => String(e.id) === id);
      if (episode) {
        untracked(() => {
          this.season.set(String(episode.season));
          void this.play(episode);
        });
      }
    });
  }

  /** An episode ended: the next one starts after a short countdown. */
  protected onEnded(): void {
    if (!this.following()) {
      return;
    }
    this.cancelUpNext();
    this.countdown.set(UP_NEXT_SECONDS);
    this.countdownTimer = setInterval(() => {
      const left = (this.countdown() ?? 1) - 1;
      if (left > 0) {
        this.countdown.set(left);
      } else {
        this.playFollowing();
      }
    }, 1000);
  }

  protected cancelUpNext(): void {
    clearInterval(this.countdownTimer);
    this.countdownTimer = undefined;
    this.countdown.set(null);
  }

  protected playFollowing(): void {
    const next = this.following();
    this.cancelUpNext();
    if (next) {
      this.season.set(String(next.season));
      void this.play(next);
    }
  }

  /** Plays the episode from where it was left, or from the start. */
  protected async play(episode: Episode): Promise<void> {
    this.cancelUpNext();
    if (!this.details.hasValue()) {
      return;
    }
    try {
      const item = episodeItem(this.id(), this.details.value(), episode);
      const start = resumePosition(this.library.watched('episode', item.id));
      const url = await this.api.streamUrl('series', episode.id, episode.container_extension);
      this.playing.set({ episode, item, url, start });
    } catch (err) {
      this.playError.set(String(err));
    }
  }

  protected watched(episode: Episode): number | null {
    return watchedFraction(this.library.watched('episode', String(episode.id)));
  }

  protected finished(episode: Episode): boolean {
    const watched = this.library.watched('episode', String(episode.id));
    return watched !== undefined && isFinished(watched);
  }
}
