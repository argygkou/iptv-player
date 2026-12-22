import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Watched } from '../core/library/library.models';

/** "1 h 05 min" or "22 min". */
function remaining(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

/**
 * The title to pick up where it was left, above a catalogue: its picture,
 * name, how much is left and a Resume link, which starts playing.
 */
@Component({
  selector: 'app-resume-banner',
  imports: [RouterLink],
  template: `
    <a [routerLink]="link()" [queryParams]="queryParams()">
      @if (watched().image; as image) {
        <span class="backdrop" [style.background-image]="'url(&quot;' + image + '&quot;)'"></span>
        <img class="art" [src]="image" alt="" />
      }
      <span class="text">
        <span class="eyebrow">Continue watching</span>
        <span class="name">{{ title() }}</span>
        @if (subtitle(); as subtitle) {
          <span class="subtitle">{{ subtitle }}</span>
        }
        @if (left(); as left) {
          <span class="left">
            <span class="bar" aria-hidden="true"
              ><span [style.width.%]="fraction() * 100"></span
            ></span>
            {{ left }} left
          </span>
        }
        <span class="resume" aria-hidden="true">▶ Resume</span>
      </span>
    </a>
  `,
  styles: `
    a {
      position: relative;
      display: flex;
      align-items: center;
      gap: 2rem;
      min-height: 220px;
      padding: 1.75rem 2.25rem;
      overflow: hidden;
      border-radius: 18px;
      background: var(--surface);
      color: var(--text);
      text-decoration: none;
    }
    .backdrop {
      position: absolute;
      inset: -40px;
      background-size: cover;
      background-position: center;
      filter: blur(40px) brightness(0.45) saturate(1.2);
    }
    .art {
      position: relative;
      flex: none;
      height: 200px;
      max-width: 40%;
      object-fit: cover;
      border-radius: 10px;
      box-shadow: 0 10px 30px rgb(0 0 0 / 45%);
    }
    .text {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 0.55rem;
      min-width: 0;
    }
    .eyebrow {
      color: #ffc48a;
      font-size: 0.75rem;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .name {
      font-size: 2rem;
      font-weight: 700;
      line-height: 1.1;
      letter-spacing: -0.02em;
    }
    .subtitle,
    .left {
      color: #d5dbe5;
      font-size: 0.9rem;
    }
    .left {
      display: flex;
      align-items: center;
      gap: 0.6rem;
    }
    .bar {
      width: 180px;
      height: 4px;
      border-radius: 2px;
      background: rgb(255 255 255 / 25%);
      overflow: hidden;
    }
    .bar span {
      display: block;
      height: 100%;
      background: var(--live);
    }
    .resume {
      align-self: flex-start;
      margin-top: 0.35rem;
      padding: 0.6rem 1.25rem;
      border-radius: var(--radius);
      background: var(--accent-strong);
      color: #fff;
      font-weight: 600;
    }
    @media (hover: hover) {
      a:hover .name {
        color: var(--accent);
      }
    }
    @media (max-width: 599px) {
      a {
        gap: 1rem;
        min-height: 0;
        padding: 1rem;
      }
      .art {
        height: 130px;
      }
      .name {
        font-size: 1.35rem;
      }
      .bar {
        width: 90px;
      }
    }
  `,
})
export class ResumeBanner {
  readonly watched = input.required<Watched>();
  readonly title = input.required<string>();
  readonly subtitle = input<string>();
  readonly link = input.required<unknown[]>();
  readonly queryParams = input<Record<string, string>>();

  protected readonly fraction = computed(() => {
    const { position, duration } = this.watched();
    return duration > 0 ? Math.min(1, position / duration) : 0;
  });
  protected readonly left = computed(() => {
    const { position, duration } = this.watched();
    return duration > 0 ? remaining(duration - position) : null;
  });
}
