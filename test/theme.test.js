import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../plugins/media-library/style.css', import.meta.url), 'utf8');
test('profile uses degoog theme tokens for paired surfaces and text', () => {
  assert.match(css, /--ml-surface:\s*var\(--bg-light,/);
  assert.match(css, /--ml-border:\s*var\(--border,/);
  assert.match(css, /color:\s*var\(--text-primary,/);
  assert.match(css, /--ml-accent:\s*var\(--text-link,/);
  assert.match(css, /--ml-button-bg:\s*var\(--primary,/);
  assert.doesNotMatch(css, /\bCanvas(?:Text)?\b/);
  assert.doesNotMatch(css, /prefers-color-scheme/);
});
test('compact fade and disclosure follow the same theme surface', () => {
  assert.match(css, /\.ml-compact-content::after\s*\{[^}]*var\(--ml-surface\)/);
  assert.match(css, /\.ml-expand-control\s*\{[^}]*background:\s*var\(--ml-surface\)/);
  assert.match(css, /\.ml-button:first-child\s*\{[^}]*background:\s*var\(--ml-button-bg\)/);
});
