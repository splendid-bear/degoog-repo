import test from 'node:test';
import assert from 'node:assert/strict';
import { wikidataPhysicalStats } from '../plugins/media-library/wikidata.js';

test('Wikidata lookup matches by TMDb id and normalizes metric height and weight', async () => {
  let requested;
  const stats = await wikidataPhysicalStats('42', async (url, options) => {
    requested = { url: new URL(url), options };
    return { ok: true, json: async () => ({ results: { bindings: [{
      person: { value: 'http://www.wikidata.org/entity/Q123' },
      height: { value: '1.73', unit: { value: 'http://www.wikidata.org/entity/Q11573' } },
      mass: { value: '62.4', unit: { value: 'http://www.wikidata.org/entity/Q11570' } },
    }] } }) };
  });
  assert.match(requested.url.searchParams.get('query'), /wdt:P4985 "42"/);
  assert.equal(requested.options.redirect, 'error');
  assert.deepEqual(stats, { heightCm: 173, weightKg: 62.4, source: 'https://www.wikidata.org/entity/Q123' });
});

test('Wikidata lookup ignores unexpected units and quietly handles unavailable service', async () => {
  const stats = await wikidataPhysicalStats('42', async () => ({
    ok: true, json: async () => ({ results: { bindings: [{
      person: { value: 'http://www.wikidata.org/entity/Q123' },
      height: { value: '173', unit: { value: 'http://www.wikidata.org/entity/Q174728' } },
    }] } }),
  }));
  assert.equal(stats, null);
  assert.equal(await wikidataPhysicalStats('../42', async () => { throw new Error('must not fetch'); }), null);
  assert.equal(await wikidataPhysicalStats('42', async () => { throw new Error('offline'); }), null);
});
