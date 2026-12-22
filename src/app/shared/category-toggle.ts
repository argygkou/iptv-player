import { Component, ElementRef, inject, input } from '@angular/core';

/** Button that opens the category drawer, named after the selected category. */
@Component({
  selector: 'button[appCategoryToggle]',
  template: `
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" /></svg>
    <span class="name">{{ label() }}</span>
    @if (count()) {
      <span class="count">{{ count() }}</span>
    }
    <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
  `,
  host: {
    type: 'button',
    class: 'category-toggle',
    'aria-controls': 'categories',
    '[attr.aria-expanded]': 'expanded()',
    '[attr.aria-label]': "'Categories: ' + label() + (count() ? ', ' + count() + ' in all' : '')",
  },
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      min-width: 0;
      max-width: 14rem;
      padding: 0.45rem 0.75rem;
    }
    svg {
      flex: none;
      width: 1.1rem;
      height: 1.1rem;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
    }
    .count {
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }
    :host[aria-pressed='true'] .count {
      color: inherit;
      opacity: 0.7;
    }
    .chevron {
      width: 0.9rem;
      height: 0.9rem;
      margin-right: -0.2rem;
    }
    .name {
      flex: 1;
      text-align: left;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    @media (pointer: coarse) {
      :host {
        min-height: 44px;
      }
    }
  `,
})
export class CategoryToggle {
  private readonly host = inject<ElementRef<HTMLButtonElement>>(ElementRef);

  readonly label = input.required<string>();
  readonly expanded = input(false);
  /** How many categories the drawer holds, shown beside the name. */
  readonly count = input(0);

  focus(): void {
    this.host.nativeElement.focus();
  }
}
