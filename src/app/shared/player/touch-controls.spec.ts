import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { NativePlayback, PlayerState } from './native-playback';
import { HIDE_AFTER, TouchControls } from './touch-controls';

const movie: PlayerState = {
  generation: 1,
  phase: 'playing',
  position: 65,
  duration: 5400,
  canSeek: true,
  audio: [
    { id: 1, label: 'English · AAC' },
    { id: 2, label: 'Greek · AC3' },
  ],
  audioId: 1,
  subtitles: [{ id: 3, label: 'English · SUBRIP' }],
  subtitleId: null,
  canPip: true,
  pip: false,
};

describe('TouchControls', () => {
  let control: ReturnType<typeof vi.fn>;
  let playback: {
    state: ReturnType<typeof signal<PlayerState | null>>;
    subtitle: ReturnType<typeof signal<string>>;
    fullscreen: ReturnType<typeof signal<boolean>>;
    control: typeof control;
  };

  /** With fake timers, which `whenStable()` waits on, changes are flushed by hand. */
  async function setup(state: PlayerState | null = movie, live = false, fake = false) {
    if (fake) {
      vi.useFakeTimers();
    }
    control = vi.fn().mockResolvedValue(undefined);
    playback = {
      state: signal(state),
      subtitle: signal(''),
      fullscreen: signal(false),
      control,
    };
    TestBed.configureTestingModule({
      providers: [{ provide: NativePlayback, useValue: playback }],
    });
    const fixture = TestBed.createComponent(TouchControls);
    fixture.componentRef.setInput('live', live);
    if (fake) {
      TestBed.tick();
    } else {
      await fixture.whenStable();
    }
    const el: HTMLElement = fixture.nativeElement;
    const button = (name: string) =>
      el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
    return { fixture, el, button };
  }

  afterEach(() => vi.useRealTimers());

  it('pauses and seeks a movie', async () => {
    const { fixture, el, button } = await setup();
    button('Pause')!.click();
    expect(control).toHaveBeenCalledWith({ action: 'pause' });

    button('Forward 10 seconds')!.click();
    expect(control).toHaveBeenCalledWith({ action: 'seek', position: 75 });

    const bar = el.querySelector<HTMLInputElement>('input[type="range"]')!;
    bar.value = '600';
    bar.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(el.querySelector('.time')!.textContent).toBe('10:00');
    bar.dispatchEvent(new Event('change'));
    expect(control).toHaveBeenCalledWith({ action: 'seek', position: 600 });
  });

  it('opens Picture in Picture and says where the picture went', async () => {
    const { fixture, el, button } = await setup();
    button('Picture in Picture')!.click();
    expect(control).toHaveBeenCalledWith({ action: 'pip' });

    playback.state.set({ ...movie, pip: true });
    await fixture.whenStable();
    expect(button('Picture in Picture')!.getAttribute('aria-pressed')).toBe('true');
    expect(el.textContent).toContain('Playing in Picture in Picture');

    playback.state.set({ ...movie, canPip: false });
    await fixture.whenStable();
    expect(button('Picture in Picture')).toBeNull();
  });

  it('adds up quick taps on the skip buttons', async () => {
    const { button } = await setup();
    button('Forward 10 seconds')!.click();
    button('Forward 10 seconds')!.click();
    expect(control).toHaveBeenLastCalledWith({ action: 'seek', position: 85 });
  });

  it('shows a live stream without a seek bar', async () => {
    const { el, button } = await setup({ ...movie, duration: null, canSeek: false }, true);
    expect(el.querySelector('.live')).not.toBeNull();
    expect(el.querySelector('input[type="range"]')).toBeNull();
    expect(button('Forward 10 seconds')).toBeNull();
  });

  it('switches audio and subtitle tracks', async () => {
    const { fixture, el, button } = await setup();
    button('Audio and subtitles')!.click();
    await fixture.whenStable();
    const option = (label: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('.menu button')].find(
        (b) => b.textContent!.trim() === label,
      )!;
    expect(option('English · AAC').getAttribute('aria-pressed')).toBe('true');
    expect(option('Off').getAttribute('aria-pressed')).toBe('true');

    option('Greek · AC3').click();
    expect(control).toHaveBeenCalledWith({ action: 'audio', id: 2 });
    await fixture.whenStable();
    expect(el.querySelector('.menu')).toBeNull();
    expect(document.activeElement).toBe(button('Audio and subtitles'));
  });

  it('closes the track menu on Escape', async () => {
    const { fixture, el, button } = await setup();
    button('Audio and subtitles')!.click();
    await fixture.whenStable();
    el.querySelector('.menu button')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await fixture.whenStable();
    expect(el.querySelector('.menu')).toBeNull();
    expect(document.activeElement).toBe(button('Audio and subtitles'));
  });

  it('hides while playing and comes back on a tap', async () => {
    const { el } = await setup(movie, false, true);
    expect(el.classList).toContain('shown');

    vi.advanceTimersByTime(HIDE_AFTER);
    TestBed.tick();
    expect(el.classList).not.toContain('shown');

    el.click();
    TestBed.tick();
    expect(el.classList).toContain('shown');
  });

  it('stays up while paused, and shows a spinner while loading', async () => {
    const { el } = await setup({ ...movie, phase: 'paused' }, false, true);
    vi.advanceTimersByTime(HIDE_AFTER * 2);
    TestBed.tick();
    expect(el.classList).toContain('shown');

    playback.state.set({ ...movie, phase: 'buffering' });
    TestBed.tick();
    expect(el.querySelector('.spinner')).not.toBeNull();
    // The button stays, so focus on it is not lost.
    expect(el.querySelector('button.play')).not.toBeNull();
  });

  it('toggles fullscreen and shows the subtitle line', async () => {
    const { fixture, el, button } = await setup();
    button('Full screen')!.click();
    expect(playback.fullscreen()).toBe(true);

    playback.subtitle.set('Hello there.');
    await fixture.whenStable();
    expect(el.querySelector('.subtitle')!.textContent).toBe('Hello there.');
  });
});
