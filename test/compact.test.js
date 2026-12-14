import test from 'node:test';
import assert from 'node:assert/strict';
import { renderCompact } from '../plugins/media-library/presentation.js';
import { slot } from '../plugins/media-library/index.js';

test('compact rendering is optional and empty content has no control', () => {
  assert.equal(renderCompact('<article>Profile</article>'), '<article>Profile</article>');
  assert.equal(renderCompact('', true), '');
  const field = slot.settingsSchema.find((entry) => entry.key === 'compactProfile');
  assert.equal(field.type, 'toggle');
  assert.equal(field.default, 'false');
  assert.ok(!field.required);
});
test('compact controls are associated, keyboard-operable and unique without scripts', () => {
  const first = renderCompact('<article>Profile</article>', true);
  const second = renderCompact('<article>Other</article>', true);
  const id = /type="checkbox" id="([^"]+)"/.exec(first)[1];
  assert.ok(first.includes(`for="${id}"`));
  assert.ok(first.includes(`aria-controls="${id}-content"`));
  assert.ok(first.includes(`id="${id}-content"`));
  assert.ok(!second.includes(`id="${id}"`));
  assert.match(first, /Show more/);
  assert.match(first, /Show less/);
  assert.ok(!first.includes('<script'));
  assert.ok(!first.includes('onclick'));
});
test('slot uses compact preview only when opted in', async () => {
  for (const setting of [undefined, false, 'false', true, 'true']) {
    slot.configure({ searchAll: true, seerrUrl: 'https://seerr.test', seerrKey: 'secret', compactProfile: setting });
    const result = await slot.execute('Alien movie', { fetch: async (url) => ({ ok: true, json: async () => url.includes('/search?') ? { results: [{ id: 348, media_type: 'movie', title: 'Alien' }] } : { id: 348, title: 'Alien' } }) });
    assert.equal(result.html.includes('ml-expand-toggle'), setting === true || setting === 'true');
    assert.match(result.html, /Alien/);
  }
});
