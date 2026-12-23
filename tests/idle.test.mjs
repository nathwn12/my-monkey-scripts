import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCRIPTS, loadScript, activeTimers } from './harness.mjs';

// Exact allowlist of active interval delays at init. A new poll loop
// at any other delay fails here. Source lines are deliberately not
// asserted: parallel fix writers may shift lines.
for (const s of SCRIPTS) {
  test(`idle: ${s.id} active intervals at init match allowlist`, () => {
    const r = loadScript(s.rel, { url: s.url });
    assert.equal(r.error, null, `${s.id} init error: ${r.error}`);
    const delays = activeTimers(r.reg, 'interval').map((t) => t.delay).sort((a, b) => a - b);
    assert.deepEqual(delays, [...s.idleIntervals].sort((a, b) => a - b));
  });
}
