import { isHls, liveFormat } from './live-format';

describe('isHls', () => {
  it('looks at the path, not the token', () => {
    expect(isHls('http://127.0.0.1:5000/live/7.m3u8?t=abc')).toBe(true);
    expect(isHls('http://127.0.0.1:5000/live/7.ts?t=m3u8')).toBe(false);
  });
});

describe('liveFormat', () => {
  const original = globalThis.MediaSource;
  afterEach(() => {
    globalThis.MediaSource = original;
  });

  it('keeps MPEG-TS where Media Source Extensions exist', () => {
    globalThis.MediaSource = class {} as unknown as typeof MediaSource;
    expect(liveFormat(['ts'])).toBe('ts');
  });

  it('asks for HLS without them, unless the account does not offer it', () => {
    // @ts-expect-error: the iPhone webview has no MediaSource
    delete globalThis.MediaSource;
    expect(liveFormat(['ts', 'm3u8'])).toBe('m3u8');
    expect(liveFormat([])).toBe('m3u8');
    expect(() => liveFormat(['ts'])).toThrowError(/needs HLS/);
  });
});
