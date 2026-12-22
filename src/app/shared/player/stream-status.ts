import { Component, computed, input, output } from '@angular/core';

import { describeFailure, StreamState } from './stream-retry';

/**
 * What a player shows while it reconnects a failed stream, and the failure
 * with a manual retry once it has given up. The live region stays in the page
 * so screen readers announce each new attempt.
 */
@Component({
  selector: 'app-stream-status',
  template: `
    <div class="retrying" role="status">
      @if (retrying(); as retrying) {
        <span class="spinner" aria-hidden="true"></span>
        <p>
          Reconnecting
          <span class="count">{{ retrying.attempt }} of {{ retrying.of }}</span>
        </p>
        <button type="button" (click)="stop.emit()">Stop</button>
      }
    </div>
    @if (failure(); as failure) {
      <div class="failed" role="alert">
        <svg class="warning" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5h.01" />
        </svg>
        <p>
          Can't play this stream <span class="count">({{ failure }})</span>
        </p>
        <button type="button" class="again" (click)="retry.emit()">Try again</button>
      </div>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    /* Not \`display: none\`, which would take the live region out of the
       accessibility tree and lose the first announcement. */
    .retrying:empty {
      padding: 0;
      background: none;
    }
    /* A slim pill over the picture rather than a box that hides it. */
    .retrying,
    .failed {
      /* Above the touch controls of the iOS player. */
      position: relative;
      z-index: 1;
      display: flex;
      align-items: center;
      gap: 0.65rem;
      max-width: calc(100% - 2rem);
      padding: 0.35rem 0.4rem 0.35rem 0.9rem;
      border: 1px solid rgb(255 255 255 / 10%);
      border-radius: 999px;
      background: rgb(10 12 16 / 72%);
      backdrop-filter: blur(12px);
      color: #fff;
      font-size: 0.85rem;
      pointer-events: auto;

      p {
        margin: 0;
        white-space: nowrap;
      }
    }
    .count {
      color: #b9c1ce;
    }
    button {
      padding: 0.3rem 0.8rem;
      border: 0;
      border-radius: 999px;
      background: rgb(255 255 255 / 12%);
      color: #fff;
      font-size: 0.8rem;
    }
    .again {
      background: var(--accent-strong);
      font-weight: 600;
    }
    .warning {
      flex: none;
      width: 1.1rem;
      height: 1.1rem;
      fill: none;
      stroke: #ff8a85;
      stroke-width: 2;
      stroke-linecap: round;
    }
    .spinner {
      flex: none;
      width: 0.95rem;
      height: 0.95rem;
      border: 2px solid rgb(255 255 255 / 25%);
      border-top-color: #fff;
      border-radius: 50%;
      animation: spin 0.9s linear infinite;
    }
    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .spinner {
        animation-duration: 3s;
      }
    }
  `,
})
export class StreamStatus {
  readonly state = input.required<StreamState>();
  /** Stop retrying and show the failure. */
  readonly stop = output();
  /** Start over with a fresh set of attempts. */
  readonly retry = output();

  protected readonly retrying = computed(() => {
    const state = this.state();
    return state.kind === 'retrying' ? state : null;
  });
  protected readonly failure = computed(() => {
    const state = this.state();
    return state.kind === 'failed' ? describeFailure(state.failure) : null;
  });
}
