// Stage D: the offline file list is complete, and the app asks nothing of any other site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const walk = d => readdirSync(join(ROOT, d), { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const rel = p => relative(ROOT, join(ROOT, p)).split(sep).join('/');

const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
const shell = [...sw.match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);

test('every app file is in the service worker\'s offline list, and every listed file exists', () => {
  const app = ['index.html', 'manifest.json', ...['js', 'css', 'vendor', 'icons'].flatMap(walk).map(rel)]
    .filter(p => !/LICENSE|\.txt$/.test(p));
  assert.deepEqual([...shell].sort(), [...app].sort());
  for (const p of shell) assert.ok(existsSync(join(ROOT, p)), p);
});

test('no outside requests: the app code names no other site', () => {
  const files = ['index.html', 'sw.js', 'manifest.json', ...['js', 'css'].flatMap(walk).map(rel)];
  for (const f of files) {
    const txt = readFileSync(join(ROOT, f), 'utf8');
    assert.ok(!/https?:\/\//i.test(txt), `${f} has a web address`);
    assert.ok(!/\/\/[a-z0-9-]+\.[a-z]{2,}\//i.test(txt.replace(/\/\/[^\n]*$/gm, '')), `${f} has a protocol-relative address`);
  }
  const man = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
  for (const i of man.icons) assert.ok(shell.includes(i.src), i.src);
  assert.equal(man.start_url, './');
});
