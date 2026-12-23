// ==UserScript==
// @name        NPM Stats
// @namespace   npm-download-stats
// @version     1.1.3
// @description Adds last-month and all-time download counts to npm package pages.
// @match       https://www.npmjs.com/package/*
// @grant       GM_xmlhttpRequest
// @grant       GM_getValue
// @grant       GM_setValue
// @connect     api.npmjs.org
// @run-at      document-end
// @updateURL   https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/npm-download-stats.user.js
// @downloadURL https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/npm-download-stats.user.js
// ==/UserScript==
(function () {
  'use strict';
  var API = 'https://api.npmjs.org/downloads/';
  var DAY = 86400000, WIN = 539, LM_TTL = 300000, LT_TTL = 86400000;
  var START = '2015-01-10';
  var FMT = new Intl.NumberFormat('en-US');
  var navGen = 0, loggedMiss = false, lastPath = null, currentPkg = null;
  var inFlight = new Map(), activeXhrs = new Set(), activeTimers = new Set();
  var cachedSidebar = null, cachedWeekly = null;
  var observer = null, observedTarget = null, debounceTimer = null;
  function cur(g) { return g === navGen; }
  function okCount(v) { return Number.isSafeInteger(v) && v >= 0; }
  function okStamp(v) {
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Date.now();
  }
  function ymd(d) { return d.toISOString().slice(0, 10); }
  function okEnd(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var p = s.split('-');
    return ymd(new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])))) === s;
  }
  function pkgName() {
    var m = /^\/package\/(@[^/]+\/[^/]+|[^/]+)/.exec(location.pathname || '');
    if (!m) return null;
    var n = m[1];
    try { n = decodeURIComponent(n); } catch (e) {}
    n = n.replace(/\/+$/, '');
    return n || null;
  }
  function validName(n) {
    return typeof n === 'string' && !!n && n.length <= 214 && n.indexOf('..') === -1 &&
      /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(n);
  }
  function apiName(n) {
    if (!validName(n)) return null;
    return n.split('/').map(encodeURIComponent).join('%2F');
  }
  function gmGet(k) { try { return GM_getValue(k, null); } catch (e) { return null; } }
  function gmSet(k, v) {
    try { GM_setValue(k, v); return true; } catch (e) { return false; }
  }
  // Shared cache reader for month, lifetime, and chunk entries.
  // Unparseable JSON is cleared to '' as before; stored shapes stay compatible.
  function readEntry(key) {
    var raw = gmGet(key);
    if (typeof raw !== 'string' || raw === '') return null;
    var e;
    try { e = JSON.parse(raw); } catch (err) { gmSet(key, ''); return null; }
    if (!e || typeof e !== 'object' || !okStamp(e.date) || !okCount(e.count)) return null;
    return e;
  }
  function cacheKey(kind, name) { return 'npm-download-stats.' + kind + '.' + name; }
  function readCached(kind, name, ttl) {
    var e = readEntry(cacheKey(kind, name));
    if (!e) return null;
    if (kind === 'lifetime' && !okEnd(e.end)) return null;
    return {
      count: e.count, date: e.date,
      end: typeof e.end === 'string' ? e.end : null,
      stale: Date.now() - e.date > ttl
    };
  }
  function writeCached(kind, name, count, endStr) {
    if (!okCount(count)) return false;
    var e = { date: Date.now(), count: count };
    if (typeof endStr === 'string') e.end = endStr;
    return gmSet(cacheKey(kind, name), JSON.stringify(e));
  }
  function chunkKey(name, from, to, end) {
    return 'npm-download-stats.chunk.' + name + '.' + from + ':' + to +
      (from <= end && end <= to ? '@' + end : '');
  }
  function readChunk(name, from, to, end) {
    var e = readEntry(chunkKey(name, from, to, end));
    if (!e || e.from !== from || e.to !== to) return null;
    if (from <= end && end <= to && e.end !== end) return null;
    return e.count;
  }
  function writeChunk(name, from, to, end, count) {
    if (!okCount(count)) return false;
    return gmSet(chunkKey(name, from, to, end), JSON.stringify({
      date: Date.now(), count: count, from: from, to: to, end: end
    }));
  }
  function later(fn, ms) {
    var id = setTimeout(function () { activeTimers.delete(id); fn(); }, ms);
    activeTimers.add(id);
    return id;
  }
  function abortAll() {
    inFlight.clear();
    activeTimers.forEach(function (id) { try { clearTimeout(id); } catch (e) {} });
    activeTimers.clear();
    var list = Array.from(activeXhrs);
    activeXhrs.clear();
    list.forEach(function (x) { try { x.abort(); } catch (e) {} });
  }
  function retryAfterMs(r) {
    try {
      if (!r) return 0;
      var h = null;
      if (typeof r.getResponseHeader === 'function') {
        try { h = r.getResponseHeader('Retry-After'); } catch (e) { h = null; }
      }
      if (!h && typeof r.responseHeaders === 'string' && r.responseHeaders) {
        var m = /(?:^|[\r\n])retry-after\s*:\s*([^\r\n]+)/i.exec(r.responseHeaders);
        if (m) h = m[1];
      }
      if (!h) return 0;
      h = String(h).trim();
      if (/^\d+$/.test(h)) return Math.min(Number(h) * 1000, 30000);
      var t = Date.parse(h);
      return Number.isFinite(t) ? Math.max(0, Math.min(t - Date.now(), 30000)) : 0;
    } catch (e) { return 0; }
  }
  function fetchOnce(url, done) {
    var settled = false, xhr = null;
    function finish(v, retryable, wait) {
      if (settled) return;
      settled = true;
      if (xhr) activeXhrs.delete(xhr);
      try { done(v, retryable, wait || 0); } catch (e) {}
    }
    try {
      xhr = GM_xmlhttpRequest({
        method: 'GET', url: url, timeout: 45000,
        onload: function (r) {
          if (!r) { finish(null, true); return; }
          if (r.status && r.status !== 200) {
            var rt = r.status === 408 || r.status === 429 || r.status >= 500;
            finish(null, rt, rt ? retryAfterMs(r) : 0);
            return;
          }
          try { finish(JSON.parse(r.responseText), false); }
          catch (e) { finish(null, true); }
        },
        onerror: function () { finish(null, true); },
        ontimeout: function () { finish(null, true); },
        onabort: function () { finish(null, true); }
      });
    } catch (e) { finish(null, true); return null; }
    if (!settled && xhr && typeof xhr.abort === 'function') activeXhrs.add(xhr);
    return xhr;
  }
  function fetchRetry(url, g, done) {
    var backoff = [1000, 2000, 4000], attempt = 0;
    (function request() {
      if (!cur(g)) return;
      fetchOnce(url, function (data, retryable, wait) {
        if (!cur(g)) return;
        if (data !== null) { done(data, false); return; }
        if (!retryable || attempt >= backoff.length) { done(null, retryable); return; }
        var delay = Math.max(backoff[attempt] + Math.floor(Math.random() * 250), wait || 0);
        attempt += 1;
        later(request, delay);
      });
    })();
  }
  function dedupe(key, g, starter, done) {
    var ex = inFlight.get(key);
    if (ex && ex.gen === g) { ex.callbacks.push(done); return; }
    var entry = { gen: g, callbacks: [done] };
    inFlight.set(key, entry);
    starter(function (v, rt) {
      if (inFlight.get(key) === entry) inFlight.delete(key);
      entry.callbacks.slice().forEach(function (cb) {
        try { cb(v, rt); } catch (e) {}
      });
    });
  }
  function fetchMonth(name, g, done) {
    dedupe(name + '|lastMonth', g, function (finish) {
      var enc = apiName(name);
      if (!enc) { finish(null, false); return; }
      fetchRetry(API + 'point/last-month/' + enc, g, function (data) {
        if (!cur(g)) return;
        if (!data || !okCount(data.downloads)) { finish(null, true); return; }
        finish(data.downloads, false);
      });
    }, done);
  }
  // Sum a range response, checking every day string against its position.
  function chunkSum(data, from, to) {
    if (!data || !Array.isArray(data.downloads)) return null;
    var list = data.downloads;
    var f = ymd(from), t = ymd(to);
    var expect = Math.round((to - from) / DAY) + 1;
    if (expect < 1 || list.length !== expect) return null;
    if (typeof data.start === 'string' && data.start !== f) return null;
    if (typeof data.end === 'string' && data.end !== t) return null;
    var sum = 0;
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it || typeof it !== 'object') return null;
      if (it.day !== ymd(new Date(from.getTime() + i * DAY))) return null;
      if (!okCount(it.downloads)) return null;
      sum += it.downloads;
      if (!Number.isSafeInteger(sum)) return null;
    }
    return sum;
  }
  function fetchLifetime(name, endDate, g, done) {
    dedupe(name + '|lifetime', g, function (finish) {
      var enc = apiName(name);
      if (!enc) { finish(null, false); return; }
      var endStr = ymd(endDate), total = 0;
      var from = new Date(Date.UTC(2015, 0, 10));
      function complete(v, rt) { if (cur(g)) finish(v, rt); }
      function tryChunk(tries, cf, ct) {
        if (!cur(g)) return;
        var fs = ymd(cf), ts = ymd(ct);
        fetchRetry(API + 'range/' + fs + ':' + ts + '/' + enc, g, function (data, rt) {
          if (!cur(g)) return;
          if (data === null) { complete(null, rt); return; }
          var sub = chunkSum(data, cf, ct);
          if (sub === null) {
            if (tries < 2) {
              later(function () { tryChunk(tries + 1, cf, ct); }, 1000 * (tries + 1));
            } else { complete(null, true); }
            return;
          }
          writeChunk(name, fs, ts, endStr, sub);
          total += sub;
          if (!okCount(total)) { complete(null, true); return; }
          from = new Date(ct.getTime() + DAY);
          if (from > endDate) { complete(total, false); return; }
          later(step, 250);
        });
      }
      function step() {
        if (!cur(g)) return;
        if (from > endDate) { complete(total, false); return; }
        var ct = new Date(Math.min(from.getTime() + (WIN - 1) * DAY, endDate.getTime()));
        var cf = new Date(from.getTime());
        var hit = readChunk(name, ymd(cf), ymd(ct), endStr);
        if (hit !== null) {
          total += hit;
          if (!okCount(total)) { complete(null, true); return; }
          from = new Date(ct.getTime() + DAY);
          step();
          return;
        }
        tryChunk(0, cf, ct);
      }
      step();
    }, done);
  }
  function weeklyText(t) {
    var s = String(t || '').toLowerCase();
    return /weekly|woch|semain/.test(s) || (s.includes('download') && s.includes('week'));
  }
  function sidebar() {
    if (cachedSidebar && cachedSidebar.isConnected !== false) return cachedSidebar;
    var el = document.querySelector('aside[aria-label="Package sidebar"]') ||
      document.querySelector('aside');
    if (el) cachedSidebar = el;
    return el;
  }
  function logMiss() {
    if (loggedMiss) return;
    loggedMiss = true;
    try {
      console.warn('[npm-download-stats] Package page structure not recognised; stats panels not installed.');
    } catch (e) {}
  }
  function headingIn(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return null;
    var heads = root.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]');
    for (var i = 0; i < heads.length; i++) {
      var ht = heads[i].textContent || '';
      if (/download/i.test(ht) || weeklyText(ht)) return heads[i];
    }
    var all = root.querySelectorAll('*');
    for (var j = 0; j < all.length; j++) {
      if (all[j].children.length === 0 && weeklyText(all[j].textContent)) return all[j];
    }
    return null;
  }
  function numberIn(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return null;
    var all = root.querySelectorAll('*'), best = null, bestVal = -1;
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.children.length !== 0) continue;
      var text = (el.textContent || '').trim();
      if (!/^[0-9][0-9,]*$/.test(text)) continue;
      var v = Number(text.replace(/,/g, ''));
      if (Number.isFinite(v) && v > bestVal) { bestVal = v; best = el; }
    }
    return best;
  }
  function weeklyBlock() {
    if (cachedWeekly && cachedWeekly.isConnected !== false && cachedWeekly.parentNode) {
      return cachedWeekly;
    }
    var w = document.querySelector(
      'aside[aria-label="Package sidebar"] [role="button"][aria-label="Showing weekly downloads"]') ||
      document.querySelector('aside [role="button"][aria-label*="weekly" i]');
    if (w && w.parentNode) { cachedWeekly = w; return w; }
    var scope = sidebar() || document;
    var clicks = scope.querySelectorAll('button,[role="button"],a,[aria-label]');
    for (var i = 0; i < clicks.length; i++) {
      var label = clicks[i].getAttribute('aria-label') || clicks[i].textContent || '';
      if (weeklyText(label) && clicks[i].parentNode) { cachedWeekly = clicks[i]; return clicks[i]; }
    }
    var all = scope.querySelectorAll('*');
    for (var j = 0; j < all.length; j++) {
      var el = all[j];
      if (el.children.length !== 0 || !weeklyText(el.textContent)) continue;
      var node = el;
      for (var d = 0; d < 8 && node && node !== scope; d++) {
        node = node.parentElement;
        if (!node || node === scope) break;
        if (node.querySelectorAll('*').length > 80) break;
        if (numberIn(node)) { cachedWeekly = node; return node; }
      }
    }
    return null;
  }
  function makePanel(weekly, id, label, title) {
    var clone = weekly.cloneNode(true);
    var nodes = [clone];
    var desc = clone.querySelectorAll('*');
    for (var s = 0; s < desc.length; s++) nodes.push(desc[s]);
    nodes.forEach(function (n) {
      if (n !== clone) n.removeAttribute('id');
      n.removeAttribute('role');
      n.removeAttribute('tabindex');
      n.removeAttribute('aria-expanded');
      n.removeAttribute('aria-haspopup');
      if (n.attributes) {
        for (var u = n.attributes.length - 1; u >= 0; u--) {
          var an = n.attributes[u].name;
          if (an.length > 2 && an.slice(0, 2).toLowerCase() === 'on') n.removeAttribute(an);
        }
      }
    });
    clone.id = id;
    clone.setAttribute('data-npm-download-stats', id);
    clone.setAttribute('aria-label', label);
    if (title) clone.setAttribute('title', title);
    var heading = headingIn(clone);
    var number = numberIn(clone);
    if (!heading || !number || heading === number) return null;
    heading.textContent = label;
    number.textContent = '\u2026';
    number.setAttribute('aria-live', 'polite');
    return { root: clone, number: number, label: label };
  }
  function panelsExist() {
    return !!(document.getElementById('npm-extra-last-month') ||
      document.getElementById('npm-extra-lifetime'));
  }
  function setNum(panel, v) {
    if (panel && panel.number && okCount(v)) panel.number.textContent = FMT.format(v);
  }
  function setTitle(panel, t) {
    if (panel && panel.root && t) panel.root.setAttribute('title', t);
  }
  function hidePanel(panel) { if (panel && panel.root) panel.root.style.display = 'none'; }
  function showRetry(panel) {
    if (!panel || !panel.root) return;
    if (panel.number) panel.number.textContent = '\u2014';
    panel.root.setAttribute('title', panel.label + ' unavailable. Retry after navigation or reload.');
    panel.root.setAttribute('data-npm-download-stats-state', 'retryable');
  }
  // Show cached count first, then refresh when absent or stale.
  function fill(panel, cached, g, startFetch, onOk) {
    if (!panel) return;
    if (cached) setNum(panel, cached.count);
    if (cached && !cached.stale) return;
    startFetch(function (v, rt) {
      if (!cur(g)) return;
      if (v === null || !okCount(v)) {
        if (!cached) { if (rt) showRetry(panel); else hidePanel(panel); }
        return;
      }
      onOk(panel, v);
    });
  }
  function run() {
    if (panelsExist()) return false;
    var sb = sidebar();
    var weekly = weeklyBlock();
    if (!weekly || !weekly.parentNode) { if (sb) logMiss(); return false; }
    loggedMiss = false;
    var name = pkgName();
    if (!name || !validName(name)) { logMiss(); return false; }
    currentPkg = name;
    var g = navGen;
    var nowD = new Date();
    var end = new Date(Date.UTC(nowD.getUTCFullYear(), nowD.getUTCMonth(), nowD.getUTCDate() - 1));
    var endStr = ymd(end);
    var lm = makePanel(weekly, 'npm-extra-last-month', 'Last Month Downloads', null);
    var lt = makePanel(weekly, 'npm-extra-lifetime', 'Lifetime Downloads', START + ' to ' + endStr);
    var inserted = false;
    if (lm) { weekly.parentNode.insertBefore(lm.root, weekly.nextSibling); inserted = true; }
    if (lt) {
      var anchor = lm ? lm.root.nextSibling : weekly.nextSibling;
      weekly.parentNode.insertBefore(lt.root, anchor);
      inserted = true;
    }
    if (!inserted) { logMiss(); return false; }
    var cMonth = readCached('lastMonth', name, LM_TTL);
    if (lm && cMonth) {
      setTitle(lm, 'Last Month Downloads as of ' + ymd(new Date(cMonth.date)));
    }
    fill(lm, cMonth, g, function (cb) { fetchMonth(name, g, cb); }, function (p, v) {
      writeCached('lastMonth', name, v, null);
      setTitle(p, 'Last Month Downloads as of ' + ymd(new Date()));
      setNum(p, v);
    });
    var cLife = readCached('lifetime', name, LT_TTL);
    if (lt && cLife && okEnd(cLife.end)) setTitle(lt, START + ' to ' + cLife.end);
    fill(lt, cLife, g, function (cb) { fetchLifetime(name, end, g, cb); }, function (p, v) {
      writeCached('lifetime', name, v, endStr);
      setTitle(p, START + ' to ' + endStr);
      setNum(p, v);
    });
    return true;
  }
  function removeRows() {
    ['npm-extra-last-month', 'npm-extra-lifetime'].forEach(function (id) {
      var r = document.getElementById(id);
      if (r && r.parentNode) r.parentNode.removeChild(r);
    });
  }
  function stopObserver() {
    if (observer) {
      try { observer.disconnect(); } catch (e) {}
      observer = null;
    }
    observedTarget = null;
  }
  function armObserver() {
    stopObserver();
    var target = document.body || sidebar() || document.documentElement;
    if (!target) return;
    try {
      observer = new MutationObserver(onMutations);
      observer.observe(target, { childList: true, subtree: true, attributes: false });
      observedTarget = target;
    } catch (e) { observer = null; observedTarget = null; }
  }
  // Only sidebar subtree changes can reveal the weekly block; other
  // mutations (chat, ads, counters) must not trigger a rescrape.
  function relevantNode(n) {
    if (!n || n.nodeType !== 1) return false;
    if (cachedSidebar && (n === cachedSidebar || cachedSidebar.contains(n))) return true;
    if (n.tagName === 'ASIDE') return true;
    try {
      if (typeof n.closest === 'function' && n.closest('aside')) return true;
      if (typeof n.matches === 'function' && n.matches('[aria-label*="weekly" i]')) return true;
      if (n.children && n.children.length && typeof n.querySelector === 'function' &&
          (n.querySelector('aside') || n.querySelector('[aria-label*="weekly" i]'))) return true;
    } catch (e) {}
    return false;
  }
  function onMutations(records) {
    for (var i = 0; i < records.length; i++) {
      var lists = [records[i].addedNodes, records[i].removedNodes];
      for (var k = 0; k < lists.length; k++) {
        var list = lists[k];
        if (!list) continue;
        for (var j = 0; j < list.length; j++) {
          if (relevantNode(list[j])) { scheduleRunCheck(); return; }
        }
      }
    }
  }
  function scheduleRunCheck() {
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function () {
      debounceTimer = null;
      try { checkAndRun(); } catch (e) {}
    }, 100);
  }
  function beginNavigation(path, pkg) {
    navGen += 1;
    abortAll();
    removeRows();
    loggedMiss = false;
    lastPath = path;
    currentPkg = pkg;
    cachedSidebar = null;
    cachedWeekly = null;
    armObserver();
  }
  function checkAndRun() {
    var path = location.pathname || '';
    var pkg = pkgName();
    if (path !== lastPath || pkg !== currentPkg) beginNavigation(path, pkg);
    else if (!observer || !observedTarget ||
             (typeof observedTarget.isConnected === 'boolean' && !observedTarget.isConnected)) {
      armObserver();
    }
    if (panelsExist()) return;
    try { run(); } catch (e) {}
  }
  function onNavSignal() {
    var path = location.pathname || '';
    var pkg = pkgName();
    if (path !== lastPath || pkg !== currentPkg) beginNavigation(path, pkg);
    scheduleRunCheck();
  }
  try {
    ['pushState', 'replaceState'].forEach(function (m) {
      var orig = history[m];
      if (typeof orig === 'function') {
        history[m] = function () {
          var r = orig.apply(this, arguments);
          onNavSignal();
          return r;
        };
      }
    });
  } catch (e) {}
  try { window.addEventListener('popstate', onNavSignal); } catch (e) {}
  try { window.addEventListener('hashchange', onNavSignal); } catch (e) {}
  lastPath = location.pathname || '';
  currentPkg = pkgName();
  armObserver();
  checkAndRun();
})();
