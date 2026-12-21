import test from 'node:test';
import assert from 'node:assert/strict';
import { relativeTime } from '../plugins/media-library/dates.js';

test('relative dates use past and future directions correctly', () => {
  const now = new Date('2026-12-20T12:00:00Z');
  assert.equal(relativeTime('1982-04-30', now), '44 years ago');
  assert.equal(relativeTime('2024-03-20', now), '2 years ago');
  assert.equal(relativeTime('2027-01-19', now), 'in 1 month');
  assert.equal(relativeTime('invalid', now), '');
});
