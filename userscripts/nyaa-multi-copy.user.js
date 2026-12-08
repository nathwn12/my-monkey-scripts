// ==UserScript==
// @name        Nyaa Multi-Copy
// @namespace   nyaa-multi-copy
// @version     1.1.0
// @description Select torrents and copy their magnet links (newline-joined) to the clipboard in one click on nyaa.si list pages.
// @match       https://nyaa.si/*
// @updateURL    https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/nyaa-multi-copy.user.js
// @downloadURL  https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/nyaa-multi-copy.user.js
// @grant       GM_setClipboard
// @run-at      document-end
// ==/UserScript==
(function () {
    'use strict';

    if (document.getElementById('nyaa-mc-copy')) { return; }
    var tables = [];
    var found = document.querySelectorAll('table.torrent-list');
    for (var t = 0; t < found.length; t++) {
        if (found[t].querySelector('tbody tr')) { tables.push(found[t]); }
    }
    if (tables.length === 0) { return; }

    var records = [];          // { tr, cb } for every selectable row, in DOM order
    var masters = [];          // select-all checkboxes, one per table
    var copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.id = 'nyaa-mc-copy';
    copyBtn.className = 'btn btn-link btn-xs';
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

    for (var k = 0; k < tables.length; k++) {
        var table = tables[k];
        var headRow = table.querySelector('thead tr');
        if (headRow) {
            var th = document.createElement('th');
            th.className = 'text-center';
            th.addEventListener('click', stopEvent);
            var master = document.createElement('input');
            master.type = 'checkbox';
            master.className = 'nyaa-mc-all center-block';
            master.title = 'Select all';
            if (!document.getElementById('nyaa-mc-selectall')) {
                master.id = 'nyaa-mc-selectall';
            }
            master.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                setAll(checkedCount() === 0);
                update();
                setTimeout(update, 0);
            });
            th.appendChild(master);
            headRow.appendChild(th);
            masters.push(master);
            if (!copyBtn.parentNode) {
                var nameHead = headRow.querySelector('th.hdr-name');
                (nameHead || th).appendChild(copyBtn);
            }
        }
        var rows = table.querySelectorAll('tbody tr');
        Array.prototype.forEach.call(rows, function (tr) {
            var td = document.createElement('td');
            td.className = 'text-center';
            var cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.className = 'nyaa-mc-cb center-block';
            cb.title = 'Select';
            cb.addEventListener('click', stopEvent);
            cb.addEventListener('change', function (e) {
                e.stopPropagation();
                update();
            });
            td.appendChild(cb);
            tr.appendChild(td);
            records.push({ tr: tr, cb: cb });
        });
    }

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
