import { Component, ElementRef, inject, input } from '@angular/core';

/**
 * Button that opens the category list on narrow windows, named after the
 * selected category. Hidden when the list fits beside the content, unless
 * `always` (pages whose list is a drawer at every width).
 */
@Component({
  selector: 'button[appCategoryToggle]',
  template: `
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" /></svg>
    <span class="name">{{ label() }}</span>
  `,
  host: {
    type: 'button',
    class: 'category-toggle',
    'aria-controls': 'categories',
    '[attr.aria-expanded]': 'expanded()',
    '[attr.aria-label]': "'Categories: ' + label()",
    '[class.always]': 'always()',
  },
  styles: `
    :host {
      display: none;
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
    .name {
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    :host(.always) {
      display: inline-flex;
    }
    @media (max-width: 1023px) {
      :host {
        display: inline-flex;
      }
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
  readonly always = input(false);

  focus(): void {
    this.host.nativeElement.focus();
  }
}
