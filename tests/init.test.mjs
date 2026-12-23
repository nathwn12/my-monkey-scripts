import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { SCRIPTS, loadScript, readScriptSource } from './harness.mjs';

// Parse gate: in-process vm.Script compile (the harness choice stated
// in harness.mjs loadScript), then a real stub-DOM load at the mapped
// URL. No child_process, no wall-clock assertions.
for (const s of SCRIPTS) {
  test(`parse+init: ${s.id} compiles, loads, no console.error`, () => {
    const code = readScriptSource(s);
    assert.doesNotThrow(() => new vm.Script(code, { filename: s.rel }), `${s.id} must vm-compile`);
    const r = loadScript(s.rel, { url: s.url });
    assert.equal(r.error, null, `${s.id} init error: ${r.error}`);
    assert.deepEqual(r.reg.consoleCalls.filter((c) => c[0] === 'error'), [], `${s.id} must not console.error at init`);
  });
}
