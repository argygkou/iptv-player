//! HLS through the local relay.
//!
//! iOS webviews cannot play live MPEG-TS from JavaScript, so live channels are
//! requested as `.m3u8` and played by the `<video>` element. A playlist names
//! its variant playlists, segments and keys by URLs on the panel (often after a
//! redirect to another host), and those may carry the account's credentials.
//! The relay rewrites every such URL into an opaque `/hls/{id}` link of its
//! own, so the webview never sees a panel URL and every request still goes
//! through the relay.

use std::collections::HashMap;
use std::collections::hash_map::RandomState;
use std::hash::BuildHasher;
use std::sync::Mutex;

use url::Url;

/// Upstream URLs behind the `/hls/{id}` links handed out in playlists.
pub struct HlsLinks {
    hasher: RandomState,
    inner: Mutex<Links>,
}

#[derive(Default)]
struct Links {
    /// Each link with when it was last handed out or followed.
    urls: HashMap<String, (Url, u64)>,
    clock: u64,
}

impl Default for HlsLinks {
    fn default() -> Self {
        Self {
            hasher: RandomState::new(),
            inner: Mutex::default(),
        }
    }
}

impl HlsLinks {
    /// A live playlist names a few new segments every few seconds. When there
    /// are this many links, the least recently used goes, so the playlists the
    /// player keeps reloading are never dropped, however long it plays.
    const LIMIT: usize = 4096;

    /// The id for `url`. The same URL keeps its id; ids are not guessable.
    fn link(&self, url: Url) -> String {
        let id = format!("{:016x}", self.hasher.hash_one(url.as_str()));
        let mut links = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        links.clock += 1;
        let now = links.clock;
        if let Some(entry) = links.urls.get_mut(&id) {
            entry.1 = now;
            return id;
        }
        if links.urls.len() >= Self::LIMIT
            && let Some(oldest) = links
                .urls
                .iter()
                .min_by_key(|(_, (_, used))| *used)
                .map(|(id, _)| id.clone())
        {
            links.urls.remove(&oldest);
        }
        links.urls.insert(id.clone(), (url, now));
        id
    }

    pub fn resolve(&self, id: &str) -> Option<Url> {
        let mut links = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        links.clock += 1;
        let now = links.clock;
        links.urls.get_mut(id).map(|entry| {
            entry.1 = now;
            entry.0.clone()
        })
    }
}

/// Whether an upstream response is an HLS playlist, from its Content-Type or,
/// as panels often send playlists as `text/plain`, from the relay path or the
/// URL it was finally served from. A panel without HLS output may answer a
/// `.m3u8` request with its endless MPEG-TS stream, which is not one.
pub fn is_playlist(paths: &[&str], content_type: Option<&str>) -> bool {
    let content_type = content_type.unwrap_or_default().to_ascii_lowercase();
    if content_type.contains("mpegurl") {
        return true;
    }
    if content_type.starts_with("video/") || content_type.starts_with("audio/") {
        return false;
    }
    paths
        .iter()
        .any(|path| path.ends_with(".m3u8") || path.ends_with(".m3u"))
}

/// Rewrites the URLs in `playlist`, relative to `base` (the URL it was served
/// from, after redirects), to relay links ending in `?t={token}`.
pub fn rewrite(playlist: &str, base: &Url, links: &HlsLinks, token: &str) -> String {
    let relay = |uri: &str| -> Option<String> {
        let url = base.join(uri.trim()).ok()?;
        matches!(url.scheme(), "http" | "https")
            .then(|| format!("/hls/{}?t={token}", links.link(url)))
    };
    let mut out = String::with_capacity(playlist.len());
    for line in playlist.trim_start_matches('\u{feff}').lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            out.push_str(line);
        } else if trimmed.starts_with('#') {
            out.push_str(&rewrite_uri_attribute(line, &relay));
        } else {
            out.push_str(&relay(trimmed).unwrap_or_else(|| line.to_owned()));
        }
        out.push('\n');
    }
    out
}

/// Tags such as `#EXT-X-KEY`, `#EXT-X-MAP` and `#EXT-X-MEDIA` name a URL in a
/// `URI="…"` attribute.
fn rewrite_uri_attribute(line: &str, relay: &impl Fn(&str) -> Option<String>) -> String {
    const ATTRIBUTE: &str = "URI=\"";
    let Some(start) = line.find(ATTRIBUTE).map(|i| i + ATTRIBUTE.len()) else {
        return line.to_owned();
    };
    let Some(len) = line[start..].find('"') else {
        return line.to_owned();
    };
    match relay(&line[start..start + len]) {
        Some(link) => format!("{}{link}{}", &line[..start], &line[start + len..]),
        None => line.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLAYLIST: &str = "#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:10
#EXT-X-MEDIA-SEQUENCE:812
#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\",IV=0x1
#EXTINF:10.0,
/hls/abc/812.ts
#EXTINF:10.0,
http://cdn.example:8080/live/user/secret/813.ts
";

    #[test]
    fn rewrites_every_url_to_an_opaque_relay_link() {
        let links = HlsLinks::default();
        let base = Url::parse("http://lb.example/live/user/secret/7.m3u8").unwrap();
        let out = rewrite(PLAYLIST, &base, &links, "tok");

        assert!(!out.contains("secret"), "{out}");
        assert!(out.starts_with("#EXTM3U\n#EXT-X-VERSION:3\n"));
        let relay_lines: Vec<&str> = out.lines().filter(|l| l.starts_with("/hls/")).collect();
        assert_eq!(relay_lines.len(), 2);

        let id = |link: &str| {
            link.trim_start_matches("/hls/")
                .split('?')
                .next()
                .unwrap()
                .to_owned()
        };
        assert_eq!(
            links.resolve(&id(relay_lines[0])).unwrap().as_str(),
            "http://lb.example/hls/abc/812.ts"
        );
        assert_eq!(
            links.resolve(&id(relay_lines[1])).unwrap().as_str(),
            "http://cdn.example:8080/live/user/secret/813.ts"
        );
        let key_line = out.lines().find(|l| l.starts_with("#EXT-X-KEY")).unwrap();
        let key = key_line.split('"').nth(1).unwrap();
        assert!(key.ends_with("?t=tok"));
        assert_eq!(
            links.resolve(&id(key)).unwrap().as_str(),
            "http://lb.example/live/user/secret/key.bin"
        );
        assert!(key_line.ends_with("\",IV=0x1"));
    }

    #[test]
    fn the_same_url_keeps_its_link() {
        let links = HlsLinks::default();
        let base = Url::parse("http://lb.example/a/b.m3u8").unwrap();
        assert_eq!(
            rewrite("seg.ts", &base, &links, "t"),
            rewrite("seg.ts", &base, &links, "t")
        );
        assert!(links.resolve("0000000000000000").is_none());
    }

    #[test]
    fn detects_playlists() {
        assert!(is_playlist(&["/live/7.m3u8"], None));
        assert!(is_playlist(
            &["/hls/abc"],
            Some("application/vnd.apple.mpegURL")
        ));
        assert!(is_playlist(&["/hls/abc"], Some("audio/x-mpegurl")));
        assert!(is_playlist(
            &["/hls/abc", "/edge/index.m3u8"],
            Some("text/plain")
        ));
        assert!(!is_playlist(
            &["/hls/abc", "/edge/1.ts"],
            Some("video/mp2t")
        ));
        // A panel without HLS output sending its TS stream for a `.m3u8` request.
        assert!(!is_playlist(&["/live/7.m3u8"], Some("video/mp2t")));
    }

    #[test]
    fn keeps_the_playlists_in_use_however_many_segments_follow() {
        let links = HlsLinks::default();
        let variant = links.link(Url::parse("http://edge.example/index.m3u8").unwrap());
        for n in 0..HlsLinks::LIMIT * 2 {
            links.link(Url::parse(&format!("http://edge.example/{n}.ts")).unwrap());
            if n % 3 == 0 {
                // The player reloads the variant playlist every few segments.
                assert!(links.resolve(&variant).is_some());
            }
        }
        assert!(links.resolve(&variant).is_some());
        assert!(links.inner.lock().unwrap().urls.len() <= HlsLinks::LIMIT);
    }

    #[test]
    fn ignores_a_byte_order_mark() {
        let links = HlsLinks::default();
        let base = Url::parse("http://lb.example/a/b.m3u8").unwrap();
        let out = rewrite("\u{feff}#EXTM3U\nseg.ts\n", &base, &links, "t");
        assert!(out.starts_with("#EXTM3U\n/hls/"), "{out}");
    }
}
