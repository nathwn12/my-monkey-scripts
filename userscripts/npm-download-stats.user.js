// ==UserScript==
// @name        NPM Stats
// @namespace   npm-download-stats
// @version     1.1.1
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
    var DAY = 86400000;
    var WINDOW_DAYS = 539;
    var LM_TTL = 300000;
    var LT_TTL = 86400000;
    var START = '2015-01-10';
    var FORMAT = new Intl.NumberFormat('en-US');

    var generation = 0;
    var inFlight = new Map();
    var activeXhrs = new Set();
    var activeTimers = new Set();
    var loggedMiss = false;
    var lastPath = null;
    var currentPackage = null;

    function isCurrent(gen) {
        return gen === generation;
    }

    function isValidCount(value) {
        return typeof value === 'number' && Number.isFinite(value) &&
            Number.isSafeInteger(value) && value >= 0;
    }

    function isValidTimestamp(value) {
        return typeof value === 'number' && Number.isFinite(value) &&
            value >= 0 && value <= Date.now();
    }

    function isValidEndString(value) {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) { return false; }
        var parts = value.split('-');
        var date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
        return ymd(date) === value;
    }

    function isValidPackageName(name) {
        if (typeof name !== 'string' || !name || name.length > 214) { return false; }
        if (name.indexOf('..') !== -1) { return false; }
        return /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name);
    }

    function gmGet(key) {
        try { return GM_getValue(key, null); } catch (e) { return null; }
    }

    function gmSet(key, value) {
        try { GM_setValue(key, value); return true; } catch (e) { return false; }
    }

    function ymd(date) {
        return date.getUTCFullYear() + '-' +
            ('0' + (date.getUTCMonth() + 1)).slice(-2) + '-' +
            ('0' + date.getUTCDate()).slice(-2);
    }

    function yesterdayUTC() {
        var now = new Date();
        return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
    }

    function packageName() {
        var match = /^\/package\/(\@[^\/]+\/[^\/]+|[^/]+)/.exec(location.pathname || '');
        if (!match) { return null; }
        var name = match[1];
        try { name = decodeURIComponent(name); } catch (e) {}
        name = name.replace(/\/+$/, '');
        return name || null;
    }

    function apiName(name) {
        if (!isValidPackageName(name)) { return null; }
        return name.split('/').map(function (segment) {
            return encodeURIComponent(segment);
        }).join('%2F');
    }

    function cacheKey(kind, name) {
        return 'npm-download-stats.' + kind + '.' + name;
    }

    function readCacheEntry(kind, name) {
        var key = cacheKey(kind, name);
        var raw = gmGet(key);
        if (raw === null || raw === undefined || raw === '') { return null; }
        if (typeof raw !== 'string') { return null; }
        var entry;
        try { entry = JSON.parse(raw); }
        catch (e) {
            gmSet(key, '');
            return null;
        }
        if (!entry || typeof entry !== 'object') { return null; }
        if (!isValidTimestamp(entry.date) || !isValidCount(entry.count)) { return null; }
        return {
            count: entry.count,
            date: entry.date,
            end: typeof entry.end === 'string' ? entry.end : null
        };
    }

    function readCacheStale(kind, name, ttl) {
        var entry = readCacheEntry(kind, name);
        if (!entry) { return null; }
        if (kind === 'lifetime' && !isValidEndString(entry.end)) { return null; }
        return {
            count: entry.count,
            date: entry.date,
            end: entry.end,
            stale: Date.now() - entry.date > ttl
        };
    }

    function writeCache(kind, name, count, endStr) {
        if (!isValidCount(count)) { return false; }
        var entry = { date: Date.now(), count: count };
        if (typeof endStr === 'string') { entry.end = endStr; }
        return gmSet(cacheKey(kind, name), JSON.stringify(entry));
    }

    function chunkKey(name, fromStr, toStr, endStr) {
        var tail = fromStr <= endStr && endStr <= toStr;
        return 'npm-download-stats.chunk.' + name + '.' + fromStr + ':' + toStr + (tail ? '@' + endStr : '');
    }

    function readChunkCache(name, fromStr, toStr, endStr) {
        var key = chunkKey(name, fromStr, toStr, endStr);
        var raw = gmGet(key);
        if (raw === null || raw === undefined || raw === '') { return null; }
        if (typeof raw !== 'string') { return null; }
        var entry;
        try { entry = JSON.parse(raw); }
        catch (e) {
            gmSet(key, '');
            return null;
        }
        if (!entry || typeof entry !== 'object') { return null; }
        if (!isValidTimestamp(entry.date) || !isValidCount(entry.count)) { return null; }
        if (entry.from !== fromStr || entry.to !== toStr) { return null; }
        if (fromStr <= endStr && endStr <= toStr && entry.end !== endStr) { return null; }
        return entry.count;
    }

    function writeChunkCache(name, fromStr, toStr, endStr, count) {
        if (!isValidCount(count)) { return false; }
        var entry = {
            date: Date.now(),
            count: count,
            from: fromStr,
            to: toStr,
            end: endStr
        };
        return gmSet(chunkKey(name, fromStr, toStr, endStr), JSON.stringify(entry));
    }

    function scheduleFetchTimer(fn, ms) {
        var id = setTimeout(function () {
            activeTimers.delete(id);
            fn();
        }, ms);
        activeTimers.add(id);
        return id;
    }

    function abortAllRequests() {
        inFlight.clear();
        activeTimers.forEach(function (id) {
            try { clearTimeout(id); } catch (e) {}
        });
        activeTimers.clear();
        var xhrs = [];
        activeXhrs.forEach(function (xhr) { xhrs.push(xhr); });
        activeXhrs.clear();
        xhrs.forEach(function (xhr) {
            try { xhr.abort(); } catch (e) {}
        });
    }

    function retryAfterMs(response) {
        try {
            if (!response) { return 0; }
            var header = null;
            if (typeof response.getResponseHeader === 'function') {
                try { header = response.getResponseHeader('Retry-After'); } catch (headerError) { header = null; }
            }
            if (!header && typeof response.responseHeaders === 'string' && response.responseHeaders) {
                var headerMatch = /(?:^|[\r\n])retry-after\s*:\s*([^\r\n]+)/i.exec(response.responseHeaders);
                if (headerMatch) { header = headerMatch[1]; }
            }
            if (!header) { return 0; }
            header = String(header).trim();
            if (/^\d+$/.test(header)) {
                return Math.min(Number(header) * 1000, 30000);
            }
            var when = Date.parse(header);
            if (Number.isFinite(when)) {
                return Math.max(0, Math.min(when - Date.now(), 30000));
            }
        } catch (e) {}
        return 0;
    }

    function fetchJson(url, gen, done) {
        var settled = false;
        var xhr = null;
        function finish(value, retryable, retryAfter) {
            if (settled) { return; }
            settled = true;
            if (xhr) { activeXhrs.delete(xhr); }
            try { done(value, retryable, retryAfter || 0); } catch (e) {}
        }
        try {
            xhr = GM_xmlhttpRequest({
                method: 'GET',
                url: url,
                timeout: 45000,
                onload: function (response) {
                    if (!response || response.status === 200) {
                        if (!response) { finish(null, true, 0); return; }
                        var parsed;
                        try { parsed = JSON.parse(response.responseText); }
                        catch (e) { finish(null, true, 0); return; }
                        finish(parsed, false, 0);
                        return;
                    }
                    var status = response.status;
                    var retryable = status === 408 || status === 429 || status >= 500;
                    finish(null, retryable, retryable ? retryAfterMs(response) : 0);
                },
                onerror: function () { finish(null, true, 0); },
                ontimeout: function () { finish(null, true, 0); },
                onabort: function () { finish(null, true, 0); }
            });
        } catch (e) {
            finish(null, true, 0);
            return null;
        }
        if (!settled && xhr && typeof xhr.abort === 'function') {
            activeXhrs.add(xhr);
        }
        return xhr;
    }

    function fetchChunk(url, gen, done) {
        var backoff = [1000, 2000, 4000];
        var attempt = 0;
        function request() {
            if (!isCurrent(gen)) { return; }
            fetchJson(url, gen, function (data, retryable, retryAfter) {
                if (!isCurrent(gen)) { return; }
                if (data === null) {
                    if (!retryable || attempt >= backoff.length) { done(null, retryable); return; }
                    var delay = Math.max(backoff[attempt] + Math.floor(Math.random() * 250), retryAfter || 0);
                    attempt += 1;
                    scheduleFetchTimer(request, delay);
                    return;
                }
                done(data, false);
            });
        }
        request();
    }

    function dedupe(key, gen, starter, done) {
        var existing = inFlight.get(key);
        if (existing && existing.gen === gen) {
            existing.callbacks.push(done);
            return;
        }
        var entry = { gen: gen, callbacks: [done] };
        inFlight.set(key, entry);
        starter(function (value, retryable) {
            if (inFlight.get(key) === entry) { inFlight.delete(key); }
            var callbacks = entry.callbacks.slice();
            for (var i = 0; i < callbacks.length; i++) {
                try { callbacks[i](value, retryable); } catch (e) {}
            }
        });
    }

    function fetchLastMonthOnce(name, gen, done) {
        var encoded = apiName(name);
        if (!encoded) { done(null, false); return; }
        fetchChunk(API + 'point/last-month/' + encoded, gen, function (data, retryable) {
            if (!isCurrent(gen)) { return; }
            if (!data || !isValidCount(data.downloads)) { done(null, true); return; }
            done(data.downloads, false);
        });
    }

    function fetchLastMonth(name, gen, done) {
        dedupe(name + '|lastMonth', gen, function (finish) {
            fetchLastMonthOnce(name, gen, finish);
        }, done);
    }

    function validateChunk(data, from, to) {
        if (!data || !Array.isArray(data.downloads)) { return null; }
        var expected = Math.round((to.getTime() - from.getTime()) / DAY) + 1;
        if (expected < 1 || data.downloads.length !== expected) { return null; }
        if (typeof data.start === 'string' && data.start !== ymd(from)) { return null; }
        if (typeof data.end === 'string' && data.end !== ymd(to)) { return null; }
        var sum = 0;
        for (var i = 0; i < data.downloads.length; i++) {
            var item = data.downloads[i];
            if (!item || typeof item !== 'object') { return null; }
            if (item.day !== ymd(new Date(from.getTime() + i * DAY))) { return null; }
            if (!isValidCount(item.downloads)) { return null; }
            sum += item.downloads;
            if (!Number.isSafeInteger(sum)) { return null; }
        }
        return sum;
    }

    function fetchLifetimeOnce(name, end, gen, done) {
        var encoded = apiName(name);
        if (!encoded) { done(null, false); return; }
        var endStr = ymd(end);
        var from = new Date(Date.UTC(2015, 0, 10));
        var total = 0;
        function complete(value, retryable) {
            if (!isCurrent(gen)) { return; }
            done(value, retryable);
        }
        function attemptChunk(validationAttempt, chunkFrom, chunkTo) {
            if (!isCurrent(gen)) { return; }
            var fromStr = ymd(chunkFrom);
            var toStr = ymd(chunkTo);
            var url = API + 'range/' + fromStr + ':' + toStr + '/' + encoded;
            fetchChunk(url, gen, function (data, retryable) {
                if (!isCurrent(gen)) { return; }
                if (data === null) { complete(null, retryable); return; }
                var subtotal = validateChunk(data, chunkFrom, chunkTo);
                if (subtotal === null) {
                    if (validationAttempt < 2) {
                        scheduleFetchTimer(function () {
                            attemptChunk(validationAttempt + 1, chunkFrom, chunkTo);
                        }, 1000 * (validationAttempt + 1));
                        return;
                    }
                    complete(null, true);
                    return;
                }
                writeChunkCache(name, fromStr, toStr, endStr, subtotal);
                var nextTotal = total + subtotal;
                if (!isValidCount(nextTotal)) { complete(null, true); return; }
                total = nextTotal;
                from = new Date(chunkTo.getTime() + DAY);
                if (from.getTime() > end.getTime()) { complete(total, false); return; }
                scheduleFetchTimer(step, 250);
            });
        }
        function step() {
            if (!isCurrent(gen)) { return; }
            if (from.getTime() > end.getTime()) { complete(total, false); return; }
            var to = new Date(from.getTime() + (WINDOW_DAYS - 1) * DAY);
            if (to.getTime() > end.getTime()) { to = end; }
            var chunkFrom = new Date(from.getTime());
            var fromStr = ymd(chunkFrom);
            var toStr = ymd(to);
            var cachedSubtotal = readChunkCache(name, fromStr, toStr, endStr);
            if (cachedSubtotal !== null) {
                var nextTotal = total + cachedSubtotal;
                if (!isValidCount(nextTotal)) { complete(null, true); return; }
                total = nextTotal;
                from = new Date(to.getTime() + DAY);
                step();
                return;
            }
            attemptChunk(0, chunkFrom, to);
        }
        step();
    }

    function fetchLifetime(name, end, gen, done) {
        dedupe(name + '|lifetime', gen, function (finish) {
            fetchLifetimeOnce(name, end, gen, finish);
        }, done);
    }

    function isWeeklyText(text) {
        if (!text) { return false; }
        var lowered = String(text).toLowerCase();
        if (/weekly/.test(lowered)) { return true; }
        return /download/.test(lowered) && /(week|woch|semain)/.test(lowered);
    }

    function sidebarContainer() {
        return document.querySelector('aside[aria-label="Package sidebar"]') ||
            document.querySelector('aside');
    }

    function logOnceMiss() {
        if (loggedMiss) { return; }
        loggedMiss = true;
        try {
            console.warn('[npm-download-stats] Package page structure not recognised; stats panels not installed.');
        } catch (e) {}
    }

    function headingIn(root) {
        var heads = root.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]');
        var i;
        for (i = 0; i < heads.length; i++) {
            var headText = heads[i].textContent || '';
            if (/download/i.test(headText) || isWeeklyText(headText)) { return heads[i]; }
        }
        var all = root.querySelectorAll('*');
        for (i = 0; i < all.length; i++) {
            if (all[i].children.length === 0 && isWeeklyText(all[i].textContent || '')) {
                return all[i];
            }
        }
        return null;
    }

    function numberIn(root) {
        var all = root.querySelectorAll('*');
        var best = null;
        var bestValue = -1;
        for (var i = 0; i < all.length; i++) {
            var el = all[i];
            if (el.children.length !== 0) { continue; }
            var text = (el.textContent || '').trim();
            if (!/^[0-9][0-9,]*$/.test(text)) { continue; }
            var value = Number(text.replace(/,/g, ''));
            if (Number.isFinite(value) && value > bestValue) { bestValue = value; best = el; }
        }
        return best;
    }

    function findWeeklyBlock() {
        var weekly = document.querySelector('aside[aria-label="Package sidebar"] [role="button"][aria-label="Showing weekly downloads"]');
        if (weekly && weekly.parentNode) { return weekly; }
        weekly = document.querySelector('aside [role="button"][aria-label*="weekly" i]');
        if (weekly && weekly.parentNode) { return weekly; }
        var scope = sidebarContainer() || document;
        var clickables = scope.querySelectorAll('button,[role="button"],a,[aria-label]');
        var i;
        for (i = 0; i < clickables.length; i++) {
            var label = clickables[i].getAttribute('aria-label') || clickables[i].textContent || '';
            if (isWeeklyText(label) && clickables[i].parentNode) { return clickables[i]; }
        }
        var all = scope.querySelectorAll('*');
        for (i = 0; i < all.length; i++) {
            var el = all[i];
            if (el.children.length !== 0 || !isWeeklyText(el.textContent || '')) { continue; }
            var node = el;
            for (var depth = 0; depth < 8 && node && node !== scope; depth++) {
                node = node.parentElement;
                if (!node || node === scope) { break; }
                if (node.querySelectorAll('*').length > 80) { break; }
                if (numberIn(node)) { return node; }
            }
        }
        return null;
    }

    function makePanel(weekly, id, label, title) {
        var clone = weekly.cloneNode(true);
        var stripNodes = [clone];
        var descendants = clone.querySelectorAll('*');
        for (var s = 0; s < descendants.length; s++) { stripNodes.push(descendants[s]); }
        for (var t = 0; t < stripNodes.length; t++) {
            var stripNode = stripNodes[t];
            if (stripNode !== clone) { stripNode.removeAttribute('id'); }
            if (stripNode.attributes) {
                for (var u = stripNode.attributes.length - 1; u >= 0; u--) {
                    var attrName = stripNode.attributes[u].name;
                    if (attrName.length > 2 && attrName.slice(0, 2).toLowerCase() === 'on') {
                        stripNode.removeAttribute(attrName);
                    }
                }
            }
        }
        clone.id = id;
        clone.setAttribute('data-npm-download-stats', id);
        clone.setAttribute('aria-label', label);
        if (title) { clone.setAttribute('title', title); }
        var heading = headingIn(clone);
        var number = numberIn(clone);
        if (!heading || !number || heading === number) { return null; }
        heading.textContent = label;
        number.textContent = '\u2026';
        return { root: clone, number: number, label: label };
    }

    function setNumber(panel, value) {
        try {
            if (!panel || !panel.number || !isValidCount(value)) { return; }
            panel.number.textContent = FORMAT.format(value);
        } catch (e) {}
    }

    function hide(panel) {
        try {
            if (panel && panel.root) { panel.root.style.display = 'none'; }
        } catch (e) {}
    }

    function showRetryable(panel) {
        try {
            if (!panel || !panel.root) { return; }
            if (panel.number) { panel.number.textContent = '\u2014'; }
            panel.root.setAttribute('title', panel.label + ' unavailable. Retry after navigation or reload.');
            panel.root.setAttribute('data-npm-download-stats-state', 'retryable');
        } catch (e) {}
    }

    function setPanelTitle(panel, title) {
        try {
            if (panel && panel.root && title) { panel.root.setAttribute('title', title); }
        } catch (e) {}
    }

    function panelsExist() {
        return !!(document.getElementById('npm-extra-last-month') ||
            document.getElementById('npm-extra-lifetime'));
    }

    function run() {
        if (panelsExist()) { return false; }
        var sidebar = sidebarContainer();
        var weekly = findWeeklyBlock();
        if (!weekly || !weekly.parentNode) {
            if (sidebar) { logOnceMiss(); }
            return false;
        }
        loggedMiss = false;
        var name = packageName();
        if (!name || !isValidPackageName(name)) {
            logOnceMiss();
            return false;
        }
        currentPackage = name;
        var gen = generation;
        var end = yesterdayUTC();
        var endStr = ymd(end);
        var lastMonth = makePanel(weekly, 'npm-extra-last-month', 'Last Month Downloads', null);
        var lifetime = makePanel(weekly, 'npm-extra-lifetime', 'Lifetime Downloads', START + ' to ' + endStr);
        var inserted = false;
        if (lastMonth) {
            weekly.parentNode.insertBefore(lastMonth.root, weekly.nextSibling);
            inserted = true;
        }
        if (lifetime) {
            var anchor = lastMonth ? lastMonth.root.nextSibling : weekly.nextSibling;
            weekly.parentNode.insertBefore(lifetime.root, anchor);
            inserted = true;
        }
        if (!inserted) {
            logOnceMiss();
            return false;
        }

        if (lastMonth) {
            var cachedMonth = readCacheStale('lastMonth', name, LM_TTL);
            if (cachedMonth) {
                setNumber(lastMonth, cachedMonth.count);
                if (isValidTimestamp(cachedMonth.date)) {
                    setPanelTitle(lastMonth, 'Last Month Downloads as of ' + ymd(new Date(cachedMonth.date)));
                }
            }
            if (!cachedMonth || cachedMonth.stale) {
                (function (panel, cached) {
                    fetchLastMonth(name, gen, function (value, retryable) {
                        if (!isCurrent(gen)) { return; }
                        if (value === null || !isValidCount(value)) {
                            if (!cached) {
                                if (retryable) { showRetryable(panel); } else { hide(panel); }
                            }
                            return;
                        }
                        writeCache('lastMonth', name, value, null);
                        setPanelTitle(panel, 'Last Month Downloads as of ' + ymd(new Date()));
                        setNumber(panel, value);
                    });
                })(lastMonth, cachedMonth);
            }
        }

        if (lifetime) {
            var cachedLifetime = readCacheStale('lifetime', name, LT_TTL);
            if (cachedLifetime) {
                setNumber(lifetime, cachedLifetime.count);
                if (isValidEndString(cachedLifetime.end)) {
                    setPanelTitle(lifetime, START + ' to ' + cachedLifetime.end);
                }
            }
            if (!cachedLifetime || cachedLifetime.stale) {
                (function (panel, cached) {
                    fetchLifetime(name, end, gen, function (value, retryable) {
                        if (!isCurrent(gen)) { return; }
                        if (value === null || !isValidCount(value)) {
                            if (!cached) {
                                if (retryable) { showRetryable(panel); } else { hide(panel); }
                            }
                            return;
                        }
                        writeCache('lifetime', name, value, endStr);
                        setPanelTitle(panel, START + ' to ' + endStr);
                        setNumber(panel, value);
                    });
                })(lifetime, cachedLifetime);
            }
        }
        return true;
    }

    var observer = null;
    var observedTarget = null;
    var debounceTimer = null;

    function removeRows() {
        var ids = ['npm-extra-last-month', 'npm-extra-lifetime'];
        for (var i = 0; i < ids.length; i++) {
            var row = document.getElementById(ids[i]);
            if (row && row.parentNode) { row.parentNode.removeChild(row); }
        }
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
        var target = document.body || sidebarContainer() || document.documentElement;
        if (!target) { return; }
        try {
            observer = new MutationObserver(function () { scheduleRunCheck(); });
            observer.observe(target, { childList: true, subtree: true, attributes: false });
            observedTarget = target;
        } catch (e) {
            observer = null;
            observedTarget = null;
        }
    }

    function scheduleRunCheck() {
        if (debounceTimer !== null) { clearTimeout(debounceTimer); }
        debounceTimer = setTimeout(function () {
            debounceTimer = null;
            try { checkAndRun(); } catch (e) {}
        }, 100);
    }

    function beginNavigation(path, pkg) {
        generation += 1;
        abortAllRequests();
        removeRows();
        loggedMiss = false;
        lastPath = path;
        currentPackage = pkg;
        armObserver();
    }

    function checkAndRun() {
        var path = location.pathname || '';
        var pkg = packageName();
        if (path !== lastPath || pkg !== currentPackage) {
            beginNavigation(path, pkg);
        } else if (!observer || !observedTarget ||
            (typeof observedTarget.isConnected === 'boolean' && !observedTarget.isConnected)) {
            armObserver();
        }
        if (panelsExist()) { return; }
        try { run(); } catch (e) {}
    }

    function handleNavigationSignal() {
        var path = location.pathname || '';
        var pkg = packageName();
        if (path !== lastPath || pkg !== currentPackage) {
            beginNavigation(path, pkg);
        }
        scheduleRunCheck();
    }

    try {
        var originalPushState = history.pushState;
        var originalReplaceState = history.replaceState;
        if (typeof originalPushState === 'function') {
            history.pushState = function () {
                var result = originalPushState.apply(this, arguments);
                handleNavigationSignal();
                return result;
            };
        }
        if (typeof originalReplaceState === 'function') {
            history.replaceState = function () {
                var result = originalReplaceState.apply(this, arguments);
                handleNavigationSignal();
                return result;
            };
        }
    } catch (e) {}

    try { window.addEventListener('popstate', handleNavigationSignal); } catch (e) {}
    try { window.addEventListener('hashchange', handleNavigationSignal); } catch (e) {}

    lastPath = location.pathname || '';
    currentPackage = packageName();
    armObserver();
    checkAndRun();
})();