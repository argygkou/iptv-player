import { Service, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

import { Progress } from '../../core/library/library.models';
import { Bounds } from './bounds';
import { StreamFailure } from './stream-retry';

interface PlaybackError {
  /** The `open()` call the failing stream belongs to. */
  generation: number;
  message: string;
  /** The panel's HTTP status, when it refused or failed to serve the stream. */
  status: number | null;
}

/** A track the player can switch to. */
export interface PlayerTrack {
  id: number;
  label: string;
}

/** What the iOS player reports for the page's touch controls. */
export interface PlayerState {
  /** The `open()` call this belongs to. */
  generation: number;
  phase: 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'ended';
  /** Seconds. */
  position: number;
  /** `null` for live streams and files of unknown length. */
  duration: number | null;
  canSeek: boolean;
  audio: PlayerTrack[];
  audioId: number | null;
  subtitles: PlayerTrack[];
  /** `null` when subtitles are off. */
  subtitleId: number | null;
  /** Whether the Picture in Picture window can open. */
  canPip: boolean;
  /** Whether the picture is in that window. */
  pip: boolean;
}

/** What the touch controls ask of the iOS player. */
export type PlayerControl =
  | { action: 'play' | 'pause' | 'pip' }
  | { action: 'seek'; position: number }
  | { action: 'audio'; id: number }
  | { action: 'subtitle'; id: number | null };

/**
 * What to show about the stream where the page is out of sight: mpv's
 * controller in fullscreen, and the lock screen and Control Center on iOS.
 */
export interface PlayerInfo {
  /** For the title on mpv's controller and the lock screen. */
  title: string;
  /** For the banner shown on entering fullscreen and on `i`; may span lines. */
  details: string;
  /** The URL of a logo or poster, for the lock screen. */
  artwork?: string;
}

/**
 * Client for the native player in the Rust backend: libmpv on desktop, with its
 * own controls, and AetherEngine on iOS, whose picture sits behind the
 * transparent page so the page draws touch controls over it. There is one
 * native video view, so calls are queued: a `stop()` from a destroyed player
 * can never be overtaken by the `open()` that preceded it, and bounds updates
 * only reach the view while something is playing.
 */
@Service()
export class NativePlayback {
  /** Whether libmpv loaded; `false` in mock mode, off Windows, or with a broken DLL. */
  readonly available: Promise<boolean> = invoke<boolean>('player_available').catch(() => false);
  /** Whether the page draws the player's controls (iOS); mpv has its own on desktop. */
  readonly touch = signal(false);
  private readonly ios: Promise<boolean> = invoke<string>('platform')
    .then((platform) => {
      this.touch.set(platform === 'ios');
      return platform === 'ios';
    })
    .catch(() => false);

  /** Set when mpv's controls (button, double-click, F, Esc) toggle fullscreen. */
  readonly fullscreen = signal(false);
  /** The last error mpv reported for the current stream. */
  readonly error = signal<StreamFailure | null>(null);
  /** The iOS player's state for the current stream; `null` until it reports. */
  readonly state = signal<PlayerState | null>(null);
  /** Bumped when the current movie or episode plays to its end. */
  readonly ended = signal(0);
  /** The subtitle line to show now; the iOS player leaves drawing it to the page. */
  readonly subtitle = signal('');

  private queue: Promise<unknown> = Promise.resolve();
  private playing = false;
  private listening = false;
  private generation = 0;
  /** Latest bounds not yet sent; updates in between are dropped, not queued. */
  private pendingBounds: Bounds | null = null;

  /** `start` is in seconds, to resume a movie or episode. */
  open(url: string, live: boolean, bounds: Bounds, start = 0): Promise<void> {
    this.listen();
    this.error.set(null);
    this.state.set(null);
    this.subtitle.set('');
    // Set before the call: an error can arrive before `player_open` returns.
    const generation = ++this.generation;
    return this.enqueue(async () => {
      this.playing = true;
      await invoke('player_open', { media: { url, generation, live, start }, bounds });
      // The picture is behind the page on iOS, which shows through where the
      // page is transparent; the native view behind it has the page's colour.
      if (await this.ios) {
        document.documentElement.classList.add('native-underlay');
      }
    });
  }

  /** For the touch controls on iOS. */
  control(control: PlayerControl): Promise<void> {
    return this.enqueue(async () => {
      if (this.playing) {
        await invoke('player_control', { control });
      }
    });
  }

  setBounds(bounds: Bounds): Promise<void> {
    const scheduled = this.pendingBounds !== null;
    this.pendingBounds = bounds;
    if (scheduled) {
      return Promise.resolve();
    }
    return this.enqueue(async () => {
      const latest = this.pendingBounds;
      this.pendingBounds = null;
      if (this.playing && latest) {
        await invoke('player_set_bounds', { bounds: latest });
      }
    });
  }

  setInfo({ title, details, artwork }: PlayerInfo): Promise<void> {
    return this.enqueue(() => invoke('player_set_info', { title, details, artwork }));
  }

  /** Where the current file is; `null` when nothing is playing. */
  progress(): Promise<Progress | null> {
    return this.enqueue(async () =>
      this.playing ? invoke<Progress | null>('player_progress') : null,
    );
  }

  stop(): Promise<void> {
    return this.enqueue(async () => {
      this.playing = false;
      await invoke('player_stop');
      // mpv reports leaving fullscreen itself; the iOS fullscreen is the page's.
      if (await this.ios) {
        this.fullscreen.set(false);
      }
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private listen(): void {
    if (this.listening) {
      return;
    }
    this.listening = true;
    void listen<boolean>('player://fullscreen', ({ payload }) => this.fullscreen.set(payload));
    void listen<PlayerState>('player://state', ({ payload }) => {
      if (payload.generation === this.generation) {
        // The iOS player says so in its state; mpv sends `player://ended`.
        // Live streams have no duration: their end is an error, not a finish.
        const finished = payload.phase === 'ended' && !!payload.duration;
        if (finished && this.state()?.phase !== 'ended') {
          this.ended.update((n) => n + 1);
        }
        this.state.set(payload);
      }
    });
    void listen<{ generation: number }>('player://ended', ({ payload }) => {
      if (payload.generation === this.generation) {
        this.ended.update((n) => n + 1);
      }
    });
    void listen<{ generation: number; text: string }>('player://subtitle', ({ payload }) => {
      if (payload.generation === this.generation) {
        this.subtitle.set(payload.text);
      }
    });
    void listen<PlaybackError>('player://error', ({ payload }) => {
      // A stream the user already left may still fail; that is not news.
      if (payload.generation !== this.generation) {
        return;
      }
      this.error.set({ message: payload.message, status: payload.status });
      // Hide the video window so the message underneath is visible.
      void this.stop();
    });
  }
}
