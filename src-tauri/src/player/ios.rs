//! Native playback on iOS, through the Swift host in `ios/Player` that plays
//! media with AetherEngine.
//!
//! The Rust library is built before the app's Swift code and cannot link
//! against it, so the app hands over its two entry points at launch:
//! `ios/Player/register.c` calls [`infinite_iptv_register_player`] before
//! `main`. A build without that code never registers, and the webview player
//! takes over. Messages go to Swift as JSON (`{"type": "open", ...}`); events
//! come back as JSON (`{"event": "state", "payload": {...}}`) and are emitted
//! to the webview as `player://<event>`.

use std::ffi::{CStr, CString, c_char, c_void};
use std::sync::atomic::{AtomicPtr, Ordering};
use std::sync::{Mutex, OnceLock};

use base64::Engine;
use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use super::{Entry, PlaybackError, Progress, lock, unavailable};
use crate::error::{AppError, AppResult};
use crate::proxy::Relay;
use crate::state::AppState;

/// The Swift host's entry points; matches `struct iptv_player_host` in register.c.
#[repr(C)]
pub struct Host {
    /// Called on the main thread with the `WKWebView`; true when the player is ready.
    attach: unsafe extern "C" fn(*mut c_void, extern "C" fn(*const c_char)) -> bool,
    /// Takes one JSON message; callable from any thread.
    send: unsafe extern "C" fn(*const c_char),
}

static HOST: AtomicPtr<Host> = AtomicPtr::new(std::ptr::null_mut());
/// For the event callback, which has no other context.
static APP: OnceLock<AppHandle> = OnceLock::new();
static ATTACHED: tokio::sync::OnceCell<()> = tokio::sync::OnceCell::const_new();
static SESSION: Mutex<Session> = Mutex::new(Session {
    current: None,
    progress: None,
});
/// The URL of the picture on the lock screen, to fetch each only once.
static ARTWORK: Mutex<Option<String>> = Mutex::new(None);
/// The largest picture to fetch for the lock screen, in bytes.
const MAX_ARTWORK: usize = 5 * 1024 * 1024;

/// The stream that is open, to match events to it.
struct Session {
    current: Option<Entry>,
    progress: Option<Progress>,
}

/// Called once by the app, before `main`, with a host that lives as long as it.
///
/// # Safety
///
/// `host` must be null or point to a `Host` that is never freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn infinite_iptv_register_player(host: *const Host) {
    HOST.store(host.cast_mut(), Ordering::Release);
}

fn host() -> Option<&'static Host> {
    // SAFETY: only ever set to null or to a host that is never freed.
    unsafe { HOST.load(Ordering::Acquire).as_ref() }
}

pub fn available() -> bool {
    host().is_some()
}

/// Puts the player behind the webview, the first time a stream opens.
async fn attach(window: &WebviewWindow, app: &AppHandle) -> AppResult<&'static Host> {
    let host = host().ok_or_else(unavailable)?;
    let _ = APP.set(app.clone());
    ATTACHED
        .get_or_try_init(|| async {
            let (sender, receiver) = tokio::sync::oneshot::channel();
            window
                .with_webview(move |webview| {
                    // SAFETY: the host's contract; `inner` is the live `WKWebView`.
                    let ready = unsafe { (host.attach)(webview.inner(), on_event) };
                    let _ = sender.send(ready);
                })
                .map_err(|err| AppError::Playback(err.to_string()))?;
            match receiver.await {
                Ok(true) => Ok(()),
                _ => Err(unavailable()),
            }
        })
        .await?;
    Ok(host)
}

fn send(host: &Host, message: &Value) {
    // JSON never holds a NUL byte: serde escapes it.
    if let Ok(json) = CString::new(message.to_string()) {
        // SAFETY: a valid C string that outlives the call; Swift copies it.
        unsafe { (host.send)(json.as_ptr()) }
    }
}

#[derive(Deserialize)]
struct Event {
    event: String,
    payload: Value,
}

#[derive(Deserialize)]
struct State {
    generation: u64,
    phase: String,
    position: f64,
    duration: Option<f64>,
}

#[derive(Deserialize)]
struct Failure {
    generation: u64,
    message: String,
}

/// Play was pressed on the lock screen.
#[derive(Deserialize)]
struct Resume {
    generation: u64,
}

/// Swift's events, on the main thread. Never panics: it is called from Swift.
extern "C" fn on_event(json: *const c_char) {
    let Some(app) = APP.get() else { return };
    if json.is_null() {
        return;
    }
    // SAFETY: Swift passes a NUL-terminated string valid for this call.
    let json = unsafe { CStr::from_ptr(json) }.to_string_lossy();
    let Ok(Event { event, payload }) = serde_json::from_str::<Event>(&json) else {
        log::warn!("bad player event: {json}");
        return;
    };
    match event.as_str() {
        "state" => {
            if let Ok(state) = serde_json::from_value::<State>(payload.clone()) {
                let mut session = lock(&SESSION);
                if session.current.as_ref().map(|c| c.generation) == Some(state.generation) {
                    session.progress = (state.phase != "idle").then_some(Progress {
                        position: state.position,
                        duration: state.duration,
                    });
                }
            }
            let _ = app.emit("player://state", payload);
        }
        "error" => {
            let Ok(Failure {
                generation,
                message,
            }) = serde_json::from_value(payload)
            else {
                return;
            };
            let path = lock(&SESSION)
                .current
                .as_ref()
                .filter(|current| current.generation == generation)
                .map(|current| current.path.clone());
            let failures = &app.state::<std::sync::Arc<AppState>>().upstream_failures;
            let status = path.and_then(|path| failures.status(&path));
            let _ = app.emit(
                "player://error",
                PlaybackError {
                    generation,
                    message,
                    status,
                },
            );
        }
        // Play was pressed on the lock screen. iOS closed the relay's socket if
        // it had suspended the app, and the player needs it to go on.
        "resume" => {
            let Ok(Resume { generation }) = serde_json::from_value(payload) else {
                return;
            };
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                app.state::<Relay>().ensure_listening().await;
                // Not when the stream was closed or replaced meanwhile.
                let current = lock(&SESSION).current.as_ref().map(|c| c.generation);
                if current == Some(generation) {
                    command(serde_json::json!({ "type": "play" }));
                }
            });
        }
        other => {
            let _ = app.emit(&format!("player://{other}"), payload);
        }
    }
}

pub async fn open(
    window: &WebviewWindow,
    app: &AppHandle,
    entry: Entry,
    url: &str,
    start: Option<f64>,
    bounds: &super::Bounds,
) -> AppResult<()> {
    let host = attach(window, app).await?;
    let message = serde_json::json!({
        "type": "open",
        "url": url,
        "generation": entry.generation,
        "live": entry.live,
        "start": start.filter(|s| s.is_finite() && *s > 0.0).unwrap_or(0.0),
        "bounds": bounds,
    });
    *lock(&SESSION) = Session {
        current: Some(entry),
        progress: None,
    };
    send(host, &message);
    Ok(())
}

/// Sends a message to the player, when it was ever opened.
pub fn command(message: Value) {
    if ATTACHED.initialized()
        && let Some(host) = host()
    {
        send(host, &message);
    }
}

/// Tells the lock screen what is playing. The picture follows when it is
/// fetched: here rather than in Swift, as iOS refuses plain HTTP there.
pub fn set_info(app: &AppHandle, title: &str, details: &str, artwork: Option<String>) {
    command(serde_json::json!({
        "type": "info",
        "title": title,
        "subtitle": super::subtitle(title, details),
    }));
    let artwork = artwork.filter(|url| url.starts_with("http://") || url.starts_with("https://"));
    if *lock(&ARTWORK) == artwork {
        return;
    }
    lock(&ARTWORK).clone_from(&artwork);
    // Not the last stream's picture while this one's loads.
    command(serde_json::json!({ "type": "artwork", "image": null }));
    let Some(url) = artwork else { return };
    let http = app.state::<std::sync::Arc<AppState>>().http.clone();
    tauri::async_runtime::spawn(async move {
        let Some(image) = fetch_artwork(&http, &url).await else {
            log::info!("no picture for the lock screen");
            // Tried again with the next update of the guide or the next stream.
            let mut current = lock(&ARTWORK);
            if current.as_deref() == Some(url.as_str()) {
                *current = None;
            }
            return;
        };
        let current = lock(&ARTWORK);
        if current.as_deref() == Some(url.as_str()) {
            let image = base64::prelude::BASE64_STANDARD.encode(image);
            command(serde_json::json!({ "type": "artwork", "image": image }));
        }
    });
}

async fn fetch_artwork(http: &reqwest::Client, url: &str) -> Option<Vec<u8>> {
    let request = http.get(url).timeout(std::time::Duration::from_secs(20));
    let mut response = request.send().await.ok()?.error_for_status().ok()?;
    let mut image = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if image.len() + chunk.len() > MAX_ARTWORK {
            return None;
        }
        image.extend_from_slice(&chunk);
    }
    Some(image)
}

pub fn progress() -> Option<Progress> {
    lock(&SESSION).progress
}

pub fn stop() {
    *lock(&SESSION) = Session {
        current: None,
        progress: None,
    };
    command(serde_json::json!({ "type": "stop" }));
}
