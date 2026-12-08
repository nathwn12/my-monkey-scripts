// ==UserScript==
// @name        NPM Stats
// @namespace   npm-download-stats
// @version     1.0.2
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

    function packageName() {
        var match = /^\/package\/(\@[^\/]+\/[^\/]+|[^/]+)/.exec(location.pathname || '');
        if (!match) { return null; }
        var name = match[1];
        try { name = decodeURIComponent(name); } catch (e) {}
        name = name.replace(/\/+$/, '');
        return name || null;
    }

    function apiName(name) {
        return name.replace(/\//g, '%2F');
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

    function cacheKey(kind, name) {
        return 'npm-download-stats.' + kind + '.' + name;
    }

    function readCacheStale(kind, name, ttl) {
        var key = cacheKey(kind, name);
        var raw = GM_getValue(key, null);
        if (!raw) { return null; }
        var entry;
        try { entry = JSON.parse(raw); }
        catch (e) {
            try { GM_setValue(key, ''); } catch (ignored) {}
            return null;
        }
        if (!entry || typeof entry.date !== 'number' || typeof entry.count !== 'number') { return null; }
        return { count: entry.count, stale: Date.now() - entry.date > ttl };
    }

    function writeCache(kind, name, count) {
        GM_setValue(cacheKey(kind, name), JSON.stringify({ date: Date.now(), count: count }));
    }

    function fetchJson(url, done) {
        var settled = false;
        function finish(value, retryable) {
            if (settled) { return; }
            settled = true;
            try { done(value, retryable); } catch (e) {}
        }
        GM_xmlhttpRequest({
            method: 'GET',
            url: url,
            timeout: 45000,
            onload: function (response) {
                if (response.status !== 200) { finish(null, true); return; }
                var parsed;
                try { parsed = JSON.parse(response.responseText); }
                catch (e) { finish(null, false); return; }
                finish(parsed, false);
            },
            onerror: function () { finish(null, true); },
            ontimeout: function () { finish(null, true); }
        });
    }

    function fetchChunk(url, done) {
        var backoff = [1000, 2000];
        var attempt = 0;
        function request() {
            fetchJson(url, function (data, retryable) {
                if (data === null) {
                    if (!retryable || attempt >= backoff.length) { done(null); return; }
                    setTimeout(request, backoff[attempt]);
                    attempt += 1;
                    return;
                }
                done(data);
            });
        }
        request();
    }

    function fetchLastMonth(name, done) {
        fetchJson(API + 'point/last-month/' + apiName(name), function (data) {
            if (!data || typeof data.downloads !== 'number') { done(null); return; }
            done(data.downloads);
        });
    }

    function fetchLifetime(name, end, done) {
        var from = new Date(Date.UTC(2015, 0, 10));
        var total = 0;
        function complete(value) { try { done(value); } catch (e) {} }
        function step() {
            if (from.getTime() > end.getTime()) { complete(total); return; }
            var to = new Date(from.getTime() + (WINDOW_DAYS - 1) * DAY);
            if (to.getTime() > end.getTime()) { to = end; }
            var url = API + 'range/' + ymd(from) + ':' + ymd(to) + '/' + apiName(name);
            fetchChunk(url, function (data) {
                if (!data || !Array.isArray(data.downloads)) { complete(null); return; }
                for (var i = 0; i < data.downloads.length; i++) {
                    var item = data.downloads[i];
                    if (!item || typeof item.downloads !== 'number') { complete(null); return; }
                    total += item.downloads;
                }
                from = new Date(to.getTime() + DAY);
                if (from.getTime() > end.getTime()) { complete(total); return; }
                setTimeout(step, 250);
            });
        }
        step();
    }

    function headingIn(root) {
        var heads = root.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]');
        var i;
        for (i = 0; i < heads.length; i++) {
            if (/downloads/i.test(heads[i].textContent || '')) { return heads[i]; }
        }
        var all = root.querySelectorAll('*');
        for (i = 0; i < all.length; i++) {
            if (all[i].children.length === 0 && /weekly\s+downloads/i.test(all[i].textContent || '')) {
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
            if (value > bestValue) { bestValue = value; best = el; }
        }
        return best;
    }

    function makePanel(weekly, id, label, title) {
        var clone = weekly.cloneNode(true);
        clone.id = id;
        clone.setAttribute('data-npm-download-stats', id);
        clone.setAttribute('aria-label', label);
        if (title) { clone.setAttribute('title', title); }
        var heading = headingIn(clone);
        if (heading) { heading.textContent = label; }
        var number = numberIn(clone);
        if (number) { number.textContent = '\u2026'; }
        return { root: clone, number: number };
    }

    function setNumber(panel, value) {
        try {
            if (!panel.number) { return; }
            panel.number.textContent = FORMAT.format(value);
        } catch (e) {}
    }

    function hide(panel) {
        try { panel.root.style.display = 'none'; } catch (e) {}
    }

    function run() {
        if (document.getElementById('npm-extra-last-month') || document.getElementById('npm-extra-lifetime')) { return false; }
        var weekly = document.querySelector('aside[aria-label="Package sidebar"] [role="button"][aria-label="Showing weekly downloads"]');
        if (!weekly || !weekly.parentNode) {
            weekly = document.querySelector('aside [role="button"][aria-label*="weekly" i]');
        }
        if (!weekly || !weekly.parentNode) { return false; }
        var name = packageName();
        if (!name) { return false; }

        var end = yesterdayUTC();
        var lastMonth = makePanel(weekly, 'npm-extra-last-month', 'Last Month Downloads', null);
        var lifetime = makePanel(weekly, 'npm-extra-lifetime', 'Lifetime Downloads', START + ' to ' + ymd(end));

        weekly.parentNode.insertBefore(lastMonth.root, weekly.nextSibling);
        weekly.parentNode.insertBefore(lifetime.root, lastMonth.root.nextSibling);

        var cachedMonth = readCacheStale('lastMonth', name, LM_TTL);
        if (cachedMonth) { setNumber(lastMonth, cachedMonth.count); }
        if (!cachedMonth || cachedMonth.stale) {
            fetchLastMonth(name, function (value) {
                if (value === null) { if (!cachedMonth) { hide(lastMonth); } return; }
                try { writeCache('lastMonth', name, value); } catch (e) {}
                setNumber(lastMonth, value);
            });
        }

        var cachedLifetime = readCacheStale('lifetime', name, LT_TTL);
        if (cachedLifetime) { setNumber(lifetime, cachedLifetime.count); }
        if (!cachedLifetime || cachedLifetime.stale) {
            fetchLifetime(name, end, function (value) {
                if (value === null) { if (!cachedLifetime) { hide(lifetime); } return; }
                try { writeCache('lifetime', name, value); } catch (e) {}
                setNumber(lifetime, value);
            });
        }
        return true;
    }

    var lastPath = null;
    var observer = null;
    var capTimer = null;
    var phase = 'wait';

    function removeRows() {
        var ids = ['npm-extra-last-month', 'npm-extra-lifetime'];
        for (var i = 0; i < ids.length; i++) {
            var row = document.getElementById(ids[i]);
            if (row && row.parentNode) { row.parentNode.removeChild(row); }
        }
    }

    function stopObserver() {
        if (observer) { observer.disconnect(); observer = null; }
    }

    function clearCap() {
        if (capTimer !== null) { clearTimeout(capTimer); capTimer = null; }
    }

    function switchToNavigation() {
        clearCap();
        stopObserver();
        phase = 'nav';
        observer = new MutationObserver(onMutation);
        observer.observe(document.documentElement, { childList: true, subtree: true, attributes: false });
    }

    function onMutation() {
        var path = location.pathname || '';
        if (lastPath !== null && path !== lastPath) {
            removeRows();
            lastPath = path;
        }
        var inserted = false;
        try { inserted = run(); } catch (e) {}
        if (inserted) {
            if (lastPath === null) { lastPath = path; }
            if (phase === 'wait') { switchToNavigation(); }
        }
    }

    observer = new MutationObserver(onMutation);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: false });
    capTimer = setTimeout(function () {
        stopObserver();
        clearCap();
    }, 30000);
    onMutation();
})();
