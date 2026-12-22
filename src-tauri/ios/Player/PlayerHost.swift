// Native playback on iOS through AetherEngine, which plays the MKV, HEVC and
// AC3/DTS files the webview cannot.
//
// The video view sits BEHIND the transparent webview, over the rectangle the
// page reserves for the player, so the Angular touch controls draw on top of
// the picture. Rust drives it through two C functions, registered with the
// Rust side by register.c: `iptv_player_attach` once, with the webview and a
// callback for events, then `iptv_player_send` with one JSON message per call
// (see src-tauri/src/player/ios.rs for both ends of the protocol).

import AVFAudio
import AetherEngine
import Combine
import MediaPlayer
import UIKit
import WebKit

/// Receives one JSON event, `{"event": name, "payload": {...}}`, on the main thread.
public typealias PlayerEmit = @convention(c) (UnsafePointer<CChar>) -> Void

/// Called by Rust on the main thread. Returns whether the player is ready.
@_cdecl("iptv_player_attach")
public func iptvPlayerAttach(_ webview: UnsafeMutableRawPointer, _ emit: PlayerEmit) -> Bool {
  MainActor.assumeIsolated {
    let view = Unmanaged<WKWebView>.fromOpaque(webview).takeUnretainedValue()
    return PlayerHost.attach(to: view, emit: emit)
  }
}

/// Called by Rust from any thread; the message is handled on the main thread, in order.
@_cdecl("iptv_player_send")
public func iptvPlayerSend(_ json: UnsafePointer<CChar>) {
  let data = Data(bytes: json, count: strlen(json))
  DispatchQueue.main.async {
    MainActor.assumeIsolated { PlayerHost.shared?.handle(data) }
  }
}

/// A rectangle in CSS pixels, relative to the viewport.
private struct Rect: Decodable {
  let x: Double
  let y: Double
  let width: Double
  let height: Double
}

/// Where the player element is, as the page measured it.
private struct Bounds: Decodable {
  let rect: Rect
  /// The part not scrolled or clipped out of view; nil when none is visible.
  let visible: Rect?
}

private struct Message: Decodable {
  /// open, bounds, info, artwork, play, pause, seek, audio, subtitle, pip or stop.
  let type: String
  let url: String?
  let generation: UInt64?
  let live: Bool?
  let start: Double?
  let bounds: Bounds?
  /// Seconds, for `seek`.
  let position: Double?
  /// A track id for `audio` and `subtitle`; nil turns subtitles off.
  let id: Int?
  /// For `info`: what the lock screen says is playing.
  let title: String?
  let subtitle: String?
  /// For `artwork`: an image file in base64; nil when there is none.
  let image: Data?
}

private struct Track: Encodable, Equatable {
  let id: Int
  let label: String
}

/// What the page's controls show; sent on every change and twice a second while playing.
private struct State: Encodable, Equatable {
  var generation: UInt64 = 0
  /// idle, loading, playing, paused, buffering or ended.
  var phase = "idle"
  var position: Double = 0
  /// nil for live streams and files of unknown length.
  var duration: Double?
  var canSeek = false
  var audio: [Track] = []
  var audioId: Int?
  var subtitles: [Track] = []
  var subtitleId: Int?
  /// Whether the Picture in Picture window can open, and whether it is open.
  var canPip = false
  var pip = false
}

private struct Failure: Encodable {
  let generation: UInt64
  let message: String
}

private struct Cue: Encodable, Equatable {
  let generation: UInt64
  let text: String
}

/// Play was pressed on the lock screen; Rust answers with `play`.
private struct Resume: Encodable {
  let generation: UInt64
}

private struct Event<Payload: Encodable>: Encodable {
  let event: String
  let payload: Payload
}

@MainActor
final class PlayerHost {
  static private(set) var shared: PlayerHost?

  static func attach(to webview: WKWebView, emit: @escaping PlayerEmit) -> Bool {
    if shared != nil {
      return true
    }
    guard let container = webview.superview else {
      NSLog("[player] the webview has no superview")
      return false
    }
    do {
      shared = try PlayerHost(webview: webview, container: container, emit: emit)
      return true
    } catch {
      NSLog("[player] AetherEngine failed to start: \(error)")
      return false
    }
  }

  private let engine: AetherEngine
  private weak var webview: WKWebView?
  /// The visible part of the player box; clips the picture where the page scrolls it away.
  private let clip = UIView()
  private let surface = AetherPlayerView()
  private let emit: PlayerEmit
  private var subscriptions = Set<AnyCancellable>()

  /// Whether a stream is open; nothing is shown or reported otherwise.
  private var active = false
  private var live = false
  private var url: URL?
  /// Whether a stream that iOS let go of is being opened again, and whether to
  /// play it then: it may be paused again meanwhile.
  private var resuming = false
  private var wantsPlay = false
  /// One failure per stream: the engine reports some twice.
  private var failed = false
  private var state = State()
  private var sent = State()
  private var lastTick = Date.distantPast
  private var cues: [SubtitleCue] = []
  private var cue = ""
  private var pip: PictureInPicture?
  private var pausedCard: PausedCard?
  /// Keeps the app running from a press on the lock screen until the stream plays.
  private var wakeTask = UIBackgroundTaskIdentifier.invalid
  /// What the lock screen shows; the engine forgets it with every stop.
  private var nowPlaying: [String: Any] = [:]

  private init(webview: WKWebView, container: UIView, emit: @escaping PlayerEmit) throws {
    engine = try AetherEngine()
    // There is no AVPlayerViewController to activate the audio session.
    engine.nativeAudioSessionActivationEnabled = true
    // The engine publishes to the lock screen and Control Center and answers
    // their buttons, on each of the ways it can play a stream.
    engine.ownsVideoNowPlayingSession = true
    engine.ownsVideoNowPlayingCommands = true
    engine.ownsSoftwareNowPlaying = true
    engine.ownsAudioNowPlaying = true
    self.webview = webview
    self.emit = emit

    // Wherever the page is transparent, the container shows: the app's
    // background colour (--bg), or the picture over the player box.
    webview.isOpaque = false
    webview.backgroundColor = .clear
    webview.scrollView.backgroundColor = .clear
    // Keep in step with --bg in src/styles.scss.
    container.backgroundColor = UIColor(red: 0x0E / 255, green: 0x11 / 255, blue: 0x16 / 255, alpha: 1)

    clip.clipsToBounds = true
    clip.backgroundColor = .black
    clip.isUserInteractionEnabled = false
    clip.isHidden = true
    surface.isUserInteractionEnabled = false
    clip.addSubview(surface)
    container.insertSubview(clip, belowSubview: webview)
    engine.bind(view: surface)
    pip = PictureInPicture(engine: engine) { [weak self] in self?.pipChanged() }
    pausedCard = PausedCard(
      play: { [weak self] in self?.playFromLockScreen() },
      pause: { [weak self] in self?.pause() })
    engine.nowPlayingCommandInterceptor = { [weak self] command in
      self?.intercept(command) ?? false
    }
    observe()
  }

  func handle(_ data: Data) {
    let message: Message
    do {
      message = try JSONDecoder().decode(Message.self, from: data)
    } catch {
      NSLog("[player] bad message: \(error)")
      return
    }
    switch message.type {
    case "open":
      guard let url = message.url.flatMap(URL.init(string:)), let generation = message.generation
      else { return }
      open(url, generation: generation, live: message.live ?? false, start: message.start ?? 0)
      if let bounds = message.bounds {
        place(bounds)
      }
    case "bounds":
      if let bounds = message.bounds {
        place(bounds)
      }
    case "info":
      nowPlaying[MPMediaItemPropertyTitle] = message.title
      nowPlaying[MPMediaItemPropertyArtist] = message.subtitle
      nowPlayingChanged()
    case "artwork":
      nowPlaying[MPMediaItemPropertyArtwork] = message.image.flatMap(artwork)
      nowPlayingChanged()
    case "play":
      play()
    case "pause":
      pause()
    case "seek":
      if let position = message.position {
        Task { await engine.seek(to: position) }
      }
    case "audio":
      if let id = message.id {
        engine.selectAudioTrack(index: id)
      }
    case "subtitle":
      if let id = message.id {
        engine.selectSubtitleTrack(index: id)
      } else {
        engine.clearSubtitle()
      }
    case "pip":
      pip?.toggle()
    case "stop":
      stop()
    default:
      NSLog("[player] unknown message \(message.type)")
    }
  }

  private func open(_ url: URL, generation: UInt64, live: Bool, start: Double) {
    // Ends the previous stream first, so none of its late errors or retune
    // requests can be taken for this one's.
    active = false
    pip?.close()
    pausedCard?.hide(clear: true)
    engine.stop(resetDisplayCriteria: false, finalTeardown: false)
    engine.setNowPlayingInfo(nowPlaying)
    active = true
    failed = false
    resuming = false
    self.url = url
    self.live = live
    state = State(generation: generation, phase: "loading")
    cues = []
    setCue("")
    publish(force: true)
    clip.isHidden = false
    let options = LoadOptions(isLive: live)
    Task {
      // Failures arrive through `state` as well, once; a newer load or a
      // stop cancels this one, which is not a failure either.
      _ = try? await engine.load(
        url: url, startPosition: start > 0 ? start : nil, options: options)
    }
  }

  private func play() {
    wantsPlay = true
    guard !resuming else { return }
    // iOS lets go of a video that stays paused in the background, so playing
    // it again opens the stream anew, where it was.
    guard engine.needsForegroundVideoRestore else {
      engine.play()
      return
    }
    guard let url else { return }
    resuming = true
    let generation = state.generation
    Task {
      do {
        if live {
          // A live playlist has no position to go back to. Not through
          // `open()`: its stop would give the lock screen to another app.
          _ = try await engine.load(url: url, options: LoadOptions(isLive: true))
        } else {
          try await engine.reloadAtCurrentPosition()
        }
        guard active, state.generation == generation else { return }
        resuming = false
        pausedCard?.hide(clear: false)
        // The engine's new card starts without the title and the picture.
        engine.setNowPlayingInfo(nowPlaying)
        if wantsPlay {
          engine.play()
        } else {
          pause()
        }
      } catch {
        guard state.generation == generation else { return }
        resuming = false
        if error is CancellationError {
          // Another load of the engine took over, which has its own card, or
          // iOS made it let go of the stream again, which needs this one.
          if !engine.needsForegroundVideoRestore {
            pausedCard?.hide(clear: false)
          }
          endWakeTask()
        } else {
          fail("\(error)")
        }
      }
    }
  }

  private func pause() {
    wantsPlay = false
    engine.pause()
    if !resuming {
      endWakeTask()
    }
  }

  // MARK: Lock screen

  /// The engine's own buttons, which work until it lets go of the stream.
  private func intercept(_ command: NowPlayingRemoteCommand) -> Bool {
    guard command == .play || command == .togglePlayPause, engine.state == .paused,
      UIApplication.shared.applicationState == .background
    else { return false }
    playFromLockScreen()
    return true
  }

  /// iOS wakes the app for this, maybe after hours, and closed the stream proxy
  /// when it suspended it. So Rust opens that again first, then sends `play`.
  private func playFromLockScreen() {
    guard active else { return }
    guard !resuming else {
      play()
      return
    }
    NSLog("[player] play from the lock screen, reopening: \(engine.needsForegroundVideoRestore)")
    if wakeTask == .invalid {
      wakeTask = UIApplication.shared.beginBackgroundTask(withName: "player.resume") { [weak self] in
        MainActor.assumeIsolated { self?.endWakeTask() }
      }
    }
    // Now, as iOS lets an app in the background start its audio only in
    // answer to a press, and opening the stream takes a while.
    do {
      try AVAudioSession.sharedInstance().setActive(true)
    } catch {
      NSLog("[player] the audio session did not start: \(error)")
    }
    send("resume", Resume(generation: state.generation))
  }

  private func endWakeTask() {
    guard wakeTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(wakeTask)
    wakeTask = .invalid
  }

  private func nowPlayingChanged() {
    engine.setNowPlayingInfo(nowPlaying)
    if pausedCard?.shown == true {
      showPausedCard()
    }
  }

  private func showPausedCard() {
    pausedCard?.show(
      nowPlaying, position: live ? nil : state.position, duration: live ? nil : state.duration,
      on: engine)
  }

  private func stop() {
    active = false
    resuming = false
    clip.isHidden = true
    pip?.close()
    pausedCard?.hide(clear: true)
    engine.stop()
    endWakeTask()
    cues = []
    setCue("")
    state = State(generation: state.generation)
    publish(force: true)
  }

  /// Moves the picture under the player element. CSS pixels are points at the
  /// webview's zoom, in the coordinates of its (unscrolled) document.
  private func place(_ bounds: Bounds) {
    guard let webview, let container = clip.superview else { return }
    guard let visible = bounds.visible else {
      clip.isHidden = true
      return
    }
    let scrollView = webview.scrollView
    let zoom = scrollView.zoomScale
    func convert(_ r: Rect) -> CGRect {
      let rect = CGRect(x: r.x * zoom, y: r.y * zoom, width: r.width * zoom, height: r.height * zoom)
      return scrollView.convert(rect, to: container)
    }
    let full = convert(bounds.rect)
    let shown = convert(visible)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    clip.frame = shown
    surface.frame = full.offsetBy(dx: -shown.minX, dy: -shown.minY)
    CATransaction.commit()
    clip.isHidden = !active
  }

  // MARK: Events

  private func observe() {
    engine.$playbackPhase
      .sink { [weak self] phase in self?.phaseChanged(phase) }
      .store(in: &subscriptions)
    engine.$state
      .sink { [weak self] state in self?.stateChanged(state) }
      .store(in: &subscriptions)
    engine.$duration
      .sink { [weak self] duration in
        self?.state.duration = duration.isFinite && duration > 0 ? duration : nil
        self?.publish()
      }
      .store(in: &subscriptions)
    engine.$audioTracks
      .sink { [weak self] tracks in
        self?.state.audio = tracks.map { Track(id: $0.id, label: label($0)) }
        self?.publish()
      }
      .store(in: &subscriptions)
    engine.$activeAudioTrackIndex
      .sink { [weak self] id in
        self?.state.audioId = id
        self?.publish()
      }
      .store(in: &subscriptions)
    engine.$subtitleTracks
      .sink { [weak self] tracks in
        self?.state.subtitles = tracks.map { Track(id: $0.id, label: label($0)) }
        self?.publish()
      }
      .store(in: &subscriptions)
    engine.$activeSubtitleTrackIndex
      .sink { [weak self] id in
        self?.state.subtitleId = id
        self?.publish()
      }
      .store(in: &subscriptions)
    engine.$subtitleCues
      .sink { [weak self] cues in
        self?.cues = cues
      }
      .store(in: &subscriptions)
    engine.clock.$currentTime
      .sink { [weak self] time in self?.tick(time) }
      .store(in: &subscriptions)
    engine.clock.$sourceTime
      .sink { [weak self] time in self?.showCue(at: time) }
      .store(in: &subscriptions)
    // The engine gave up on a live stream; the page reopens it.
    engine.liveSourceReset
      .sink { [weak self] in self?.fail("the live stream stopped") }
      .store(in: &subscriptions)
  }

  private func phaseChanged(_ phase: PlaybackPhase) {
    switch phase {
    case .idle: state.phase = "idle"
    case .loading: state.phase = "loading"
    case .playing:
      state.phase = "playing"
      // From here the sound keeps the app running.
      endWakeTask()
    case .paused: state.phase = "paused"
    case .seeking, .rebuffering, .stalled: state.phase = "buffering"
    case .ended: state.phase = "ended"
    case .error: return
    @unknown default: return
    }
    // Read after the phase changes; `canSeek` is not published.
    DispatchQueue.main.async { [weak self] in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.state.canSeek = self.engine.canSeek
        if self.active, phase == .playing {
          self.pip?.refresh()
        }
        self.publish()
      }
    }
    publish()
  }

  private func pipChanged() {
    guard let pip else { return }
    state.canPip = pip.possible
    state.pip = pip.active
    publish()
  }

  private func stateChanged(_ state: PlaybackState) {
    switch state {
    case .error(let message):
      fail(message)
    case .ended where live:
      fail("the live stream ended")
    case .paused where active && engine.needsForegroundVideoRestore:
      // Right away: iOS may suspend the app as soon as the engine is done.
      showPausedCard()
    default:
      break
    }
  }

  private func tick(_ time: Double) {
    guard time.isFinite else { return }
    state.position = max(0, time)
    let now = Date()
    if now.timeIntervalSince(lastTick) >= 0.5 {
      lastTick = now
      publish(force: true)
    }
  }

  private func showCue(at time: Double) {
    let text = cues.first { $0.startTime <= time && time < $0.endTime }?.text
    setCue(text ?? "")
  }

  private func setCue(_ text: String) {
    guard text != cue else { return }
    cue = text
    send("subtitle", Cue(generation: state.generation, text: text))
  }

  private func fail(_ message: String) {
    guard active, !failed else { return }
    failed = true
    resuming = false
    pausedCard?.hide(clear: true)
    endWakeTask()
    send("error", Failure(generation: state.generation, message: message))
  }

  /// Sends the state when it changed, or with `force` (position ticks).
  private func publish(force: Bool = false) {
    guard force || state != sent else { return }
    if !active && state.phase != "idle" {
      return
    }
    sent = state
    send("state", state)
  }

  private func send<Payload: Encodable>(_ event: String, _ payload: Payload) {
    guard let data = try? JSONEncoder().encode(Event(event: event, payload: payload)),
      let json = String(data: data, encoding: .utf8)
    else { return }
    json.withCString { emit($0) }
  }
}

/// Decoded here, as MediaPlayer asks for the picture on a thread of its own.
private func artwork(_ data: Data) -> MPMediaItemArtwork? {
  guard let image = UIImage(data: data)?.preparingForDisplay() else { return nil }
  return MPMediaItemArtwork(boundsSize: image.size) { @Sendable _ in image }
}

/// "English · AC3 5.1", or the track's own title when it has one.
private func label(_ track: TrackInfo) -> String {
  let name: String? = track.name
  if let name, !name.isEmpty {
    return name
  }
  let language: String? = track.language
  let codec: String? = track.codec
  let parts = [
    language.flatMap { Locale.current.localizedString(forLanguageCode: $0) ?? $0 },
    codec.flatMap { $0.isEmpty ? nil : $0.uppercased() },
  ].compactMap { $0 }
  return parts.isEmpty ? "Track \(track.id)" : parts.joined(separator: " · ")
}
