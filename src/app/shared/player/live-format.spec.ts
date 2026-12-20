import { isHls } from './live-format';

describe('isHls', () => {
  it('looks at the path, not the token', () => {
    expect(isHls('http://127.0.0.1:5000/live/7.m3u8?t=abc')).toBe(true);
    expect(isHls('http://127.0.0.1:5000/live/7.ts?t=m3u8')).toBe(false);
  });
});
