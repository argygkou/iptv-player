import { NgTemplateOutlet } from '@angular/common';
import { Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { UpdateStore } from '../../core/updates/update-store';
import { Icon, IconName } from '../../shared/icon';
import { Theatre } from '../../shared/theatre';

/**
 * App frame: an icon rail on windows and tablets, and a top bar with a bottom
 * tab bar on phones. Account details live on /account, linked from both.
 */
@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, NgTemplateOutlet, Icon],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
  host: {
    '[class.theatre]': 'theatre.on()',
  },
})
export class Shell {
  protected readonly updates = inject(UpdateStore);
  protected readonly theatre = inject(Theatre);

  protected readonly sections: { path: string; label: string; icon: IconName }[] = [
    { path: '/library', label: 'My List', icon: 'star' },
    { path: '/live', label: 'Live TV', icon: 'live' },
    { path: '/guide', label: 'TV Guide', icon: 'guide' },
    { path: '/movies', label: 'Movies', icon: 'movies' },
    { path: '/series', label: 'Series', icon: 'series' },
  ];
}
