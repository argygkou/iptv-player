import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
  viewChild,
} from '@angular/core';

import { formatTime } from '../../core/library/library.models';
import { NativePlayback, PlayerTrack } from './native-playback';

/** How long the controls stay up while a stream plays untouched, in milliseconds. */
export const HIDE_AFTER = 3000;
/** How long a seek target is shown before the player's own position again, in milliseconds. */
export const SEEK_PATIENCE = 3000;
/** How close the player's position must come to a seek target to count as there, in seconds. */
const LANDED = 2;

/**
 * Touch controls for the iOS player, drawn by the page over the native
 * picture behind it: play and pause, a seek bar for movies and episodes, audio
 * and subtitle tracks, Picture in Picture, fullscreen, and the subtitle line. A tap on the
 * picture shows or hides them; they hide by themselves while a stream plays.
 */
@Component({
  selector: 'app-touch-controls',
  templateUrl: './touch-controls.html',
  styleUrl: './touch-controls.scss',
  host: {
    '[class.shown]': 'shown()',
    '(click)': 'tap($event)',
    '(focusin)': 'poke()',
    '(keydown.escape)': 'closeMenu()',
  },
})
export class TouchControls {
  readonly live = input(false);

  protected readonly playback = inject(NativePlayback);
  protected readonly formatTime = formatTime;

  protected readonly shown = signal(true);
  protected readonly menu = signal(false);
  /** Where the seek bar is while a finger drags it. */
  protected readonly scrub = signal<number | null>(null);
  /**
   * Where the last seek went, until the player reports getting there: its
   * position only updates twice a second, so the bar would jump back, and a
   * second tap on +10 would seek to the same place as the first.
   */
  private readonly target = signal<number | null>(null);
  private readonly menuButton = viewChild<ElementRef<HTMLButtonElement>>('menuButton');
  private readonly injector = inject(Injector);

  protected readonly state = this.playback.state;
  protected readonly phase = computed(() => this.state()?.phase ?? 'loading');
  protected readonly busy = computed(() => ['loading', 'buffering'].includes(this.phase()));
  protected readonly playing = computed(() => this.phase() === 'playing');
  protected readonly duration = computed(() => this.state()?.duration ?? null);
  protected readonly position = computed(
    () => this.scrub() ?? this.target() ?? this.state()?.position ?? 0,
  );
  protected readonly seekable = computed(
    () => !this.live() && !!this.state()?.canSeek && this.duration() !== null,
  );
  protected readonly audio = computed(() => this.state()?.audio ?? []);
  protected readonly subtitles = computed(() => this.state()?.subtitles ?? []);
  protected readonly hasTracks = computed(
    () => this.audio().length > 1 || this.subtitles().length > 0,
  );

  private timer: ReturnType<typeof setTimeout> | undefined;
  private patience: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // Up whenever the stream is not playing; down a while after it starts.
    effect(() => {
      if (this.playing()) {
        this.hideLater();
      } else {
        this.show();
      }
    });
    // The player got to the seek target.
    effect(() => {
      const [target, position] = [this.target(), this.state()?.position];
      if (target !== null && position !== undefined && Math.abs(position - target) < LANDED) {
        this.target.set(null);
      }
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      clearTimeout(this.patience);
    });
  }

  /** A tap on the picture, not on a control, shows or hides the controls. */
  protected tap(event: Event): void {
    const target = event.target as HTMLElement;
    if (target.closest('button, input, .menu')) {
      this.poke();
    } else if (this.shown()) {
      this.menu.set(false);
      this.shown.set(false);
      clearTimeout(this.timer);
    } else {
      this.poke();
    }
  }

  /** Any interaction keeps the controls up for a while longer. */
  protected poke(): void {
    this.show();
    this.hideLater();
  }

  protected togglePlay(): void {
    void this.playback.control({ action: this.playing() ? 'pause' : 'play' });
  }

  protected dragged(event: Event): void {
    this.scrub.set(Number((event.target as HTMLInputElement).value));
    this.poke();
  }

  protected seek(event: Event): void {
    this.seekTo(Number((event.target as HTMLInputElement).value));
    this.scrub.set(null);
  }

  protected skip(seconds: number): void {
    const duration = this.duration() ?? 0;
    this.seekTo(Math.min(Math.max(this.position() + seconds, 0), duration));
  }

  protected selectAudio(track: PlayerTrack): void {
    void this.playback.control({ action: 'audio', id: track.id });
    this.closeMenu();
  }

  protected selectSubtitle(track: PlayerTrack | null): void {
    void this.playback.control({ action: 'subtitle', id: track?.id ?? null });
    this.closeMenu();
  }

  /** Closes the track menu and gives focus back to its button. */
  protected closeMenu(): void {
    if (!this.menu()) {
      return;
    }
    this.menu.set(false);
    afterNextRender(() => this.menuButton()?.nativeElement.focus(), { injector: this.injector });
  }

  protected togglePip(): void {
    void this.playback.control({ action: 'pip' });
  }

  protected toggleFullscreen(): void {
    this.playback.fullscreen.update((fullscreen) => !fullscreen);
  }

  private seekTo(position: number): void {
    this.target.set(position);
    clearTimeout(this.patience);
    // Back to the player's own position if it never gets there.
    this.patience = setTimeout(() => this.target.set(null), SEEK_PATIENCE);
    void this.playback.control({ action: 'seek', position });
  }

  private show(): void {
    clearTimeout(this.timer);
    this.shown.set(true);
  }

  private hideLater(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      // Never while the user is choosing a track or dragging the seek bar.
      if (this.playing() && !this.menu() && this.scrub() === null) {
        this.shown.set(false);
      }
    }, HIDE_AFTER);
  }
}
