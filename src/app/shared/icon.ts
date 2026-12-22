import { Component, input } from '@angular/core';

/** Line icons drawn on a 24 px grid, coloured by the text colour (see styles.scss). */
export type IconName =
  | 'star'
  | 'live'
  | 'guide'
  | 'movies'
  | 'series'
  | 'account'
  | 'search'
  | 'theatre'
  | 'restart'
  | 'back'
  | 'categories'
  | 'check';

/** `<svg appIcon="live"></svg>`; decorative, so give the control around it a name. */
@Component({
  selector: 'svg[appIcon]',
  template: `
    @switch (appIcon()) {
      @case ('star') {
        <svg:path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z" />
      }
      @case ('live') {
        <svg:rect x="3" y="6" width="18" height="13" rx="2" />
        <svg:path d="M8 2l4 4 4-4" />
      }
      @case ('guide') {
        <svg:rect x="3" y="4" width="18" height="17" rx="2" />
        <svg:path d="M3 9h18M8 2v4M16 2v4" />
      }
      @case ('movies') {
        <svg:rect x="3" y="3" width="18" height="18" rx="2" />
        <svg:path d="M7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4" />
      }
      @case ('series') {
        <svg:rect x="3" y="8" width="18" height="13" rx="2" />
        <svg:path d="M6 4.5h12" />
      }
      @case ('account') {
        <svg:circle cx="12" cy="8" r="4" />
        <svg:path d="M4 21a8 8 0 0 1 16 0" />
      }
      @case ('search') {
        <svg:circle cx="11" cy="11" r="7" />
        <svg:path d="M20 20l-3.5-3.5" />
      }
      @case ('theatre') {
        <svg:rect x="2" y="6" width="20" height="12" rx="2" />
      }
      @case ('restart') {
        <svg:path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" />
      }
      @case ('back') {
        <svg:path d="M15 5l-7 7 7 7" />
      }
      @case ('categories') {
        <svg:path d="M4 6h16M4 12h16M4 18h10" />
      }
      @case ('check') {
        <svg:path d="M5 12.5l4.5 4.5L19 7.5" />
      }
    }
  `,
  host: {
    class: 'icon',
    viewBox: '0 0 24 24',
    'aria-hidden': 'true',
  },
})
export class Icon {
  readonly appIcon = input.required<IconName>();
}
