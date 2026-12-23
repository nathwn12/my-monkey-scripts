import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCRIPTS, loadScript, fireObservers, drainTimers, El } from './harness.mjs';

// Crash-guard only (honest scope): observer callbacks must tolerate
// 200 rounds of foreign DIV additions without throwing and without
// registering new timer work. The stub DOM returns no matches for
// document queries, so this proves callback entry tolerance for
// unrelated churn, not deep per-script scan work.
for (const s of SCRIPTS) {
  test(`flood crash-guard: ${s.id} tolerates 200 foreign DIV rounds`, () => {
    const r = loadScript(s.rel, { url: s.url });
    assert.equal(r.error, null, `${s.id} init error: ${r.error}`);
    const observing = r.reg.observers.filter((o) => o._observing).length;
    assert.ok(observing > 0, `${s.id} should have an observing MutationObserver at init`);
    const timersBefore = r.reg.timers.length;
    let calls = 0;
    let drained = 0;
    const errors = [];
    for (let iter = 0; iter < 200; iter++) {
      const nodes = Array.from({ length: 5 }, () => new El('div'));
      const res = fireObservers(r.reg, [{ addedNodes: nodes, removedNodes: [], type: 'childList' }]);
      calls += res.calls;
      errors.push(...res.errors);
      drained += drainTimers(r.reg, { types: ['timeout', 'raf'], maxTicks: 10 });
    }
    assert.equal(calls, 200 * observing);
    assert.deepEqual(errors, [], `${s.id} observer callback threw: ${errors[0] || ''}`);
    assert.deepEqual(r.reg.errors, [], `${s.id} drain error: ${r.reg.errors[0] || ''}`);
    assert.equal(drained, 0, `${s.id} flood must drain 0 timeout/RAF callbacks`);
    const registered = r.reg.timers.slice(timersBefore);
    assert.equal(registered.filter((t) => t.type === 'interval').length, 0, `${s.id} flood registered a new interval`);
    assert.equal(registered.filter((t) => t.type === 'timeout' || t.type === 'raf').length, 0, `${s.id} flood registered new timeout/RAF work`);
  });
}
