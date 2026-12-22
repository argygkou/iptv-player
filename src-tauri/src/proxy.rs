//! Local HTTP relay for media streams.
//!
//! Xtream streams are plain `http://` URLs without CORS headers, which the
//! webview refuses to read from JavaScript (mpegts.js) and, on an https app
//! origin, refuses to load at all. The relay listens on 127.0.0.1, which
//! browsers treat as a secure origin, builds the upstream URL from the signed-in
//! session, forwards `Range` for seeking, and adds CORS headers.

use std::collections::HashMap;
use std::net::Ipv4Addr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use futures_util::StreamExt;
use serde::Deserialize;

use crate::commands::MAX_CATCHUP_MINUTES;
use crate::hls;
use crate::state::AppState;
use crate::xtream::{StreamKind, is_timeshift_start};

/// The running relay. iOS closes the listening socket of an app it suspends
/// without the server noticing, so every stream would be refused from then on;
/// [`Relay::ensure_listening`] opens it again.
pub struct Relay {
    #[cfg_attr(not(target_os = "ios"), allow(dead_code))]
    state: Arc<AppState>,
    #[cfg_attr(not(target_os = "ios"), allow(dead_code))]
    server: tokio::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
}

impl Relay {
    pub fn start(listener: std::net::TcpListener, state: Arc<AppState>) -> Self {
        let server = tauri::async_runtime::spawn(serve(listener, state.clone()));
        Self {
            state,
            server: tokio::sync::Mutex::new(Some(server)),
        }
    }

    /// Restarts the server when it no longer accepts connections. The port
    /// stays the same, as the player still holds URLs with it.
    #[cfg_attr(not(target_os = "ios"), allow(dead_code))]
    pub async fn ensure_listening(&self) {
        let mut server = self.server.lock().await;
        let address = (Ipv4Addr::LOCALHOST, self.state.proxy_port);
        let connect = tokio::net::TcpStream::connect(address);
        if let Ok(Ok(_)) = tokio::time::timeout(Duration::from_secs(1), connect).await {
            return;
        }
        if let Some(server) = server.take() {
            server.abort();
            // The old socket holds the port until the task is gone.
            let _ = server.await;
        }
        let listener = std::net::TcpListener::bind(address)
            .and_then(|listener| listener.set_nonblocking(true).map(|()| listener));
        match listener {
            Ok(listener) => {
                log::info!("the stream proxy was closed; listening again");
                *server = Some(tauri::async_runtime::spawn(serve(
                    listener,
                    self.state.clone(),
                )));
            }
            // Tried again when the next stream opens.
            Err(err) => log::error!("stream proxy cannot listen again: {err}"),
        }
    }
}

async fn serve(listener: std::net::TcpListener, state: Arc<AppState>) {
    let listener = match tokio::net::TcpListener::from_std(listener) {
        Ok(listener) => listener,
        Err(err) => {
            log::error!("stream proxy failed to start: {err}");
            return;
        }
    };
    let app = Router::new()
        .route("/{kind}/{file}", get(relay).options(preflight))
        .route("/hls/{id}", get(relay_hls).options(preflight))
        .route(
            "/timeshift/{duration}/{start}/{file}",
            get(relay_timeshift).options(preflight),
        )
        .with_state(state);
    if let Err(err) = axum::serve(listener, app).await {
        log::error!("stream proxy stopped: {err}");
    }
}

/// The status the panel last answered each relay path with, while it is a
/// failure. mpv only reports that a stream failed to load, so this tells a
/// playback error caused by a refused or missing stream (401, 404) from a
/// network problem that is worth retrying.
#[derive(Default)]
pub struct UpstreamFailures(Mutex<HashMap<String, u16>>);

impl UpstreamFailures {
    /// Paths are only kept until they succeed, so this is only reached by
    /// zapping through many failing channels; forgetting them all is fine.
    const LIMIT: usize = 64;

    fn record(&self, path: &str, status: StatusCode) {
        let mut failures = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if status.is_success() {
            failures.remove(path);
            return;
        }
        if failures.len() >= Self::LIMIT {
            failures.clear();
        }
        failures.insert(path.to_owned(), status.as_u16());
    }

    /// The failing status of the relay `path`, if its last request failed.
    #[cfg_attr(not(native), allow(dead_code))]
    pub fn status(&self, path: &str) -> Option<u16> {
        let failures = self.0.lock().unwrap_or_else(|e| e.into_inner());
        failures.get(path).copied()
    }
}

#[derive(Deserialize)]
struct TokenQuery {
    t: String,
}

/// Splits `1234.ts` into `("1234", "ts")`, rejecting anything that is not a
/// numeric id with a short alphanumeric extension.
pub fn parse_file(file: &str) -> Option<(&str, &str)> {
    let (id, ext) = file.split_once('.')?;
    let id_ok = !id.is_empty() && id.chars().all(|c| c.is_ascii_digit());
    let ext_ok = (1..=5).contains(&ext.len()) && ext.chars().all(|c| c.is_ascii_alphanumeric());
    (id_ok && ext_ok).then_some((id, ext))
}

async fn relay(
    State(state): State<Arc<AppState>>,
    Path((kind, file)): Path<(String, String)>,
    Query(query): Query<TokenQuery>,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if query.t != state.proxy_token {
        return StatusCode::FORBIDDEN.into_response();
    }
    let (Some(kind), Some((id, ext))) = (StreamKind::from_path(&kind), parse_file(&file)) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(creds) = state.credentials().await else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let upstream = creds.stream_url(kind, id, ext);
    forward(&state, upstream, uri.path(), &headers).await
}

/// Catch-up: a recorded stretch of a live channel.
async fn relay_timeshift(
    State(state): State<Arc<AppState>>,
    Path((duration, start, file)): Path<(String, String, String)>,
    Query(query): Query<TokenQuery>,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if query.t != state.proxy_token {
        return StatusCode::FORBIDDEN.into_response();
    }
    let duration = duration
        .parse::<u32>()
        .ok()
        .filter(|d| (1..=MAX_CATCHUP_MINUTES).contains(d));
    let (Some(duration), true, Some((id, ext))) =
        (duration, is_timeshift_start(&start), parse_file(&file))
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(creds) = state.credentials().await else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    forward(
        &state,
        creds.timeshift_url(duration, &start, id, ext),
        uri.path(),
        &headers,
    )
    .await
}

/// A variant playlist, segment or key named by a relayed HLS playlist.
async fn relay_hls(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(query): Query<TokenQuery>,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if query.t != state.proxy_token {
        return StatusCode::FORBIDDEN.into_response();
    }
    match state.hls_links.resolve(&id) {
        Some(url) => forward(&state, url, uri.path(), &headers).await,
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Playlists are small text files; anything larger is not one.
const MAX_PLAYLIST_BYTES: usize = 4 * 1024 * 1024;

/// Reads a playlist and points its URLs at the relay (see `hls`).
async fn relay_playlist(state: &AppState, upstream: reqwest::Response) -> Response {
    let status = upstream.status();
    let base = upstream.url().clone();
    // Read up to the limit, so a stream sent in place of a playlist is cut off
    // instead of filling memory.
    let mut body = Vec::new();
    let mut chunks = upstream.bytes_stream();
    while let Some(chunk) = chunks.next().await {
        match chunk {
            Ok(chunk) if body.len() + chunk.len() <= MAX_PLAYLIST_BYTES => {
                body.extend_from_slice(&chunk);
            }
            Ok(_) => {
                log::warn!("playlist from {} is too large", base.path());
                return StatusCode::BAD_GATEWAY.into_response();
            }
            Err(err) => {
                log::warn!("playlist download failed: {err}");
                return StatusCode::BAD_GATEWAY.into_response();
            }
        }
    }
    let playlist = hls::rewrite(
        &String::from_utf8_lossy(&body),
        &base,
        &state.hls_links,
        &state.proxy_token,
    );
    let mut response = (
        status,
        [(header::CONTENT_TYPE, "application/vnd.apple.mpegurl")],
        playlist,
    )
        .into_response();
    apply_cors(response.headers_mut());
    response
}

/// Fetches `url` for the relay `path`, noting whether the panel served it.
async fn forward(state: &AppState, url: url::Url, path: &str, headers: &HeaderMap) -> Response {
    let mut request = state.http.get(url);
    if let Some(range) = headers.get(header::RANGE) {
        request = request.header(header::RANGE, range);
    }
    let upstream = match request.send().await {
        Ok(response) => response,
        Err(err) => {
            log::warn!("upstream request failed: {err}");
            state
                .upstream_failures
                .record(path, StatusCode::BAD_GATEWAY);
            return StatusCode::BAD_GATEWAY.into_response();
        }
    };
    state.upstream_failures.record(path, upstream.status());

    let content_type = upstream
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok());
    if upstream.status().is_success()
        && hls::is_playlist(&[path, upstream.url().path()], content_type)
    {
        return relay_playlist(state, upstream).await;
    }

    let mut response = Response::builder().status(upstream.status());
    if let Some(out) = response.headers_mut() {
        for name in [
            header::CONTENT_TYPE,
            header::CONTENT_LENGTH,
            header::CONTENT_RANGE,
            header::ACCEPT_RANGES,
        ] {
            if let Some(value) = upstream.headers().get(&name) {
                out.insert(name, value.clone());
            }
        }
        apply_cors(out);
    }
    response
        .body(Body::from_stream(upstream.bytes_stream()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn preflight() -> Response {
    let mut response = StatusCode::NO_CONTENT.into_response();
    apply_cors(response.headers_mut());
    response
}

fn apply_cors(headers: &mut HeaderMap) {
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Range"),
    );
    headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static("Content-Length, Content-Range, Accept-Ranges"),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::xtream::Credentials;

    #[test]
    fn parses_valid_file() {
        assert_eq!(parse_file("123.ts"), Some(("123", "ts")));
        assert_eq!(parse_file("9.mkv"), Some(("9", "mkv")));
    }

    #[test]
    fn rejects_traversal_and_junk() {
        assert_eq!(parse_file("../x.ts"), None);
        assert_eq!(parse_file("12.t/s"), None);
        assert_eq!(parse_file("abc.ts"), None);
        assert_eq!(parse_file("12"), None);
    }

    /// As after iOS suspended the app: the port refuses connections.
    #[tokio::test]
    async fn listens_again_on_the_same_port() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let data_dir =
            std::env::temp_dir().join(format!("iptv-relay-{}", crate::state::random_hex(6)));
        let port = listener.local_addr().unwrap().port();
        let relay = Relay::start(listener, Arc::new(AppState::new(port, data_dir)));
        let status = || async move {
            reqwest::get(format!("http://127.0.0.1:{port}/live/1.ts?t=wrong"))
                .await
                .map(|response| response.status())
        };
        assert_eq!(status().await.unwrap(), StatusCode::FORBIDDEN);

        // A relay that works is left alone.
        relay.ensure_listening().await;
        assert_eq!(status().await.unwrap(), StatusCode::FORBIDDEN);

        relay.server.lock().await.as_ref().unwrap().abort();
        while status().await.is_ok() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        relay.ensure_listening().await;
        assert_eq!(status().await.unwrap(), StatusCode::FORBIDDEN);
    }

    /// Relays through a fake panel, checking the token, URL layout and Range passthrough.
    #[tokio::test]
    async fn relays_streams_from_the_signed_in_panel() {
        let upstream = Router::new()
            .route(
                "/movie/{user}/{pass}/{file}",
                get(
                    |Path((user, pass, file)): Path<(String, String, String)>,
                     headers: HeaderMap| async move {
                        let range = headers
                            .get(header::RANGE)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("none")
                            .to_owned();
                        (
                            StatusCode::PARTIAL_CONTENT,
                            [(header::CONTENT_RANGE, "bytes 0-9/100")],
                            format!("{user}:{pass}:{file}:{range}"),
                        )
                    },
                ),
            )
            .route(
                "/timeshift/{user}/{pass}/{duration}/{start}/{file}",
                get(
                    |Path((user, pass, duration, start, file)): Path<(
                        String,
                        String,
                        String,
                        String,
                        String,
                    )>| async move {
                        format!("{user}:{pass}:{duration}:{start}:{file}")
                    },
                ),
            )
            // HLS: the panel redirects to an edge server whose playlist names
            // its segments relative to itself.
            .route(
                "/live/user/secret/9.m3u8",
                get(|| async { axum::response::Redirect::temporary("/edge/9/index.m3u8") }),
            )
            .route(
                "/edge/9/index.m3u8",
                get(|| async {
                    (
                        [(header::CONTENT_TYPE, "application/x-mpegURL")],
                        "#EXTM3U\n#EXTINF:4.0,\nseg-1.ts\n",
                    )
                }),
            )
            .route("/edge/9/seg-1.ts", get(|| async { "SEGMENT" }));
        let upstream_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream_addr = upstream_listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(upstream_listener, upstream).await.unwrap() });

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let data_dir =
            std::env::temp_dir().join(format!("iptv-proxy-{}", crate::state::random_hex(6)));
        let state = Arc::new(AppState::new(
            listener.local_addr().unwrap().port(),
            data_dir,
        ));
        *state.session.write().await =
            Some(Credentials::new(&upstream_addr.to_string(), "user", "secret").unwrap());
        tokio::spawn(serve(listener, state.clone()));

        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{}/movie/42.mp4", state.proxy_port);

        let denied = client.get(format!("{base}?t=wrong")).send().await.unwrap();
        assert_eq!(denied.status(), StatusCode::FORBIDDEN);

        let response = client
            .get(format!("{base}?t={}", state.proxy_token))
            .header(header::RANGE, "bytes=0-9")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 0-9/100");
        assert_eq!(response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], "*");
        assert_eq!(
            response.text().await.unwrap(),
            "user:secret:42.mp4:bytes=0-9"
        );

        let catchup = format!(
            "http://127.0.0.1:{}/timeshift/60/2026-10-30:20-00/7.ts?t={}",
            state.proxy_port, state.proxy_token
        );
        let response = client.get(catchup).send().await.unwrap();
        assert_eq!(
            response.text().await.unwrap(),
            "user:secret:60:2026-10-30:20-00:7.ts"
        );

        let bad_start = format!(
            "http://127.0.0.1:{}/timeshift/60/yesterday/7.ts?t={}",
            state.proxy_port, state.proxy_token
        );
        let response = client.get(bad_start).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);

        let playlist = client
            .get(format!(
                "http://127.0.0.1:{}/live/9.m3u8?t={}",
                state.proxy_port, state.proxy_token
            ))
            .send()
            .await
            .unwrap();
        assert_eq!(
            playlist.headers()[header::CONTENT_TYPE],
            "application/vnd.apple.mpegurl"
        );
        let playlist = playlist.text().await.unwrap();
        assert!(
            !playlist.contains("secret") && !playlist.contains("edge"),
            "{playlist}"
        );
        let segment = playlist.lines().find(|l| l.starts_with("/hls/")).unwrap();
        let response = client
            .get(format!("http://127.0.0.1:{}{segment}", state.proxy_port))
            .send()
            .await
            .unwrap();
        assert_eq!(response.text().await.unwrap(), "SEGMENT");
        let unknown = client
            .get(format!(
                "http://127.0.0.1:{}/hls/0000000000000000?t={}",
                state.proxy_port, state.proxy_token
            ))
            .send()
            .await
            .unwrap();
        assert_eq!(unknown.status(), StatusCode::NOT_FOUND);

        // The fake panel has no live streams, so it answers 404, which playback
        // errors can then report; a success clears what was noted.
        let failures = &state.upstream_failures;
        let missing = format!(
            "http://127.0.0.1:{}/live/5.ts?t={}",
            state.proxy_port, state.proxy_token
        );
        let response = client.get(missing).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_eq!(failures.status("/live/5.ts"), Some(404));
        assert_eq!(failures.status("/movie/42.mp4"), None);
        failures.record("/movie/42.mp4", StatusCode::SERVICE_UNAVAILABLE);
        client
            .get(format!("{base}?t={}", state.proxy_token))
            .send()
            .await
            .unwrap();
        assert_eq!(failures.status("/movie/42.mp4"), None);
    }
}
