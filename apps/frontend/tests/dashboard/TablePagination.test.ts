import { expect, it } from 'vitest';
import { paginateRows } from '../../src/features/dashboard/charts/TablePagination';

it('keeps all 30 latest vehicles but displays 15 on each table page', () => {
  const rows = Array.from({ length: 30 }, (_, index) => index + 1);
  expect(paginateRows(rows, 1)).toMatchObject({ items: rows.slice(0, 15), page: 1, totalPages: 2, first: 1, last: 15 });
  expect(paginateRows(rows, 2)).toMatchObject({ items: rows.slice(15, 30), page: 2, totalPages: 2, first: 16, last: 30 });
});

it('supports fewer than 15 rows and clamps page after a filter reduces the pool', () => {
  const rows = [1, 2, 3, 4];
  expect(paginateRows(rows, 2)).toMatchObject({ items: rows, page: 1, totalPages: 1, first: 1, last: 4 });
  expect(paginateRows([], 3)).toMatchObject({ items: [], page: 1, totalPages: 1, first: 0, last: 0 });
});
