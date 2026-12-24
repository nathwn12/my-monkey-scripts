import assert from 'node:assert/strict';
import { gen, property } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/node';
import { readScriptSource, scriptById } from './harness.mjs';

function extractFn(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `npm source must define ${name}`);
  const next = source.indexOf('\n  function ', start + 1);
  assert.ok(next > start, `npm source must end ${name} before the next function`);
  return source.slice(start, next).trim();
}

const source = readScriptSource(scriptById('npm'));
const bundle = ['ymd', 'okEnd', 'validName', 'apiName'].map((n) => extractFn(source, n)).join('\n');
const { validName, apiName } = new Function(`${bundle}\nreturn { validName, apiName };`)();

const pieces = ['', '@', 'a', 'A', '1', '.', '..', '-', '_', '/', 'ab', 'a.b'];
const rawGen = gen.array(gen.constantFrom(...pieces), { minLength: 0, maxLength: 4 }).map((parts) => parts.join(''));
const structuredGen = gen
  .tuple(gen.constantFrom('@scope/', '@a/', ''), gen.constantFrom('a', 'ab', 'a.b', 'a-b', 'x1'))
  .map(([prefix, base]) => prefix + base);
const nameGen = gen.oneOf(structuredGen, rawGen);

propTest(
  'apiName is null exactly when validName is false',
  property(nameGen, (name) => {
    assert.equal(apiName(name) === null, !validName(name), `apiName null-iff-invalid for ${JSON.stringify(name)}`);
  }),
);

propTest(
  'apiName encodes the scope separator and contains no raw slash',
  property(nameGen, (name, cx) => {
    if (!validName(name)) { cx.assume(false); return; }
    cx.collect(name.startsWith('@') ? 'scoped' : 'unscoped');
    const encoded = apiName(name);
    assert.equal(encoded.includes('/'), false, `apiName must contain no raw slash for ${JSON.stringify(name)}`);
    if (name.startsWith('@')) {
      assert.ok(encoded.includes('%2F'), `scoped apiName must encode the separator for ${JSON.stringify(name)}`);
      assert.equal(decodeURIComponent(encoded.replace('%2F', '/')), name, `scoped apiName must round-trip for ${JSON.stringify(name)}`);
    } else {
      assert.equal(encoded, encodeURIComponent(name), `unscoped apiName must be URI-encoded for ${JSON.stringify(name)}`);
    }
  }),
);
