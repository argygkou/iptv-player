import { Category } from '../core/xtream/xtream.models';
import { categoryPath } from './category-drawer';

const categories = [
  { category_id: '7', category_name: 'GR | News' },
  { category_id: '8', category_name: 'GR | Sports' },
  { category_id: '9', category_name: 'Documentaries' },
] as Category[];
const extras = [{ id: 'favourites', label: '★ Favourites' }];

describe('categoryPath', () => {
  it('names no selection, a saved list or a category without a country', () => {
    expect(categoryPath(null, extras, categories, 'All channels')).toBe('All channels');
    expect(categoryPath(undefined, extras, categories, 'All channels')).toBe('All channels');
    expect(categoryPath('favourites', extras, categories, 'All')).toBe('Favourites');
    expect(categoryPath('9', extras, categories, 'All')).toBe('Documentaries');
  });

  it('puts the country in front of a grouped category', () => {
    expect(categoryPath('7', extras, categories, 'All')).toBe('Greece › News');
  });

  it('falls back to no selection for a category that is not loaded yet', () => {
    expect(categoryPath('99', extras, [], 'All channels')).toBe('All channels');
  });
});
