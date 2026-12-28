'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const read = name => readFileSync(join(__dirname, '../src', name), 'utf8');
const expanded = read('expanded.css');

test('wide channel keeps slider markers below the sticky quota header', () => {
  assert.match(read('panel.css'), /\.dsh-qmp-channel-heading\s*\{[^}]*position:\s*sticky;[^}]*z-index:\s*[1-9]\d*;/);
  assert.match(expanded, /\.dsh-qmp-fold\s*\{[^}]*isolation:\s*isolate;/);
});

test('wide default label yields space to the slider on narrow rows', () => {
  assert.match(expanded, /\.dsh-qmp-model-effort\s*\{[^}]*grid-template-columns:\s*minmax\(0, 116px\) minmax\(60px, 1fr\) 28px;/);
});
