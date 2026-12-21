/**
 * The container to ask the panel for live channels and catch-up in. Desktop
 * webviews and libmpv take MPEG-TS (through mpegts.js in the webview). The
 * iPhone webview has no Media Source Extensions for mpegts.js, but plays HLS
 * by itself, so there they come as `.m3u8`, which the relay rewrites
 * (src-tauri hls.rs). `allowed` is the account's `allowed_output_formats`;
 * throws when the iPhone needs HLS and the account does not offer it.
 */
export function liveFormat(allowed: readonly string[] = []): 'ts' | 'm3u8' {
  if (typeof MediaSource !== 'undefined') {
    return 'ts';
  }
  // An empty list is a panel that does not say; try HLS anyway.
  if (allowed.length && !allowed.includes('m3u8')) {
    throw new Error('live TV on iPhone needs HLS (m3u8) output, which this account does not offer');
  }
  return 'm3u8';
}

/** Whether `src` is an HLS playlist, which the `<video>` element plays itself. */
export function isHls(src: string): boolean {
  return new URL(src, 'http://localhost').pathname.endsWith('.m3u8');
}
