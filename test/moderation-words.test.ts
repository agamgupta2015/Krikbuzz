import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looksAbusive } from '../server/src/moderation.ts';

test('word list blocks sexual content without the AI', () => {
  for (const t of ['sex', 'boobs', 's e x', 'b00bs', 'send nudes']) assert.equal(looksAbusive(t), true, t);
});

test('word list leaves cricket talk alone', () => {
  for (const t of ['Sussex beat Essex', 'great cover drive', 'what a six', 'cocky shot from him']) {
    assert.equal(looksAbusive(t), false, t);
  }
});
