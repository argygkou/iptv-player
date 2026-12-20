/**
 * The container to ask the panel for live channels in. Desktop webviews and
 * libmpv take MPEG-TS (through mpegts.js in the webview). The iPhone webview
 * has no Media Source Extensions for mpegts.js, but plays HLS by itself, so
 * there channels come as `.m3u8`, which the relay rewrites (src-tauri hls.rs).
 */
export function liveFormat(): 'ts' | 'm3u8' {
  return typeof MediaSource === 'undefined' ? 'm3u8' : 'ts';
}

/** Whether `src` is an HLS playlist, which the `<video>` element plays itself. */
export function isHls(src: string): boolean {
  return new URL(src, 'http://localhost').pathname.endsWith('.m3u8');
}
