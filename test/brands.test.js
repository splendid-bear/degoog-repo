import test from 'node:test';
import assert from 'node:assert/strict';
import { brandIcon, brandClass } from '../plugins/media-library/brands.js';

const services = ['seerr', 'jellyfin', 'yamtrack', 'imdb', 'tmdb', 'rottenTomatoes', 'rottenTomatoesAudience', 'website'];

test('supported services have fixed, distinct decorative inline SVGs and classes', () => {
  const icons = services.map(brandIcon);
  assert.equal(new Set(icons).size, services.length);
  for (const service of services) {
    const svg = brandIcon(service);
    assert.equal(brandClass(service), `ml-brand-${service}`);
    assert.match(svg, /^<svg\s[^>]+>.+<\/svg>$/);
    const root = svg.slice(0, svg.indexOf('>'));
    for (const attribute of ['aria-hidden="true"', 'focusable="false"', 'class="ml-brand-icon"', 'viewBox="0 0 24 24"', 'xmlns="http://www.w3.org/2000/svg"']) {
      assert.ok(root.includes(attribute), `${service}: ${attribute}`);
    }
    assert.equal(brandIcon(service), svg);
  }
});

test('unknown, hostile and inherited keys produce no markup or class', () => {
  const hostile = { toString() { throw new Error('must not coerce inputs'); } };
  for (const value of [undefined, null, '', 'unknown', 'IMDb', 'TMDB', ' jellyfin', 'jellyfin ', '__proto__', 'prototype', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', '__defineGetter__', '<svg onload="alert(1)">', 'imdb" onclick="bad', 'website\n', 0, 1, true, false, NaN, {}, [], ['imdb'], new String('imdb'), Symbol('imdb'), hostile]) {
    assert.equal(brandIcon(value), '');
    assert.equal(brandClass(value), '');
  }
});

test('SVGs are self-contained, non-interactive and free of ID collisions', () => {
  for (const service of services) {
    const svg = brandIcon(service);
    assert.doesNotMatch(svg, /<(?:script|style|image|use|foreignObject|a|animate\w*|set|title|desc|defs|\w*gradient|filter|mask|clipPath)\b/i);
    assert.doesNotMatch(svg, /\s(?:on\w+|id|href|xlink:href|src|style|tabindex|role|aria-label|aria-labelledby)\s*=/i);
    assert.doesNotMatch(svg, /url\s*\(|javascript:|data:|@import|<!|<\?/i);
    assert.doesNotMatch(svg.replace('http://www.w3.org/2000/svg', ''), /https?:|\/\//i);
    const elements = [...svg.matchAll(/<\/?([A-Za-z][A-Za-z0-9]*)\b/g)].map((match) => match[1]);
    assert.ok(elements.every((tag) => ['svg', 'g', 'path', 'rect', 'circle', 'ellipse'].includes(tag)), service);
  }
});

test('brand treatments retain distinct static colors and recognizable geometry', () => {
  assert.match(brandIcon('imdb'), /<rect[^>]+fill="#f5c518"/);
  assert.match(brandIcon('imdb'), /<path fill="#000"/);
  assert.match(brandIcon('jellyfin'), /fill="#aa5cc3"/);
  assert.match(brandIcon('jellyfin'), /fill="#00a4dc"/);
  assert.match(brandIcon('rottenTomatoes'), /fill="#fa320a"/);
  assert.match(brandIcon('rottenTomatoes'), /fill="#198c35"/);
  assert.match(brandIcon('tmdb'), /<path fill="#01d5a5"/);
  assert.match(brandIcon('website'), /stroke="currentColor"/);
});
