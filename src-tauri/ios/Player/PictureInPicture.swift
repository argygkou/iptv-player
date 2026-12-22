// The system's Picture in Picture window for the video that AetherEngine plays.
//
// AVPlayer and the engine's own decoder each need their own controller, and
// both layers can be replaced when a stream opens, so `refresh()` makes a new
// controller whenever the layer changed.

import AVKit
import AetherEngine
import Combine
import UIKit

// AVKit calls its delegate on the main thread without saying so in the types.
@MainActor
final class PictureInPicture: NSObject, @preconcurrency AVPictureInPictureControllerDelegate {
  private let engine: AetherEngine
  /// Called when `possible` or `active` changes.
  private let changed: () -> Void
  private var controller: AVPictureInPictureController?
  /// The layer `controller` shows.
  private var layer: CALayer?
  private var subscriptions = Set<AnyCancellable>()
  private var possibility: AnyCancellable?

  /// Whether the window can open now.
  private(set) var possible = false
  private(set) var active = false

  init(engine: AetherEngine, changed: @escaping () -> Void) {
    self.engine = engine
    self.changed = changed
    super.init()
    // Published before the property changes, so `refresh()` reads it a turn later.
    engine.$softwarePiPSource
      .receive(on: DispatchQueue.main)
      .sink { [weak self] _ in
        MainActor.assumeIsolated { self?.refresh() }
      }
      .store(in: &subscriptions)
  }

  /// Call when a stream starts to play: its layer exists by then.
  func refresh() {
    let source = engine.softwarePiPSource
    let current: CALayer? = source?.layer ?? engine.nativePlayerLayer
    guard current !== layer else { return }
    drop()
    layer = current
    guard AVPictureInPictureController.isPictureInPictureSupported() else { return }
    if let source {
      controller = source.makePictureInPictureController()
    } else if let native = engine.nativePlayerLayer {
      controller = AVPictureInPictureController(playerLayer: native)
    }
    guard let controller else { return }
    controller.delegate = self
    // Leaving the app while a stream plays moves it to the window.
    controller.canStartPictureInPictureAutomaticallyFromInline = true
    possibility = controller.publisher(for: \.isPictureInPicturePossible)
      .receive(on: DispatchQueue.main)
      .sink { [weak self] possible in
        MainActor.assumeIsolated {
          self?.possible = possible
          self?.changed()
        }
      }
  }

  func toggle() {
    if active {
      controller?.stopPictureInPicture()
    } else {
      controller?.startPictureInPicture()
    }
  }

  /// Closes the window and lets go of the layer, when the stream closes.
  func close() {
    drop()
    changed()
  }

  private func drop() {
    possibility = nil
    // Its last callbacks would be taken for the next controller's.
    controller?.delegate = nil
    if active {
      controller?.stopPictureInPicture()
    }
    controller = nil
    layer = nil
    possible = false
    set(active: false)
  }

  private func set(active: Bool) {
    guard active != self.active else { return }
    self.active = active
    // Keeps the video decoding while the app is in the background.
    engine.pictureInPictureActive = active
    changed()
  }

  // MARK: AVPictureInPictureControllerDelegate

  func pictureInPictureControllerWillStartPictureInPicture(_: AVPictureInPictureController) {
    set(active: true)
  }

  func pictureInPictureControllerDidStopPictureInPicture(_: AVPictureInPictureController) {
    set(active: false)
    // The engine kept a paused video because of the window. Pausing it again
    // makes it let go of the video before iOS suspends the app.
    if UIApplication.shared.applicationState == .background, engine.state == .paused {
      engine.pause()
    }
  }

  func pictureInPictureController(
    _: AVPictureInPictureController, failedToStartPictureInPictureWithError error: Error
  ) {
    NSLog("[player] Picture in Picture failed to start: \(error)")
    set(active: false)
  }

  func pictureInPictureController(
    _: AVPictureInPictureController,
    restoreUserInterfaceForPictureInPictureStopWithCompletionHandler done: @escaping (Bool) -> Void
  ) {
    // The player stays on its page while the window is open.
    done(true)
  }
}
