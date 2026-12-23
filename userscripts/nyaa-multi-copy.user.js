// ==UserScript==
// @name        Nyaa Multi-Copy
// @namespace   nyaa-multi-copy
// @version     1.2.3
// @description Select torrents and copy their magnet links (newline-joined) to the clipboard in one click on nyaa.si list pages.
// @match       https://nyaa.si/*
// @updateURL    https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/nyaa-multi-copy.user.js
// @downloadURL  https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/nyaa-multi-copy.user.js
// @grant       GM_setClipboard
// @run-at      document-end
// ==/UserScript==
(function () {
  'use strict';
  if (document.getElementById('nyaa-mc-copy')) return;
  var tableStates = [], checkedTotal = 0;
  var restoreTimer = null, rebuildTimer = null, copying = false;
  var copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.id = 'nyaa-mc-copy';
  copyBtn.className = 'btn btn-link btn-xs';
  copyBtn.style.minWidth = '24px';
  copyBtn.style.minHeight = '24px';
  copyBtn.setAttribute('aria-describedby', 'nyaa-mc-status');
  var statusEl = document.createElement('div');
  statusEl.id = 'nyaa-mc-status';
  statusEl.className = 'sr-only';
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');
  statusEl.setAttribute('aria-atomic', 'true');
  function stopEvent(e) { e.stopPropagation(); }
  function setText(el, text) { if (el.textContent !== text) el.textContent = text; }
  function byPos(a, b) {
    if (a === b) return 0;
    var p = a.compareDocumentPosition(b);
    if (p & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (p & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  }
  function ensureStatus() {
    if (statusEl.parentNode && statusEl.isConnected) return;
    if (!copyBtn.parentNode) return;
    copyBtn.parentNode.insertBefore(statusEl, copyBtn.nextSibling);
  }
  function placeCopyButton(table, headRow, headCell) {
    if (copyBtn.parentNode && copyBtn.isConnected) { ensureStatus(); return; }
    if (headRow) {
      var host = headRow.querySelector('th.hdr-name') || headCell ||
        headRow.querySelector('th') || headRow;
      host.appendChild(copyBtn);
    } else if (table && table.parentNode) {
      table.parentNode.insertBefore(copyBtn, table);
    } else if (document.body) {
      document.body.appendChild(copyBtn);
    }
    ensureStatus();
  }
  function canonicalMagnet(tr) {
    var anchors = tr.querySelectorAll('a[href]');
    for (var i = 0; i < anchors.length; i++) {
      var href = (anchors[i].getAttribute('href') || '').trim();
      if (/^magnet:/i.test(href)) return href;
    }
    return null;
  }
  function isValidMagnet(magnet) {
    if (!magnet || typeof magnet !== 'string') return false;
    var value = magnet.trim();
    if (!value || value.length > 4096) return false;
    if (!/^magnet:/i.test(value)) return false;
    if (/[\s\u0000-\u001F\u007F-\u009F]/.test(value)) return false;
    return true;
  }
  function validMagnetOf(tr) {
    var m = canonicalMagnet(tr);
    return isValidMagnet(m) ? m.trim() : null;
  }
  function torrentName(tr) {
    var a = tr.querySelector('td.hdr-name a') || tr.querySelector('a[href*="/view/"]') ||
      tr.querySelector('a.torrent-name');
    if (!a) {
      var links = tr.querySelectorAll('a[href]');
      for (var i = 0; i < links.length; i++) {
        var href = (links[i].getAttribute('href') || '').trim();
        if (href && !/^magnet:/i.test(href)) { a = links[i]; break; }
      }
    }
    if (!a) return '';
    return (a.getAttribute('title') || a.textContent || '').trim()
      .replace(/\s+/g, ' ').slice(0, 120);
  }
  function getTableState(table) {
    for (var i = 0; i < tableStates.length; i++) {
      if (tableStates[i].table === table) return tableStates[i];
    }
    var ts = { table: table, records: [], checked: 0, master: null };
    tableStates.push(ts);
    return ts;
  }
  function forgetRecord(rec) {
    if (rec.tr._nyaaMcRecord === rec) delete rec.tr._nyaaMcRecord;
    if (rec.cb._nyaaMcRecord === rec) delete rec.cb._nyaaMcRecord;
  }
  function dropState(ts) {
    checkedTotal -= ts.checked;
    for (var r = 0; r < ts.records.length; r++) forgetRecord(ts.records[r]);
  }
  function pruneDisconnected() {
    for (var i = tableStates.length - 1; i >= 0; i--) {
      var ts = tableStates[i];
      if (!ts.table.isConnected) {
        dropState(ts);
        tableStates.splice(i, 1);
        continue;
      }
      for (var j = ts.records.length - 1; j >= 0; j--) {
        var rec = ts.records[j];
        if (!rec.tr.isConnected || !rec.tr.contains(rec.cb)) {
          if (rec.checked) { ts.checked--; checkedTotal--; }
          forgetRecord(rec);
          ts.records.splice(j, 1);
        }
      }
      if (ts.master && !ts.master.isConnected) ts.master = null;
      if (ts.checked < 0) ts.checked = 0;
    }
    if (checkedTotal < 0) checkedTotal = 0;
  }
  function syncMaster(ts) {
    if (!ts.master) return;
    ts.master.checked = ts.records.length > 0 && ts.checked === ts.records.length;
    ts.master.indeterminate = ts.checked > 0 && ts.checked < ts.records.length;
  }
  function update() {
    copyBtn.disabled = checkedTotal === 0;
    for (var i = 0; i < tableStates.length; i++) syncMaster(tableStates[i]);
    if (restoreTimer) return;
    setText(copyBtn, 'Copy magnets (' + checkedTotal + ')');
    setText(statusEl, checkedTotal === 0 ? 'No torrents selected' :
      checkedTotal + (checkedTotal === 1 ? ' torrent selected' : ' torrents selected'));
  }
  function selectedMagnets() {
    pruneDisconnected();
    var lines = [];
    for (var i = 0; i < tableStates.length; i++) {
      var ts = tableStates[i];
      for (var j = 0; j < ts.records.length; j++) {
        var rec = ts.records[j];
        var live = !!rec.cb.checked;
        if (live !== rec.checked) {
          rec.checked = live;
          var delta = live ? 1 : -1;
          ts.checked += delta;
          checkedTotal += delta;
        }
        if (!rec.checked) continue;
        var magnet = validMagnetOf(rec.tr);
        if (!magnet) {
          rec.cb.checked = false;
          rec.checked = false;
          ts.checked--;
          checkedTotal--;
          continue;
        }
        rec.magnet = magnet;
        lines.push(magnet);
      }
      if (ts.checked < 0) ts.checked = 0;
    }
    if (checkedTotal < 0) checkedTotal = 0;
    return lines;
  }
  function setTableAll(ts, on) {
    var delta = 0;
    for (var i = 0; i < ts.records.length; i++) {
      var rec = ts.records[i];
      if (rec.cb.checked !== on) {
        rec.cb.checked = on;
        rec.checked = on;
        delta += on ? 1 : -1;
      }
    }
    ts.checked += delta;
    checkedTotal += delta;
  }
  // Called once when a checkbox is created; rebuilds skip existing
  // records via _nyaaMcRecord so listeners never attach twice.
  function attachRowCheckbox(cb) {
    cb.addEventListener('click', stopEvent);
    cb.addEventListener('change', function (e) {
      e.stopPropagation();
      var rec = cb._nyaaMcRecord;
      if (!rec || rec.checked === cb.checked) return;
      var delta = cb.checked ? 1 : -1;
      rec.checked = cb.checked;
      rec.ts.checked += delta;
      checkedTotal += delta;
      update();
    });
  }
  function buildTable(table) {
    var ts = getTableState(table);
    var headRow = table.querySelector('thead tr');
    if (!headRow) {
      var firstRow = table.querySelector('tr');
      if (firstRow && firstRow.querySelector('th')) headRow = firstRow;
    }
    var headCell = null;
    if (headRow && !ts.master) {
      var orphanMaster = table.getElementsByClassName('nyaa-mc-all')[0];
      if (orphanMaster) {
        var orphanHead = orphanMaster.parentNode;
        if (orphanHead && orphanHead.tagName === 'TH' && orphanHead.parentNode) {
          orphanHead.parentNode.removeChild(orphanHead);
        }
      }
      headCell = document.createElement('th');
      headCell.className = 'text-center';
      headCell.addEventListener('click', stopEvent);
      var master = document.createElement('input');
      master.type = 'checkbox';
      master.className = 'nyaa-mc-all center-block';
      master.style.minWidth = '24px';
      master.style.minHeight = '24px';
      master.title = 'Select all';
      master.setAttribute('aria-label', 'Select all torrents in this table');
      if (!document.getElementById('nyaa-mc-selectall')) master.id = 'nyaa-mc-selectall';
      master.addEventListener('click', function (e) {
        e.stopPropagation();
        var target = !(ts.records.length > 0 && ts.checked === ts.records.length);
        setTableAll(ts, target);
        update();
      });
      headCell.appendChild(master);
      headRow.appendChild(headCell);
      ts.master = master;
    }
    placeCopyButton(table, headRow, headCell);
    var rows = table.querySelectorAll('tbody tr');
    if (!rows.length) rows = table.querySelectorAll('tr');
    for (var i = 0; i < rows.length; i++) {
      var tr = rows[i];
      if (tr === headRow) continue;
      var existing = tr._nyaaMcRecord;
      if (existing && existing.ts === ts && ts.records.indexOf(existing) !== -1) continue;
      var orphan = tr.getElementsByClassName('nyaa-mc-cb')[0];
      if (orphan) {
        var orphanCell = orphan.parentNode;
        if (orphanCell && orphanCell.tagName === 'TD' && orphanCell.parentNode) {
          orphanCell.parentNode.removeChild(orphanCell);
        } else if (orphan.parentNode) {
          orphan.parentNode.removeChild(orphan);
        }
      }
      var magnet = validMagnetOf(tr);
      if (!magnet) continue;
      var td = document.createElement('td');
      td.className = 'text-center';
      td.addEventListener('click', stopEvent);
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'nyaa-mc-cb center-block';
      cb.style.minWidth = '24px';
      cb.style.minHeight = '24px';
      cb.title = 'Select';
      var name = torrentName(tr);
      cb.setAttribute('aria-label', name ? 'Select ' + name : 'Select torrent');
      attachRowCheckbox(cb);
      td.appendChild(cb);
      tr.appendChild(td);
      var rec = { tr: tr, cb: cb, magnet: magnet, checked: false, ts: ts };
      tr._nyaaMcRecord = rec;
      cb._nyaaMcRecord = rec;
      ts.records.push(rec);
    }
    if (ts.records.length > 1) {
      ts.records.sort(function (a, b) { return byPos(a.tr, b.tr); });
    }
  }
  function buildAll() {
    pruneDisconnected();
    var found = document.querySelectorAll('table.torrent-list');
    var foundTables = [];
    for (var i = 0; i < found.length; i++) foundTables.push(found[i]);
    for (var j = tableStates.length - 1; j >= 0; j--) {
      if (foundTables.indexOf(tableStates[j].table) === -1) {
        dropState(tableStates[j]);
        tableStates.splice(j, 1);
      }
    }
    if (checkedTotal < 0) checkedTotal = 0;
    for (var k = 0; k < foundTables.length; k++) buildTable(foundTables[k]);
    if (tableStates.length > 1) {
      tableStates.sort(function (a, b) { return byPos(a.table, b.table); });
    }
    if (!copyBtn.isConnected && foundTables.length) placeCopyButton(foundTables[0], null, null);
    ensureStatus();
    update();
  }
  function scheduleRebuild() {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(function () { rebuildTimer = null; buildAll(); }, 100);
  }
  // Clipboard fallback chain kept in order: navigator.clipboard, then
  // GM_setClipboard, then a temporary textarea with execCommand('copy').
  function copyText(text, onOk, onFail) {
    function viaTextarea() {
      return new Promise(function (resolve, reject) {
        var ta = null;
        try {
          ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.left = '-9999px';
          ta.style.top = '0';
          (document.body || document.documentElement).appendChild(ta);
          ta.select();
          var ok = document.execCommand('copy');
          if (ta.parentNode) ta.parentNode.removeChild(ta);
          if (ok) resolve(); else reject(new Error('Copy failed'));
        } catch (err) {
          if (ta && ta.parentNode) ta.parentNode.removeChild(ta);
          reject(err);
        }
      });
    }
    function viaGM() {
      return new Promise(function (resolve, reject) {
        if (typeof GM_setClipboard !== 'function') {
          reject(new Error('GM_setClipboard unavailable'));
          return;
        }
        var result;
        try { result = GM_setClipboard(text, 'text'); } catch (err) { reject(err); return; }
        if (result && typeof result.then === 'function') {
          result.then(function () { resolve(); }, function (err) { reject(err); });
        } else { resolve(); }
      });
    }
    var navPromise;
    try {
      var nav = navigator.clipboard;
      navPromise = nav && typeof nav.writeText === 'function'
        ? nav.writeText(text)
        : Promise.reject(new Error('Clipboard API unavailable'));
    } catch (err) { navPromise = Promise.reject(err); }
    if (!navPromise || typeof navPromise.then !== 'function') {
      navPromise = Promise.reject(new Error('Clipboard API unconfirmed'));
    }
    navPromise.then(function () {}, viaGM)
      .then(function () {}, viaTextarea)
      .then(function () { onOk(); }, function () { onFail(); });
  }
  function flash(text, ms) {
    if (restoreTimer) clearTimeout(restoreTimer);
    setText(copyBtn, text);
    setText(statusEl, text);
    restoreTimer = setTimeout(function () { restoreTimer = null; update(); }, ms);
  }
  copyBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    if (copying) return;
    pruneDisconnected();
    var lines = selectedMagnets();
    update();
    if (lines.length === 0) return;
    copying = true;
    copyText(lines.join('\n'), function () {
      copying = false;
      flash('Copied ' + lines.length, 1200);
    }, function () {
      copying = false;
      flash('Copy failed', 1800);
    });
  });
  // Only torrent-list tables matter; other page mutations must not
  // trigger a full prune plus rebuild.
  function relevantNode(n) {
    if (!n || n.nodeType !== 1) return false;
    if (n.tagName === 'TABLE') {
      try { if (typeof n.matches === 'function' && n.matches('table.torrent-list')) return true; }
      catch (e) {}
    }
    try {
      if (typeof n.closest === 'function' && n.closest('table.torrent-list')) return true;
      if (n.children && n.children.length && typeof n.querySelector === 'function' &&
          n.querySelector('table.torrent-list')) return true;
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
          if (relevantNode(list[j])) { scheduleRebuild(); return; }
        }
      }
    }
  }
  var root = document.body || document.documentElement;
  if (root && typeof MutationObserver === 'function') {
    var observer = new MutationObserver(onMutations);
    observer.observe(root, { childList: true, subtree: true });
  }
  buildAll();
})();
