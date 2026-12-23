import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SCRIPTS, REPO_ROOT, readScriptSource } from './harness.mjs';

function parseHeader(code) {
  const m = code.match(/^\/\/ ==UserScript==\r?\n([\s\S]*?)\r?\n\/\/ ==\/UserScript==/);
  assert.ok(m, 'file must start with a ==UserScript== header block');
  const values = new Map();
  const grants = [];
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^\/\/\s*@(\S+)\s+(.*\S)\s*$/);
    if (!kv) continue;
    if (kv[1] === 'grant') grants.push(kv[2].trim());
    else if (!values.has(kv[1])) values.set(kv[1], kv[2].trim());
  }
  return { values, grants, body: code.slice(m[0].length) };
}

// Required keys are the keys every current header carries. @author
// and @license appear in no header, so they are not required here.
const REQUIRED = ['name', 'namespace', 'version', 'description', 'match', 'grant', 'run-at', 'updateURL', 'downloadURL'];

for (const s of SCRIPTS) {
  test(`metadata: ${s.id} header keys, version shape, grants cover GM_* used`, () => {
    const code = readScriptSource(s);
    assert.ok(code.trimStart().startsWith('// ==UserScript=='), `${s.id} must start with // ==UserScript==`);
    const { values, grants, body } = parseHeader(code);
    for (const key of REQUIRED) {
      assert.ok(values.has(key) || (key === 'grant' && grants.length > 0), `${s.id} header missing @${key}`);
    }
    assert.match(values.get('version'), /^\d+\.\d+\.\d+$/, `${s.id} @version must be X.Y.Z`);
    const used = new Set([...body.matchAll(/\bGM_[A-Za-z]+\b/g)].map((x) => x[0]));
    for (const name of used) {
      assert.ok(grants.includes(name), `${s.id} uses ${name} without an @grant`);
    }
    if (/\bunsafeWindow\b/.test(body)) {
      assert.ok(grants.includes('unsafeWindow'), `${s.id} uses unsafeWindow without an @grant`);
    }
  });

  test(`metadata: README version cell equals @version (${s.id})`, () => {
    const { values } = parseHeader(readScriptSource(s));
    const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
    const row = readme.split(/\r?\n/).find((l) => l.includes(`userscripts/${s.file}`));
    assert.ok(row, `README table row for ${s.file} not found`);
    const cells = row.split('|').map((c) => c.trim());
    assert.equal(cells[3], values.get('version'), `README version for ${s.id} must equal header @version`);
  });
}
