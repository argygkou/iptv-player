import { Category } from '../core/xtream/xtream.models';
import { categoryLabel } from './category-drawer';

const categories = [{ category_id: '7', category_name: 'GR | News' }] as Category[];
const extras = [{ id: 'favourites', label: '★ Favourites' }];

describe('categoryLabel', () => {
  it('names the selected category, saved list or All', () => {
    expect(categoryLabel(null, extras, categories)).toBe('All');
    expect(categoryLabel(undefined, extras, categories)).toBe('All');
    expect(categoryLabel('favourites', extras, categories)).toBe('★ Favourites');
    expect(categoryLabel('7', extras, categories)).toBe('GR | News');
  });

  it('falls back to All for a category that is not loaded yet', () => {
    expect(categoryLabel('99', extras, [])).toBe('All');
  });
});
