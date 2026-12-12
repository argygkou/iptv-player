import { NgTemplateOutlet } from '@angular/common';
import { Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { UpdateStore } from '../../core/updates/update-store';
import { AccountPanel } from './account-panel';

/**
 * App frame. Wide windows get the sidebar, medium ones an icon rail, and phones
 * a top bar with a bottom tab bar; account details move to /account when the
 * sidebar footer is not shown.
 */
@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, NgTemplateOutlet, AccountPanel],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
})
export class Shell {
  protected readonly updates = inject(UpdateStore);

  protected readonly sections = [
    { path: '/library', label: 'My List', icon: '⭐' },
    { path: '/live', label: 'Live TV', icon: '📺' },
    { path: '/guide', label: 'TV Guide', icon: '🗓️' },
    { path: '/movies', label: 'Movies', icon: '🎬' },
    { path: '/series', label: 'Series', icon: '🎞️' },
  ];
}
