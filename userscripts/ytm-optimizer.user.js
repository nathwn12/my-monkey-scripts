// ==UserScript==
// @name        YouTube Music Optimizer
// @namespace   ytm-optimizer
// @version     1.0.0
// @description Faster YouTube Music: API cache and preload for playlists, instant animations, player memory, and lighter images.
// @match       *://music.youtube.com/*
// @grant       GM_getValue
// @grant       GM_setValue
// @grant       unsafeWindow
// @run-at      document-start
// @noframes
// @updateURL   https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/ytm-optimizer.user.js
// @downloadURL https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/ytm-optimizer.user.js
// ==/UserScript==

/*
 * ytm-optimizer 1.0.0 - definition map (spec)
 *
 * Goal: open and scroll YouTube Music faster on music.youtube.com.
 *
 * Layers, all on with sane baked-in defaults and no settings UI,
 * each fail-open (any failure falls back to the untouched page):
 *  1. API cache. Page-context fetch wrapper caches youtubei browse,
 *     next, search, and suggestion responses by exact request, dedupes
 *     identical in-flight requests, and serves repeats with no network.
 *     XHR responses are observed into the same cache, never faked.
 *     TTLs: browse/next 90s, search 60s, suggestions 30s.
 *  2. Preload. Hover/focus intent on a playlist, album, channel, or
 *     watch link prefetches its browse/next response into the cache.
 *     Near the bottom of a list, one continuation page is prefetched.
 *  3. Instant animations. document-start CSS squashes transitions and
 *     animations under ytmusic-app, skips offscreen shelf layout and
 *     paint with content-visibility, and cuts player-bar blur/shadow.
 *  4. Player memory. Volume, mute, and playback rate are learned from
 *     the player API and re-applied after track changes.
 *  5. Image hints. decoding=async everywhere; lazy loading and low
 *     fetch priority for images below the fold.
 *
 * Proven live on 2026-12-15 (headless logged-out session):
 *  - POST /youtubei/v1/browse {context, browseId} -> 200, shelf data.
 *  - POST /youtubei/v1/next {context, videoId, playlistId} -> 200,
 *    playlistPanelVideoRenderer present.
 *  - POST /youtubei/v1/browse {context, continuation} -> 200.
 *  - Context and API key come from window.ytcfg.data_ (INNERTUBE_CONTEXT,
 *    INNERTUBE_API_KEY). When a SAPISID cookie is readable, prefetch adds
 *    "Authorization: SAPISIDHASH <ts>_<sha1(ts SP sapisid SP origin)>".
 *    Without it, only public ids (OLAK, MPRE, UC, FE, RD) may be served
 *    from a prefetch; other prefetches only warm the connection.
 *
 * Rejected, with reason:
 *  - Animation-only CSS as the whole script: the abandoned ytm-optimize
 *    A/B (2026-12-08) found no speed gain beyond the press effect.
 *  - Thumbnail URL downgrades: live responses already ship DPR-sized
 *    variants (w60/w120, s192/s576); rewriting would soften images.
 *  - Blocking page scripts: breaks the Polymer app shell.
 *  - Serving a prefetched response to a request whose body differs
 *    (continuation or params present): only exact-body, salient-id,
 *    and exact-token matches are served.
 */

(function () {
    'use strict';

    var VERSION = '1.0.0';
    var STORE_PREFIX = 'ytm-optimizer.';
    var PAGE_HANDLE = '__ytmOptimizer';
    var OWN_ORIGIN = 'https://music.youtube.com';

    function loadSetting(key, fallback) {
        try {
            if (typeof GM_getValue === 'function') {
                var value = GM_getValue(STORE_PREFIX + key, fallback);
                return value === undefined ? fallback : value;
            }
        } catch (err) {}
        return fallback;
    }

    function saveSetting(key, value) {
        try {
            if (typeof GM_setValue === 'function') GM_setValue(STORE_PREFIX + key, value);
        } catch (err) {
            warnOnce(err);
        }
    }

    var storeWarned = false;
    function warnOnce(err) {
        if (storeWarned) return;
        storeWarned = true;
        if (typeof console !== 'undefined' && console.warn) {
            console.warn('[ytm-optimizer] storage failed', err);
        }
    }

    var pageWin = null;
    try {
        pageWin = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
    } catch (err) {
        pageWin = window;
    }

    function nowMs() { return Date.now(); }
    function isFiniteNumber(value) { return typeof value === 'number' && isFinite(value); }

    // ---------- styles (document-start, toggleable) ----------

    var SQUASH_STYLE_ID = 'ytm-optimizer-squash-style';
    var BASE_STYLE_ID = 'ytm-optimizer-base-style';

    var SQUASH_CSS = [
        'ytmusic-app,',
        'ytmusic-app *,',
        'ytmusic-app *::before,',
        'ytmusic-app *::after {',
        '  transition-duration: 0.01ms !important;',
        '  transition-delay: 0ms !important;',
        '  animation-duration: 0.01ms !important;',
        '  animation-delay: 0ms !important;',
        '  animation-iteration-count: 1 !important;',
        '}',
        'html { scroll-behavior: auto !important; }'
    ].join('\n');

    var BASE_CSS = [
        'ytmusic-carousel-shelf-renderer,',
        'ytmusic-shelf-renderer,',
        'ytmusic-item-section-renderer {',
        '  content-visibility: auto;',
        '  contain-intrinsic-size: auto 320px;',
        '}',
        'ytmusic-player-bar {',
        '  backdrop-filter: none !important;',
        '  -webkit-backdrop-filter: none !important;',
        '  box-shadow: none !important;',
        '}'
    ].join('\n');

    function upsertStyle(id, css) {
        var doc = document;
        var el = doc.getElementById(id);
        if (!el) {
            el = doc.createElement('style');
            el.id = id;
            var host = doc.head || doc.documentElement;
            if (!host) return null;
            host.appendChild(el);
        }
        if (el.textContent !== css) el.textContent = css;
        return el;
    }

    var styleRetryTimer = null;
    var styleRetryCount = 0;
    function applyStyles() {
        var squashEl = upsertStyle(SQUASH_STYLE_ID, SQUASH_CSS);
        var baseEl = upsertStyle(BASE_STYLE_ID, BASE_CSS);
        if (squashEl && baseEl) return;
        if (styleRetryTimer !== null || styleRetryCount >= 100) return;
        styleRetryTimer = setInterval(function () {
            styleRetryCount++;
            var s = upsertStyle(SQUASH_STYLE_ID, SQUASH_CSS);
            var b = upsertStyle(BASE_STYLE_ID, BASE_CSS);
            if ((s && b) || styleRetryCount >= 100) {
                clearInterval(styleRetryTimer);
                styleRetryTimer = null;
            }
        }, 100);
    }
    applyStyles();

    // ---------- page-context API cache, prefetch, continuation ----------

    var PAGE_CACHE_TTL = {
        browse: 90000,
        next: 90000,
        search: 60000,
        get_search_suggestions: 30000
    };
    var PAGE_CACHE_MAX_ENTRIES = 80;
    var PAGE_CACHE_MAX_TEXT = 2500000;

    function installPagePatch() {
        var win = pageWin;
        var doc = win.document;
        if (!win || !doc || !win.fetch) return null;
        if (win[PAGE_HANDLE] && win[PAGE_HANDLE].version === VERSION) return win[PAGE_HANDLE];

        var origFetch = win.fetch.bind(win);
        var byExact = new Map();
        var bySalient = new Map();
        var byContinuation = new Map();
        var inflight = new Map();
        var pendingContinuation = null;
        var stats = {
            hits: 0, misses: 0, stores: 0, deduped: 0,
            prefetches: 0, prefetchServed: 0, continuationPrefetches: 0, xhrObserved: 0
        };

        function endpointOf(urlText) {
            var text = String(urlText || '');
            if (text.indexOf('/youtubei/v1/') === -1) return null;
            var path = text.split('?')[0];
            var match = path.match(/\/youtubei\/v1\/(.+)$/);
            if (!match) return null;
            var ep = match[1].replace(/\/$/, '');
            if (ep === 'music/get_search_suggestions') ep = 'get_search_suggestions';
            if (Object.prototype.hasOwnProperty.call(PAGE_CACHE_TTL, ep)) return ep;
            return null;
        }

        function strippedUrl(urlText) {
            return String(urlText).replace(/([?&])key=[^&]*/, '$1key=');
        }

        function exactKey(ep, urlText, method, bodyText) {
            return ep + '\n' + method + '\n' + strippedUrl(urlText) + '\n' + (bodyText || '');
        }

        function parseBodyObject(bodyText) {
            if (!bodyText || typeof bodyText !== 'string') return null;
            try {
                var parsed = JSON.parse(bodyText);
                return (parsed && typeof parsed === 'object') ? parsed : null;
            } catch (err) {
                return null;
            }
        }

        function isPublicId(id) {
            if (typeof id !== 'string') return false;
            return id.indexOf('OLAK') === 0 || id.indexOf('MPRE') === 0 ||
                id.indexOf('UC') === 0 || id.indexOf('FE') === 0 || id.indexOf('RD') === 0;
        }

        function pruneExpired(map) {
            var t = nowMs();
            map.forEach(function (entry, key) {
                if (!entry || entry.expires <= t) map.delete(key);
            });
        }

        function evictOverflow(map) {
            while (map.size > PAGE_CACHE_MAX_ENTRIES) {
                var oldest = map.keys().next().value;
                if (oldest === undefined) break;
                map.delete(oldest);
            }
        }

        function remember(entry) {
            pruneExpired(byExact);
            pruneExpired(bySalient);
            pruneExpired(byContinuation);
            if (entry.exactKey) byExact.set(entry.exactKey, entry);
            if (entry.salientKey) bySalient.set(entry.salientKey, entry);
            if (entry.continuationToken) byContinuation.set(entry.continuationToken, entry);
            evictOverflow(byExact);
            evictOverflow(bySalient);
            evictOverflow(byContinuation);
            stats.stores++;
        }

        function freshEntry(map, key) {
            if (!key) return null;
            var entry = map.get(key);
            if (!entry) return null;
            if (entry.expires <= nowMs()) {
                map.delete(key);
                return null;
            }
            return entry;
        }

        function findContinuationToken(node, depth) {
            if (!node || depth > 14 || typeof node !== 'object') return null;
            if (Array.isArray(node)) {
                for (var i = 0; i < node.length; i++) {
                    var hit = findContinuationToken(node[i], depth + 1);
                    if (hit) return hit;
                }
                return null;
            }
            if (node.continuationCommand && typeof node.continuationCommand.token === 'string' && node.continuationCommand.token.length > 20) {
                return node.continuationCommand.token;
            }
            if (typeof node.continuation === 'string' && node.continuation.length > 40) {
                return node.continuation;
            }
            var keys = Object.keys(node);
            for (var j = 0; j < keys.length; j++) {
                var found = findContinuationToken(node[keys[j]], depth + 1);
                if (found) return found;
            }
            return null;
        }

        function scheduleContinuationCapture(ep, text) {
            setTimeout(function () {
                try {
                    var parsed = JSON.parse(text);
                    var token = findContinuationToken(parsed, 0);
                    if (token) pendingContinuation = { ep: ep, token: token };
                } catch (err) {}
            }, 0);
        }

        function storeResponse(ep, urlText, method, bodyText, text, contentType, status, flags) {
            if (status !== 200 || typeof text !== 'string' || text.length === 0 || text.length > PAGE_CACHE_MAX_TEXT) return;
            var entry = {
                text: text,
                contentType: contentType || 'application/json',
                status: status,
                expires: nowMs() + PAGE_CACHE_TTL[ep],
                exactKey: exactKey(ep, urlText, method, bodyText),
                salientKey: null,
                continuationToken: null,
                prefetched: !!(flags && flags.prefetched),
                authSent: !!(flags && flags.authSent)
            };
            var bodyObj = parseBodyObject(bodyText);
            if (flags && flags.salientKey) entry.salientKey = flags.salientKey;
            if (flags && flags.continuationToken) entry.continuationToken = flags.continuationToken;
            if (!entry.salientKey && bodyObj) {
                if (ep === 'browse' && typeof bodyObj.browseId === 'string' && !bodyObj.continuation && !bodyObj.params) {
                    entry.salientKey = 'browse:' + bodyObj.browseId;
                } else if (ep === 'next' && typeof bodyObj.videoId === 'string' && typeof bodyObj.playlistId === 'string' && !bodyObj.continuation) {
                    entry.salientKey = 'next:' + bodyObj.videoId + ':' + bodyObj.playlistId;
                }
            }
            remember(entry);
            if (ep === 'browse' || ep === 'next') scheduleContinuationCapture(ep, text);
        }

        function synthesizeResponse(entry) {
            var headers = {};
            if (entry.contentType) headers['content-type'] = entry.contentType;
            return new win.Response(entry.text, { status: entry.status, headers: headers });
        }

        var origXhrOpen = null;
        var origXhrSend = null;
        var xhrMeta = (win.XMLHttpRequest && win.WeakMap) ? new win.WeakMap() : null;

        function installXhrObserve() {
            try {
                if (!win.XMLHttpRequest || !win.XMLHttpRequest.prototype || xhrMeta === null) return;
                if (win.XMLHttpRequest.prototype.__ytmOptimizerObserved) return;
                origXhrOpen = win.XMLHttpRequest.prototype.open;
                origXhrSend = win.XMLHttpRequest.prototype.send;
                win.XMLHttpRequest.prototype.open = function (method, url) {
                    try { xhrMeta.set(this, { method: String(method || 'GET').toUpperCase(), url: String(url || '') }); } catch (err) {}
                    return origXhrOpen.apply(this, arguments);
                };
                win.XMLHttpRequest.prototype.send = function (body) {
                    var self = this;
                    try {
                        var meta = xhrMeta.get(self);
                        var ep = meta ? endpointOf(meta.url) : null;
                        if (ep && meta.method === 'POST' && typeof body === 'string' && !self.__ytmOptimizerSeen) {
                            self.__ytmOptimizerSeen = true;
                            self.addEventListener('load', function () {
                                try {
                                    if (self.readyState !== 4 || self.status !== 200) return;
                                    var text = null;
                                    if (self.responseType === 'json' && self.response) text = JSON.stringify(self.response);
                                    else if (typeof self.responseText === 'string') text = self.responseText;
                                    if (text) {
                                        storeResponse(ep, meta.url, meta.method, body, text, 'application/json', 200, null);
                                        stats.xhrObserved++;
                                    }
                                } catch (err) {}
                            });
                        }
                    } catch (err) {}
                    return origXhrSend.apply(this, arguments);
                };
                win.XMLHttpRequest.prototype.__ytmOptimizerObserved = true;
            } catch (err) {}
        }

        function readRequestParts(input, init) {
            return Promise.resolve().then(function () {
                var urlText = '';
                var method = 'GET';
                var bodyText = null;
                var readable = true;
                try {
                    if (typeof input === 'string') urlText = input;
                    else if (input && typeof input.url === 'string') urlText = input.url;
                    else if (input && typeof input.href === 'string') urlText = input.href;
                    if (init && typeof init.method === 'string') method = init.method.toUpperCase();
                    else if (input && typeof input.method === 'string') method = input.method.toUpperCase();
                    if (init && typeof init.body === 'string') bodyText = init.body;
                    else if (init && init.body != null) readable = false;
                    else if (init && (init.body === undefined || init.body === null) && input && typeof input.clone === 'function' && method !== 'GET' && method !== 'HEAD') {
                        return input.clone().text().then(function (cloneText) {
                            return { urlText: urlText, method: method, bodyText: cloneText, readable: true };
                        }).catch(function () {
                            return { urlText: urlText, method: method, bodyText: null, readable: false };
                        });
                    }
                } catch (err) {
                    readable = false;
                }
                return { urlText: urlText, method: method, bodyText: bodyText, readable: readable };
            });
        }

        function patchedFetch(input, init) {
            return readRequestParts(input, init).then(function (parts) {
                var ep = parts.readable ? endpointOf(parts.urlText) : null;
                if (!ep || parts.method !== 'POST' || !parts.bodyText) return origFetch(input, init);
                var key = exactKey(ep, parts.urlText, parts.method, parts.bodyText);
                var exactHit = freshEntry(byExact, key);
                if (exactHit) {
                    stats.hits++;
                    return synthesizeResponse(exactHit);
                }
                var bodyObj = parseBodyObject(parts.bodyText);
                if (bodyObj && typeof bodyObj.continuation === 'string') {
                    var contHit = freshEntry(byContinuation, bodyObj.continuation);
                    if (contHit) {
                        stats.hits++;
                        stats.prefetchServed++;
                        return synthesizeResponse(contHit);
                    }
                }
                if (bodyObj && !bodyObj.continuation && !bodyObj.params) {
                    var salientKey = null;
                    if (ep === 'browse' && typeof bodyObj.browseId === 'string') salientKey = 'browse:' + bodyObj.browseId;
                    else if (ep === 'next' && typeof bodyObj.videoId === 'string' && typeof bodyObj.playlistId === 'string') salientKey = 'next:' + bodyObj.videoId + ':' + bodyObj.playlistId;
                    if (salientKey) {
                        var salientHit = freshEntry(bySalient, salientKey);
                        if (salientHit && salientHit.prefetched && (salientHit.authSent || isPublicId(String(bodyObj.browseId || bodyObj.playlistId || '')))) {
                            stats.hits++;
                            stats.prefetchServed++;
                            return synthesizeResponse(salientHit);
                        }
                    }
                }
                var pending = inflight.get(key);
                if (pending) {
                    stats.deduped++;
                    return pending.then(function (result) {
                        return synthesizeResponse(result.stored);
                    });
                }
                stats.misses++;
                var shared = origFetch(input, init).then(function (response) {
                    var copy = null;
                    try { copy = response.clone(); } catch (err) { copy = null; }
                    if (!copy) {
                        return { stored: { text: '', contentType: 'application/json', status: response.status, expires: 0 }, response: response };
                    }
                    return copy.text().then(function (text) {
                        var contentType = '';
                        try { contentType = response.headers.get('content-type') || ''; } catch (err) {}
                        var stored = {
                            text: text,
                            contentType: contentType || 'application/json',
                            status: response.status,
                            expires: nowMs() + PAGE_CACHE_TTL[ep]
                        };
                        storeResponse(ep, parts.urlText, parts.method, parts.bodyText, text, contentType, response.status, null);
                        return { stored: stored, response: response };
                    }).catch(function () {
                        return { stored: { text: '', contentType: 'application/json', status: response.status, expires: 0 }, response: response };
                    });
                });
                inflight.set(key, shared);
                var clearShared = function () { inflight.delete(key); };
                shared.then(clearShared, clearShared);
                return shared.then(function (result) { return result.response; });
            });
        }

        function readSapisid() {
            try {
                var parts = String(doc.cookie || '').split(';');
                var wanted = ['SAPISID', '__Secure-3PAPISID', '__Secure-1PAPISID'];
                for (var i = 0; i < parts.length; i++) {
                    var piece = parts[i].trim();
                    var eq = piece.indexOf('=');
                    if (eq <= 0) continue;
                    var name = piece.slice(0, eq);
                    if (wanted.indexOf(name) !== -1) {
                        var value = piece.slice(eq + 1);
                        if (value) return value;
                    }
                }
            } catch (err) {}
            return null;
        }

        function sapisidHashHeader(sapisid) {
            var ts = String(Math.floor(nowMs() / 1000));
            var origin = OWN_ORIGIN;
            var raw = ts + ' ' + sapisid + ' ' + origin;
            var subtle = win.crypto && win.crypto.subtle;
            if (!subtle || !win.TextEncoder) return Promise.resolve(null);
            var bytes = new win.TextEncoder().encode(raw);
            return subtle.digest('SHA-1', bytes).then(function (digest) {
                var view = new Uint8Array(digest);
                var hex = '';
                for (var i = 0; i < view.length; i++) {
                    var part = view[i].toString(16);
                    hex += (part.length === 1 ? '0' : '') + part;
                }
                return 'SAPISIDHASH ' + ts + '_' + hex;
            }).catch(function () { return null; });
        }

        function innertubeData() {
            try {
                var cfg = win.ytcfg && win.ytcfg.data_;
                if (!cfg || !cfg.INNERTUBE_API_KEY || !cfg.INNERTUBE_CONTEXT) return null;
                return cfg;
            } catch (err) {
                return null;
            }
        }

        function issuePrefetch(ep, bodyFields, flags) {
            var cfg = innertubeData();
            if (!cfg) return Promise.resolve(false);
            var contextCopy = null;
            try { contextCopy = JSON.parse(JSON.stringify(cfg.INNERTUBE_CONTEXT)); } catch (err) { return Promise.resolve(false); }
            var body = { context: contextCopy };
            Object.keys(bodyFields).forEach(function (key) { body[key] = bodyFields[key]; });
            var bodyText = '';
            try { bodyText = JSON.stringify(body); } catch (err) { return Promise.resolve(false); }
            var urlText = '/youtubei/v1/' + ep + '?key=' + encodeURIComponent(String(cfg.INNERTUBE_API_KEY)) + '&prettyPrint=false';
            var sapisid = readSapisid();
            var authPromise = sapisid ? sapisidHashHeader(sapisid) : Promise.resolve(null);
            return authPromise.then(function (authHeader) {
                var headers = {
                    'Content-Type': 'application/json',
                    'X-Origin': OWN_ORIGIN
                };
                var clientName = cfg.INNERTUBE_CLIENT_NAME || (contextCopy.client && contextCopy.client.clientName);
                if (clientName != null) headers['X-Youtube-Client-Name'] = String(clientName);
                var clientVersion = cfg.INNERTUBE_CLIENT_VERSION || (contextCopy.client && contextCopy.client.clientVersion);
                if (clientVersion) headers['X-Youtube-Client-Version'] = String(clientVersion);
                if (authHeader) headers.Authorization = authHeader;
                return origFetch(urlText, {
                    method: 'POST',
                    credentials: 'include',
                    headers: headers,
                    body: bodyText
                }).then(function (response) {
                    return response.text().then(function (text) {
                        var storeFlags = {
                            prefetched: true,
                            authSent: !!authHeader,
                            salientKey: flags && flags.salientKey ? flags.salientKey : null,
                            continuationToken: flags && flags.continuationToken ? flags.continuationToken : null
                        };
                        storeResponse(ep, urlText, 'POST', bodyText, text, 'application/json', response.status, storeFlags);
                        return response.status === 200;
                    }).catch(function () { return false; });
                }).catch(function () { return false; });
            }).catch(function () { return false; });
        }

        function mapHrefToPrefetch(hrefText) {
            var url = null;
            try { url = new URL(hrefText, OWN_ORIGIN); } catch (err) { return null; }
            if (url.hostname !== 'music.youtube.com') return null;
            var path = url.pathname;
            var list = url.searchParams.get('list');
            var video = url.searchParams.get('v');
            if (path === '/watch' && video && list) {
                return {
                    ep: 'next',
                    fields: { videoId: video, playlistId: list },
                    salientKey: 'next:' + video + ':' + list,
                    publicId: list
                };
            }
            if (path === '/playlist' && list) {
                return {
                    ep: 'browse',
                    fields: { browseId: list },
                    salientKey: 'browse:' + list,
                    publicId: list
                };
            }
            var channelMatch = path.match(/^\/channel\/([^/]+)/);
            if (channelMatch) {
                var channelId = channelMatch[1];
                return {
                    ep: 'browse',
                    fields: { browseId: channelId },
                    salientKey: 'browse:' + channelId,
                    publicId: channelId
                };
            }
            var browseMatch = path.match(/^\/browse\/([^/]+)/);
            if (browseMatch) {
                var browseId = decodeURIComponent(browseMatch[1]);
                return {
                    ep: 'browse',
                    fields: { browseId: browseId },
                    salientKey: 'browse:' + browseId,
                    publicId: browseId
                };
            }
            return null;
        }

        function prefetchHref(hrefText) {
            var mapped = mapHrefToPrefetch(hrefText);
            if (!mapped) return Promise.resolve(false);
            if (mapped.salientKey && freshEntry(bySalient, mapped.salientKey)) return Promise.resolve(false);
            var cfg = innertubeData();
            if (!cfg) return Promise.resolve(false);
            stats.prefetches++;
            return issuePrefetch(mapped.ep, mapped.fields, { salientKey: mapped.salientKey });
        }

        function prefetchContinuation() {
            if (!pendingContinuation || !pendingContinuation.token) return Promise.resolve(false);
            var pending = pendingContinuation;
            pendingContinuation = null;
            if (freshEntry(byContinuation, pending.token)) return Promise.resolve(false);
            stats.continuationPrefetches++;
            return issuePrefetch(pending.ep, { continuation: pending.token }, { continuationToken: pending.token });
        }

        function clearCache() {
            byExact.clear();
            bySalient.clear();
            byContinuation.clear();
            pendingContinuation = null;
        }

        // Install: wrap fetch once, observe XHR, expose the handle.
        try { win.fetch = patchedFetch; } catch (err) {}
        try { win.fetch.__ytmOptimizerPatched = true; } catch (err) {}
        installXhrObserve();

        var handle = {
            version: VERSION,
            stats: function () {
                return {
                    hits: stats.hits, misses: stats.misses, stores: stats.stores,
                    deduped: stats.deduped, prefetches: stats.prefetches,
                    prefetchServed: stats.prefetchServed,
                    continuationPrefetches: stats.continuationPrefetches,
                    xhrObserved: stats.xhrObserved,
                    cachedEntries: byExact.size,
                    hasPendingContinuation: !!pendingContinuation
                };
            },
            clearCache: clearCache,
            prefetchHref: prefetchHref,
            prefetchContinuation: prefetchContinuation,
            flushOnScrollCheck: function () { return prefetchContinuation(); }
        };
        try { win[PAGE_HANDLE] = handle; } catch (err) {}
        return handle;
    }

    var pageApi = installPagePatch();

    // ---------- hover/focus intent prefetch (sandbox listeners) ----------

    var intentTimer = null;
    var intentHref = null;

    function hrefFromEvent(event) {
        try {
            var path = (typeof event.composedPath === 'function') ? event.composedPath() : [];
            for (var i = 0; i < path.length; i++) {
                var node = path[i];
                if (node && typeof node.href === 'string' && node.href) {
                    try {
                        var parsed = new URL(node.href);
                        if (parsed.hostname === 'music.youtube.com') return node.href;
                    } catch (err) {}
                }
            }
            var target = event.target;
            var el = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;
            if (el && el.href) return el.href;
        } catch (err) {}
        return null;
    }

    function scheduleIntent(href) {
        if (!href) return;
        if (intentTimer !== null && intentHref === href) return;
        if (intentTimer !== null) clearTimeout(intentTimer);
        intentHref = href;
        intentTimer = setTimeout(function () {
            intentTimer = null;
            var current = intentHref;
            intentHref = null;
            if (current && pageApi && typeof pageApi.prefetchHref === 'function') {
                try { pageApi.prefetchHref(current); } catch (err) {}
            }
        }, 150);
    }

    function cancelIntent() {
        if (intentTimer !== null) {
            clearTimeout(intentTimer);
            intentTimer = null;
            intentHref = null;
        }
    }

    try {
        document.addEventListener('pointerover', function (event) {
            var href = hrefFromEvent(event);
            if (href) scheduleIntent(href);
        }, { passive: true });
        document.addEventListener('pointerout', function (event) {
            var href = hrefFromEvent(event);
            if (href && href === intentHref) cancelIntent();
        }, { passive: true });
        document.addEventListener('focusin', function (event) {
            var href = hrefFromEvent(event);
            if (href) scheduleIntent(href);
        }, { passive: true });
    } catch (err) {}

    // ---------- near-bottom continuation prefetch ----------

    var scrollThrottleAt = 0;

    function nearBottomOf(el) {
        if (!el) return false;
        var remaining = el.scrollHeight - (el.scrollTop + el.clientHeight);
        return isFiniteNumber(remaining) && remaining < 1800 && el.scrollHeight > el.clientHeight;
    }

    function checkContinuationScroll() {
        if (!pageApi) return;
        var t = nowMs();
        if (t - scrollThrottleAt < 300) return;
        scrollThrottleAt = t;
        var candidates = [];
        try {
            if (document.scrollingElement) candidates.push(document.scrollingElement);
            var browse = document.querySelector('ytmusic-browse-response');
            if (browse) {
                candidates.push(browse);
                if (browse.parentElement) candidates.push(browse.parentElement);
            }
            var page = document.getElementById('browse-page') || document.getElementById('page');
            if (page) candidates.push(page);
        } catch (err) {}
        for (var i = 0; i < candidates.length; i++) {
            if (nearBottomOf(candidates[i])) {
                try { pageApi.prefetchContinuation(); } catch (err) {}
                return;
            }
        }
    }

    try {
        document.addEventListener('scroll', checkContinuationScroll, { passive: true, capture: true });
    } catch (err) {}

    // ---------- image hints ----------

    var imgObserver = null;
    var imgScanQueued = false;
    var imgRootQueue = [];

    function hintImage(img) {
        try {
            if (!img || img.tagName !== 'IMG') return;
            if (img.getAttribute('data-ytm-hinted') === '1') return;
            if (!img.hasAttribute('decoding')) img.setAttribute('decoding', 'async');
            var rect = null;
            try { rect = img.getBoundingClientRect(); } catch (err) {}
            var belowFold = rect && rect.top > (window.innerHeight || 720) * 1.5;
            var notStarted = !(img.complete && img.naturalWidth > 0);
            if (belowFold && notStarted) {
                if (!img.hasAttribute('loading')) img.setAttribute('loading', 'lazy');
                if (!img.hasAttribute('fetchpriority')) img.setAttribute('fetchpriority', 'low');
            }
            img.setAttribute('data-ytm-hinted', '1');
        } catch (err) {}
    }

    function hintWalk(root) {
        if (!root || typeof root.querySelectorAll !== 'function') return;
        if (root.tagName === 'IMG') hintImage(root);
        var count = 0;
        try {
            var imgs = root.querySelectorAll('img');
            for (var i = 0; i < imgs.length && count < 300; i++) {
                hintImage(imgs[i]);
                count++;
            }
            var all = root.querySelectorAll('*');
            for (var j = 0; j < all.length && count < 600; j++) {
                var el = all[j];
                if (el.shadowRoot) {
                    hintWalk(el.shadowRoot);
                    count += 50;
                }
            }
        } catch (err) {}
    }

    function queueImgScan(root) {
        if (root) imgRootQueue.push(root);
        if (imgScanQueued) return;
        imgScanQueued = true;
        var run = function () {
            imgScanQueued = false;
            var roots = imgRootQueue;
            imgRootQueue = [];
            if (roots.length === 0) return;
            roots.forEach(function (r) { hintWalk(r); });
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
        else setTimeout(run, 50);
    }

    try {
        if (typeof MutationObserver === 'function') {
            imgObserver = new MutationObserver(function (mutations) {
                for (var i = 0; i < mutations.length; i++) {
                    var added = mutations[i].addedNodes;
                    for (var j = 0; j < added.length; j++) {
                        var node = added[j];
                        if (node && node.nodeType === 1) queueImgScan(node);
                    }
                }
            });
            var startObserve = function () {
                try {
                    imgObserver.observe(document.documentElement, { childList: true, subtree: true });
                    hintWalk(document);
                } catch (err) {}
            };
            if (document.documentElement) startObserve();
            else document.addEventListener('DOMContentLoaded', startObserve, { once: true });
        }
    } catch (err) {}

    // ---------- player memory (volume, mute, rate) ----------

    var KEY_VOLUME = 'volume';
    var KEY_MUTED = 'muted';
    var KEY_RATE = 'rate';

    var storedVolume = loadSetting(KEY_VOLUME, null);
    if (!(typeof storedVolume === 'number' && storedVolume >= 0 && storedVolume <= 100)) storedVolume = null;
    var storedMuted = loadSetting(KEY_MUTED, null);
    if (typeof storedMuted !== 'boolean') storedMuted = null;
    var storedRate = loadSetting(KEY_RATE, null);
    if (!(typeof storedRate === 'number' && storedRate > 0 && storedRate <= 4)) storedRate = null;

    var playerApiEl = null;
    var playerVideo = null;
    var lastTrackSrc = null;
    var expectedVolume = null;
    var expectedMuted = null;
    var expectedRate = null;
    var lastAppliedAt = 0;
    var reapplyUntil = 0;
    var playerSaveTimer = null;

    function playerUsable(el) {
        return !!(el && typeof el.getVolume === 'function' && typeof el.setVolume === 'function');
    }

    function findPlayerApi() {
        if (playerUsable(playerApiEl) && playerApiEl.isConnected !== false) return playerApiEl;
        var seen = 0;
        var stack = [document];
        while (stack.length && seen < 800) {
            var root = stack.pop();
            var found = null;
            try { found = root.querySelector ? root.querySelector('#movie_player') : null; } catch (err) {}
            if (playerUsable(found)) {
                playerApiEl = found;
                return found;
            }
            try {
                var all = root.querySelectorAll ? root.querySelectorAll('*') : [];
                for (var i = 0; i < all.length && seen < 800; i++) {
                    seen++;
                    if (all[i].shadowRoot) stack.push(all[i].shadowRoot);
                }
            } catch (err) {}
        }
        return null;
    }

    function findVideoEl() {
        try {
            var v = document.querySelector('video');
            if (v) return v;
        } catch (err) {}
        return null;
    }

    function schedulePlayerSave() {
        if (playerSaveTimer !== null) return;
        playerSaveTimer = setTimeout(function () {
            playerSaveTimer = null;
            if (storedVolume !== null) saveSetting(KEY_VOLUME, storedVolume);
            if (storedMuted !== null) saveSetting(KEY_MUTED, storedMuted);
            if (storedRate !== null) saveSetting(KEY_RATE, storedRate);
        }, 250);
    }

    function markApplied() {
        lastAppliedAt = nowMs();
    }

    function applyPlayerMemory(player, forceWindow) {
        if (!player) return;
        try {
            if (storedVolume !== null && typeof player.setVolume === 'function' && typeof player.getVolume === 'function') {
                if (player.getVolume() !== storedVolume) {
                    player.setVolume(storedVolume);
                    expectedVolume = storedVolume;
                    markApplied();
                }
            }
            if (storedMuted !== null && typeof player.isMuted === 'function') {
                var mutedNow = !!player.isMuted();
                if (mutedNow !== storedMuted) {
                    if (storedMuted && typeof player.mute === 'function') player.mute();
                    else if (!storedMuted && typeof player.unMute === 'function') player.unMute();
                    expectedMuted = storedMuted;
                    markApplied();
                }
            }
            if (storedRate !== null && storedRate !== 1 && typeof player.setPlaybackRate === 'function' && typeof player.getPlaybackRate === 'function') {
                if (player.getPlaybackRate() !== storedRate) {
                    player.setPlaybackRate(storedRate);
                    expectedRate = storedRate;
                    markApplied();
                }
            }
            void forceWindow;
        } catch (err) {}
    }

    function learnPlayerState(player) {
        if (!player) return;
        var grace = nowMs() - lastAppliedAt < 1000;
        try {
            if (typeof player.getVolume === 'function') {
                var vol = player.getVolume();
                if (typeof vol === 'number' && vol >= 0 && vol <= 100) {
                    if (expectedVolume === null) {
                        expectedVolume = vol;
                        if (storedVolume === null && vol !== 100) {
                            storedVolume = vol;
                            schedulePlayerSave();
                        }
                    } else if (vol !== expectedVolume && !grace) {
                        storedVolume = vol;
                        expectedVolume = vol;
                        schedulePlayerSave();
                    }
                }
            }
            if (typeof player.isMuted === 'function') {
                var muted = !!player.isMuted();
                if (expectedMuted === null) {
                    expectedMuted = muted;
                } else if (muted !== expectedMuted && !grace) {
                    storedMuted = muted;
                    expectedMuted = muted;
                    schedulePlayerSave();
                }
            }
            if (typeof player.getPlaybackRate === 'function') {
                var rate = player.getPlaybackRate();
                if (typeof rate === 'number' && rate > 0 && rate <= 4) {
                    if (expectedRate === null) {
                        expectedRate = rate;
                    } else if (rate !== expectedRate && !grace) {
                        storedRate = rate;
                        expectedRate = rate;
                        schedulePlayerSave();
                    }
                }
            }
        } catch (err) {}
    }

    function playerTick() {
        var player = findPlayerApi();
        var video = findVideoEl();
        playerVideo = video;
        if (video) {
            var src = video.currentSrc || '';
            if (src && src !== lastTrackSrc) {
                lastTrackSrc = src;
                reapplyUntil = nowMs() + 6000;
                expectedVolume = null;
                expectedMuted = null;
                expectedRate = null;
            }
        }
        if (!player) return;
        learnPlayerState(player);
        if (nowMs() < reapplyUntil) applyPlayerMemory(player, true);
        else if (storedVolume !== null || storedMuted !== null || (storedRate !== null && storedRate !== 1)) {
            applyPlayerMemory(player, false);
        }
    }

    setInterval(playerTick, 750);
    try {
        document.addEventListener('pagehide', function () {
            if (playerSaveTimer !== null) {
                clearTimeout(playerSaveTimer);
                playerSaveTimer = null;
                if (storedVolume !== null) saveSetting(KEY_VOLUME, storedVolume);
                if (storedMuted !== null) saveSetting(KEY_MUTED, storedMuted);
                if (storedRate !== null) saveSetting(KEY_RATE, storedRate);
            }
        });
    } catch (err) {}

    void pageWin;
    void VERSION;
})();
