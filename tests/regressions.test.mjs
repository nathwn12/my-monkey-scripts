import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScript, scriptById, drainTimers, fireListeners, makeFetchResponse, walkEl } from './harness.mjs';

// Wave-2 regression tests. Labels are honest about the surface used:
// "behavioral" tests drive the script's own exposed entry point
// (captured menu command, page handle, init path with a seeded
// subtree, document listener) inside the stub sandbox. Selector
// stubs seeded per-test are disclosed in the tooling report.

test('behavioral kick-confirm: reset menu command wipes nothing when confirm() is false', () => {
  const s = scriptById('kick');
  const r = loadScript(s.rel, { url: s.url });
  assert.equal(r.error, null, `kick init error: ${r.error}`);
  const cmd = r.menuCommands.find((c) => c.name.includes('Reset'));
  assert.ok(cmd, 'kick must register a Reset menu command');
  r.reg.gmCalls.length = 0;
  r.reg.confirmResult = false;
  cmd.fn();
  assert.ok(r.reg.confirmCalls >= 1, 'reset must ask confirm() before wiping');
  assert.deepEqual(r.reg.gmCalls.filter((c) => c.name === 'GM_setValue'), [], 'confirm() false must make no GM_setValue wipe calls');
});

test('behavioral kick-confirm: reset menu command wipes when confirm() is true', () => {
  const s = scriptById('kick');
  const r = loadScript(s.rel, { url: s.url });
  assert.equal(r.error, null, `kick init error: ${r.error}`);
  const cmd = r.menuCommands.find((c) => c.name.includes('Reset'));
  assert.ok(cmd, 'kick must register a Reset menu command');
  r.reg.gmCalls.length = 0;
  r.reg.confirmResult = true;
  cmd.fn();
  const wipedKeys = r.reg.gmCalls.filter((c) => c.name === 'GM_setValue').map((c) => c.key).sort();
  assert.deepEqual(wipedKeys, [
    'kick-optimizer.highestQuality', 'kick-optimizer.highestVolume',
    'kick-optimizer.muted', 'kick-optimizer.positions', 'kick-optimizer.quality',
    'kick-optimizer.speed', 'kick-optimizer.volume',
  ]);
  // gmStore values are created inside the vm realm, so deepEqual
  // against a host-realm {} fails on prototype identity. Assert the
  // wiped positions map is an empty object by keys instead.
  const wipedPositions = r.gmStore.get('kick-optimizer.positions');
  assert.equal(typeof wipedPositions, 'object');
  assert.equal(Object.keys(wipedPositions).length, 0);
});

test('behavioral ytm-continuation: token retained after failed prefetch, cleared after 200', async () => {
  const s = scriptById('ytm');
  const r = loadScript(s.rel, { url: s.url });
  assert.equal(r.error, null, `ytm init error: ${r.error}`);
  const handle = r.sandbox.__ytmOptimizer;
  assert.ok(handle, 'ytm must expose its page handle __ytmOptimizer');
  r.sandbox.ytcfg = { data_: { INNERTUBE_API_KEY: 'test-key', INNERTUBE_CONTEXT: { client: { clientName: 'WEB', clientVersion: '1' } } } };
  // Seed a pending continuation through the patched fetch (the same
  // storeResponse -> scheduleContinuationCapture path real traffic
  // uses), then drain the capture timeout from the timer registry.
  const token = 'A'.repeat(64);
  r.reg.fetchQueue.push(makeFetchResponse(JSON.stringify({ continuation: token }), 200));
  await r.sandbox.fetch('/youtubei/v1/browse?key=test', { method: 'POST', body: JSON.stringify({ browseId: 'FEtest' }) });
  drainTimers(r.reg, { types: ['timeout'], maxTicks: 10 });
  assert.equal(handle.hasPendingContinuation(), true, 'continuation token must be pending after capture');
  // Failed prefetch (HTTP 500): the token must survive for a retry.
  r.reg.fetchQueue.push(makeFetchResponse('{}', 500));
  await handle.prefetchContinuation();
  assert.equal(handle.hasPendingContinuation(), true, 'token must be retained after a failed prefetch');
  // Successful prefetch (HTTP 200): a fetch must happen and the
  // token must be cleared.
  const before = r.reg.fetchCalls.length;
  r.reg.fetchQueue.push(makeFetchResponse('{}', 200));
  await handle.prefetchContinuation();
  assert.ok(r.reg.fetchCalls.length > before, 'retry after failure must fetch again');
  assert.equal(handle.hasPendingContinuation(), false, 'token must be cleared after a successful prefetch');
});

test('behavioral npm-panels: cloned panels drop button semantics, number is aria-live polite', () => {
  const s = scriptById('npm');
  let asideRef = null;
  const r = loadScript(s.rel, {
    url: s.url,
    seed({ document, El, bodyEl }) {
      const aside = new El('aside');
      const weekly = new El('div');
      weekly.setAttribute('role', 'button');
      weekly.setAttribute('tabindex', '0');
      weekly.setAttribute('aria-label', 'Showing weekly downloads');
      const heading = new El('span');
      heading.textContent = 'Weekly Downloads';
      const number = new El('span');
      number.textContent = '1,234';
      weekly.appendChild(heading);
      weekly.appendChild(number);
      aside.appendChild(weekly);
      bodyEl.appendChild(aside);
      asideRef = aside;
      // sidebar() asks for 'aside' after the long selector misses.
      document.querySelector = (sel) => (sel === 'aside' ? aside : null);
    },
  });
  assert.equal(r.error, null, `npm init error: ${r.error}`);
  assert.ok(asideRef, 'seed must run');
  const panels = walkEl(asideRef).filter((el) => el.getAttribute && el.getAttribute('data-npm-download-stats'));
  assert.equal(panels.length, 2, 'init path must insert last-month and lifetime panels');
  const labels = [];
  for (const panel of panels) {
    const subtree = walkEl(panel);
    for (const node of subtree) {
      assert.equal(node.getAttribute('role'), null, 'cloned panel subtree must have no role');
      assert.equal(node.getAttribute('tabindex'), null, 'cloned panel subtree must have no tabindex');
    }
    const numberNode = subtree.find((el) => el.children.length === 0 && el.textContent === '…');
    assert.ok(numberNode, 'panel must have a number node');
    assert.equal(numberNode.getAttribute('aria-live'), 'polite', 'number node must be an aria-live polite region');
    const headingNode = subtree.find((el) => el.children.length === 0 && /Downloads$/.test(el.textContent || ''));
    assert.ok(headingNode, 'panel label heading must be kept');
    labels.push(headingNode.textContent);
  }
  assert.deepEqual(labels.sort(), ['Last Month Downloads', 'Lifetime Downloads']);
});

test('behavioral nyaa-targets: created button and checkboxes are 24px targets with labels', () => {
  const s = scriptById('nyaa');
  let bodyRef = null;
  const r = loadScript(s.rel, {
    url: s.url,
    seed({ document, El, bodyEl }) {
      bodyRef = bodyEl;
      const table = new El('table');
      const thead = new El('thead');
      const headRow = new El('tr');
      headRow.appendChild(new El('th'));
      thead.appendChild(headRow);
      const tbody = new El('tbody');
      const rows = [];
      for (let i = 1; i <= 2; i++) {
        const tr = new El('tr');
        const td = new El('td');
        const view = new El('a');
        view.setAttribute('href', `/view/${i}`);
        view.setAttribute('title', `Test Torrent ${i}`);
        view.textContent = `Test Torrent ${i}`;
        const magnet = new El('a');
        magnet.setAttribute('href', `magnet:?xt=urn:btih:ABC${i}`);
        magnet.textContent = 'Magnet';
        td.appendChild(view);
        td.appendChild(magnet);
        tr.appendChild(td);
        tbody.appendChild(tr);
        rows.push(tr);
        tr.querySelectorAll = (sel) => (sel === 'a[href]' ? [view, magnet] : []);
        tr.querySelector = () => view;
      }
      table.appendChild(thead);
      table.appendChild(tbody);
      bodyEl.appendChild(table);
      headRow.querySelector = () => null;
      table.querySelector = (sel) => (sel === 'thead tr' ? headRow : null);
      table.querySelectorAll = (sel) => (sel === 'tbody tr' || sel === 'tr' ? rows : []);
      document.querySelectorAll = (sel) => (sel === 'table.torrent-list' ? [table] : []);
    },
  });
  assert.equal(r.error, null, `nyaa init error: ${r.error}`);
  const all = walkEl(bodyRef);
  const button = all.find((el) => el.tagName === 'BUTTON');
  const inputs = all.filter((el) => el.tagName === 'INPUT');
  assert.ok(button, 'nyaa init must create the copy button');
  assert.ok(inputs.length >= 2, 'nyaa init must create master and row checkboxes');
  for (const target of [button, ...inputs]) {
    assert.equal(target.style.minWidth, '24px', `${target.tagName} must have minWidth 24px`);
    assert.equal(target.style.minHeight, '24px', `${target.tagName} must have minHeight 24px`);
  }
  for (const input of inputs) {
    assert.ok(input.getAttribute('aria-label'), 'checkbox must keep an aria-label');
  }
  assert.equal(button.getAttribute('aria-describedby'), 'nyaa-mc-status', 'copy button must keep aria-describedby');
});

test('behavioral tiktok-retry: style installs after late head, and retry re-arms after exhaustion', () => {
  const s = scriptById('tiktok');
  const r = loadScript(s.rel, { url: s.url, headNull: true });
  assert.equal(r.error, null, `tiktok init error: ${r.error}`);
  assert.equal(r.sandbox.document.head, null);
  const addStyleCalls = () => r.reg.gmCalls.filter((c) => c.name === 'GM_addStyle').length;
  assert.equal(addStyleCalls(), 0, 'no GM_addStyle while head is missing');
  const drained = drainTimers(r.reg, { types: ['interval'], maxTicks: 100 });
  assert.equal(drained, 100, 'bounded drain must run the retry interval 100 ticks');
  assert.equal(addStyleCalls(), 0, 'still no GM_addStyle after 100 failed retries');
  // Head appears; the visibilitychange path calls ensureStyle again.
  r.sandbox.document.head = r.reg.headEl;
  const fired = fireListeners(r.reg, 'document', 'visibilitychange');
  assert.equal(fired.error, null, `visibilitychange handler threw: ${fired.error || ''}`);
  assert.equal(addStyleCalls(), 1, 'GM_addStyle must be called exactly once after head appears');
  fireListeners(r.reg, 'document', 'visibilitychange');
  assert.equal(addStyleCalls(), 1, 'a second ensureStyle must not reinstall the style');
  // Re-arm proof (the actual bug): drop the installed style, lose
  // head again, and require scheduleStyleRetry to arm a fresh
  // interval instead of hitting a permanently spent flag.
  r.reg.styleEls[r.reg.styleEls.length - 1].isConnected = false;
  r.sandbox.document.head = null;
  const timersBefore = r.reg.timers.length;
  fireListeners(r.reg, 'document', 'visibilitychange');
  const rearmed = r.reg.timers.slice(timersBefore).filter((t) => t.type === 'interval' && t.delay === 100);
  assert.equal(rearmed.length, 1, 'style retry must re-arm after the first retry budget is spent');
  r.sandbox.document.head = r.reg.headEl;
  drainTimers(r.reg, { types: ['interval'], maxTicks: 5 });
  assert.equal(addStyleCalls(), 2, 're-armed retry must install the style exactly once more');
});


