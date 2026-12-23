import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCRIPTS, scriptById, readScriptSource } from './harness.mjs';

// Static GM storage snapshot: key patterns are asserted in source,
// because init only reads existing values (dynamic store is empty).
// Patterns per Vale audit: kick 8 fixed keys, ytm prefixed
// volume/muted/rate, npm lastMonth./lifetime./chunk. families,
// tiktok tiktok-assist.volume, nyaa none, GM_deleteValue absent.
function includesAll(code, needles, label) {
  for (const n of needles) assert.ok(code.includes(n), `${label} source must contain ${n}`);
}

test('storage snapshot (static): kick 8 fixed keys', () => {
  const code = readScriptSource(scriptById('kick'));
  includesAll(code, [
    "'kick-optimizer.positions'", "'kick-optimizer.volume'", "'kick-optimizer.muted'",
    "'kick-optimizer.speed'", "'kick-optimizer.quality'", "'kick-optimizer.highestQuality'",
    "'kick-optimizer.highestVolume'", "'kick-optimizer.migration123Done'",
  ], 'kick');
});

test('storage snapshot (static): ytm prefixed volume/muted/rate', () => {
  const code = readScriptSource(scriptById('ytm'));
  assert.ok(/STORE_PREFIX\s*=\s*'ytm-optimizer\.'/.test(code), 'ytm STORE_PREFIX must be ytm-optimizer.');
  assert.ok(code.includes('STORE_PREFIX + key'), 'ytm load/save must resolve keys through STORE_PREFIX');
  includesAll(code, ["KEY_VOLUME = 'volume'", "KEY_MUTED = 'muted'", "KEY_RATE = 'rate'"], 'ytm');
});

test('storage snapshot (static): npm lastMonth/lifetime/chunk families', () => {
  const code = readScriptSource(scriptById('npm'));
  includesAll(code, [
    "'npm-download-stats.' + kind",
    "'npm-download-stats.chunk.'",
    "readCached('lastMonth'",
    "readCached('lifetime'",
  ], 'npm');
});

test('storage snapshot (static): tiktok volume key, nyaa no GM storage', () => {
  assert.ok(readScriptSource(scriptById('tiktok')).includes("'tiktok-assist.volume'"), 'tiktok must store tiktok-assist.volume');
  const nyaa = readScriptSource(scriptById('nyaa'));
  assert.ok(!/\bGM_(getValue|setValue|deleteValue)\b/.test(nyaa), 'nyaa must not use GM storage');
});

test('storage snapshot (static): GM_deleteValue absent from all scripts', () => {
  for (const s of SCRIPTS) {
    assert.ok(!readScriptSource(s).includes('GM_deleteValue'), `${s.id} must not use GM_deleteValue`);
  }
});
