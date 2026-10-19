// ==UserScript==
// @name        Nyaa Magnet Multi-Copy
// @namespace   nyaa-magnet-multicopy
// @version     1.0.0
// @description Select torrents and copy their magnet links (newline-joined) to the clipboard in one click on nyaa.si list pages.
// @match       https://nyaa.si/*
// @grant       GM_setClipboard
// @run-at      document-end
// ==/UserScript==
// Adds a checkbox column and a "Copy magnets" button to nyaa.si list pages.
// Vanilla JS, no dependencies, nothing exposed globally, no console output.
(function () {
    'use strict';

    // One-time init guard: if our bar is already present, do nothing.
    if (document.getElementById('nyaa-mc-bar')) { return; }
    // Guard: act only when a populated torrent list exists.
    var tables = [];
    var found = document.querySelectorAll('table.torrent-list');
    for (var t = 0; t < found.length; t++) {
        if (found[t].querySelector('tbody tr')) { tables.push(found[t]); }
    }
    if (tables.length === 0) { return; }

    var container = document.querySelector('div.container');
    if (!container) { return; }

    var style = document.createElement('style');
    style.textContent = '.nyaa-mc-cell{text-align:center;width:28px}#nyaa-mc-bar{margin-bottom:8px}';
    document.head.appendChild(style);

    var records = [];          // { tr, cb } for every selectable row, in DOM order
    var masters = [];          // select-all checkboxes, one per table
    var copyBtn = null;
    var restoreTimer = null;

    function stopEvent(e) { e.stopPropagation(); }
    function magnetAnchors(tr) { return tr.querySelectorAll('a[href^="magnet:"]'); }
    function selectedMagnets() {
        var lines = [];
        for (var i = 0; i < records.length; i++) {
            if (!records[i].cb.checked) { continue; }
            var anchors = magnetAnchors(records[i].tr);
            for (var j = 0; j < anchors.length; j++) { lines.push(anchors[j].href); }
        }
        return lines;
    }
    function checkedCount() {
        var n = 0;
        for (var i = 0; i < records.length; i++) {
            if (records[i].cb.checked) { n++; }
        }
        return n;
    }
    function setAll(on) {
        for (var i = 0; i < records.length; i++) { records[i].cb.checked = on; }
    }
    function update() {
        if (restoreTimer) { clearTimeout(restoreTimer); restoreTimer = null; }
        var n = selectedMagnets().length;
        copyBtn.textContent = 'Copy magnets (' + n + ')';
        copyBtn.disabled = n === 0;
        var checked = checkedCount();
        for (var i = 0; i < masters.length; i++) {
            masters[i].checked = checked > 0 && checked === records.length;
            masters[i].indeterminate = checked > 0 && checked < records.length;
        }
    }

    // Selection column: header cell plus one cell at the start of every row.
    for (var k = 0; k < tables.length; k++) {
        var table = tables[k];
        var headRow = table.querySelector('thead tr');
        if (headRow) {
            var th = document.createElement('th');
            th.className = 'nyaa-mc-cell';
            th.addEventListener('click', stopEvent);
            var master = document.createElement('input');
            master.type = 'checkbox';
            master.className = 'nyaa-mc-all';
            master.title = 'Select all';
            if (!document.getElementById('nyaa-mc-selectall')) {
                master.id = 'nyaa-mc-selectall';
            }
            // Own the toggle so the browser's indeterminate resolution never
            // decides: from nothing selected the click selects all, otherwise
            // it clears the selection.
            master.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                setAll(checkedCount() === 0);
                update();
                // A canceled mouse click makes the browser restore the box's
                // pre-click state; re-assert ours once it has done so.
                setTimeout(update, 0);
            });
            th.appendChild(master);
            headRow.insertBefore(th, headRow.firstChild);
            masters.push(master);
        }
        var rows = table.querySelectorAll('tbody tr');
        Array.prototype.forEach.call(rows, function (tr) {
            var td = document.createElement('td');
            td.className = 'nyaa-mc-cell';
            var cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.className = 'nyaa-mc-cb';
            cb.title = 'Select';
            cb.addEventListener('click', stopEvent);
            cb.addEventListener('change', function (e) {
                e.stopPropagation();
                update();
            });
            td.appendChild(cb);
            tr.insertBefore(td, tr.firstChild);
            records.push({ tr: tr, cb: cb });
        });
    }

    // Control bar: first child of the container, above the table.
    var bar = document.createElement('div');
    bar.id = 'nyaa-mc-bar';
    bar.className = 'text-right';
    copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.id = 'nyaa-mc-copy';
    copyBtn.className = 'btn btn-primary btn-sm';
    bar.appendChild(copyBtn);
    container.insertBefore(bar, container.firstChild);

    // One write of the whole batch, first route that works wins.
    function copyText(text, onOk, onFail) {
        function viaTextarea() {
            try {
                var ta = document.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                ta.style.top = '0';
                document.body.appendChild(ta);
                ta.select();
                var ok = false;
                try {
                    ok = document.execCommand('copy');
                } finally {
                    document.body.removeChild(ta);
                }
                if (ok) { onOk(); } else { onFail(); }
            } catch (err) {
                onFail();
            }
        }
        function viaNavigatorClipboard() {
            var nav = navigator.clipboard;
            if (nav && typeof nav.writeText === 'function') {
                try {
                    var p = nav.writeText(text);
                    if (p && typeof p.then === 'function') {
                        p.then(onOk, viaTextarea);
                        return;
                    }
                    onOk();
                    return;
                } catch (err) {
                    viaTextarea();
                    return;
                }
            }
            viaTextarea();
        }
        if (typeof GM_setClipboard === 'function') {
            try {
                GM_setClipboard(text, 'text');
                onOk();
                return;
            } catch (err) {
                viaNavigatorClipboard();
                return;
            }
        }
        viaNavigatorClipboard();
    }
    function flash(text, ms) {
        if (restoreTimer) { clearTimeout(restoreTimer); }
        copyBtn.textContent = text;
        restoreTimer = setTimeout(function () {
            restoreTimer = null;
            update();
        }, ms);
    }
    copyBtn.addEventListener('click', function () {
        var lines = selectedMagnets();
        if (lines.length === 0) { return; }
        copyText(lines.join('\n'), function () {
            flash('Copied ' + lines.length, 1200);
        }, function () {
            flash('Copy failed', 1800);
        });
    });

    update();
})();
