import { describe, expect, it } from 'vitest';
import * as categories from './categoriesAPI';
import * as tx from './transactionsAPI';

describe('categoriesAPI', () => {
  it('creates trimmed, sorts by name, renames', () => {
    const id = categories.create(' Travel ');
    categories.create('Food', 'fast-food');
    categories.update(id, 'Trips', 'airplane');
    expect(categories.getAll().map((c) => [c.name, c.icon])).toEqual([['Food', 'fast-food'], ['Trips', 'airplane']]);
  });

  it('rejects duplicate names', () => {
    categories.create('Food');
    expect(() => categories.create('Food')).toThrow(/UNIQUE/);
  });

  it('deleting a category keeps its transactions, uncategorised', () => {
    const c = categories.create('Food');
    const id = tx.create({ amount: 100, category_id: c, place: 'Dmart' });
    categories.remove(c);
    expect(tx.getByID(id)).toMatchObject({ category_id: null, place: 'Dmart' });
  });
});
