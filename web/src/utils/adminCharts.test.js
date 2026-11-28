import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barHeights, seriesTotal, ADMIN_RANGES } from './adminCharts.js';

test('barHeights scales to the tallest bar', () => {
  assert.deepEqual(barHeights([0, 5, 10]), [0, 50, 100]);
  assert.deepEqual(barHeights([3]), [100]);
});

test('barHeights keeps small non-zero values visible and handles bad input', () => {
  assert.deepEqual(barHeights([1, 1000]), [4, 100]);
  assert.deepEqual(barHeights([0, 0]), [0, 0]);
  assert.deepEqual(barHeights([]), []);
  assert.deepEqual(barHeights(null), []);
  assert.deepEqual(barHeights([-5, 'x', 10]), [0, 0, 100]);
});

test('seriesTotal sums a field', () => {
  assert.equal(seriesTotal([{ signups: 2 }, { signups: 3 }, {}], 'signups'), 5);
  assert.equal(seriesTotal(null, 'signups'), 0);
});

test('ranges match the server bounds (1..90)', () => {
  assert.deepEqual(ADMIN_RANGES, [7, 30, 90]);
  assert.ok(ADMIN_RANGES.every((d) => d >= 1 && d <= 90));
});
