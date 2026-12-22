import { Service, signal } from '@angular/core';

/**
 * Theatre mode: the app frame and the channel list step aside so the player
 * takes the window, short of fullscreen. Live TV turns it on and off; the
 * shell hides its rail while it is on.
 */
@Service()
export class Theatre {
  readonly on = signal(false);

  toggle(): void {
    this.on.update((on) => !on);
  }
}
