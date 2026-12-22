// The lock screen's card for a paused stream that iOS made the player let go of.
//
// A video that stays paused in the background is released after a few seconds,
// and with it go AetherEngine's card and its play button. This one takes their
// place until the stream plays again, on the same Now Playing session, so the
// app stays the one that the lock screen, Control Center and headphones reach.

import AetherEngine
import MediaPlayer

@MainActor
final class PausedCard {
  /// The session of a stream that AVPlayer played; the system's shared one
  /// serves the streams that the engine decodes itself.
  private var session: MPNowPlayingSession?
  private var targets: [(command: MPRemoteCommand, target: Any)] = []
  private let play: @MainActor @Sendable () -> Void
  private let pause: @MainActor @Sendable () -> Void

  private(set) var shown = false

  init(
    play: @escaping @MainActor @Sendable () -> Void,
    pause: @escaping @MainActor @Sendable () -> Void
  ) {
    self.play = play
    self.pause = pause
  }

  /// Shows the card, or updates it. `position` and `duration` are nil for live streams.
  func show(
    _ details: [String: Any], position: Double?, duration: Double?, on engine: AetherEngine
  ) {
    if !shown {
      shown = true
      session = engine.videoNowPlayingSession
      // It would publish its player, which holds nothing now.
      session?.automaticallyPublishesNowPlayingInfo = false
      listen()
    }
    var info = details
    info[MPNowPlayingInfoPropertyPlaybackRate] = 0.0
    info[MPNowPlayingInfoPropertyDefaultPlaybackRate] = 1.0
    info[MPNowPlayingInfoPropertyIsLiveStream] = position == nil
    info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position
    info[MPMediaItemPropertyPlaybackDuration] = duration
    infoCenter.nowPlayingInfo = info
  }

  /// Hands the lock screen back to the engine. `clear` takes the card down as
  /// well, for when no stream follows that would publish over it.
  func hide(clear: Bool) {
    guard shown else { return }
    shown = false
    for (command, target) in targets {
      command.removeTarget(target)
    }
    targets = []
    if clear {
      infoCenter.nowPlayingInfo = nil
    }
    session?.automaticallyPublishesNowPlayingInfo = true
    session = nil
  }

  private var infoCenter: MPNowPlayingInfoCenter {
    session?.nowPlayingInfoCenter ?? .default()
  }

  private func listen() {
    let commands = session?.remoteCommandCenter ?? .shared()
    add(commands.playCommand, play)
    // Headphones send this one; it can only mean play here.
    add(commands.togglePlayPauseCommand, play)
    // For a change of mind while the stream opens.
    add(commands.pauseCommand, pause)
    // There is nothing to seek in until then. The engine enables them again.
    commands.skipForwardCommand.isEnabled = false
    commands.skipBackwardCommand.isEnabled = false
    commands.changePlaybackPositionCommand.isEnabled = false
  }

  private func add(_ command: MPRemoteCommand, _ action: @escaping @MainActor @Sendable () -> Void) {
    command.isEnabled = true
    // MediaPlayer calls this on a thread of its own.
    let target = command.addTarget { @Sendable _ in
      Task { @MainActor in action() }
      return .success
    }
    targets.append((command, target))
  }
}
