// ==UserScript==
// @name        TikTok Optimizer
// @namespace   tiktok-assist
// @version     1.2.6
// @description Volume memory, pause guard, and faster scrolling for TikTok.
// @match       https://www.tiktok.com/*
// @grant       GM_getValue
// @grant       GM_setValue
// @grant       GM_addStyle
// @run-at      document-start
// @noframes
// @updateURL   https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/tiktok-assist.user.js
// @downloadURL https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/tiktok-assist.user.js
// ==/UserScript==

(function () {
    'use strict';

    var KEY_VOLUME = 'tiktok-assist.volume';
    var STYLE_ID = 'tiktok-assist-style';

    var CSS = [
        '#column-list-container,',
        '#column-list-container * {',
        '  scroll-behavior: auto !important;',
        '  scroll-snap-type: y mandatory !important;',
        '  transition-duration: 80ms !important;',
        '  transition-delay: 0ms !important;',
        '  animation-duration: 80ms !important;',
        '  animation-delay: 0ms !important;',
        '}',
        '@media (prefers-reduced-motion: reduce) {',
        '#column-list-container,',
        '#column-list-container * {',
        '  transition-duration: 0ms !important;',
        '  transition-delay: 0ms !important;',
        '  animation-duration: 0ms !important;',
        '  animation-delay: 0ms !important;',
        '}',
        '}'
    ].join('\n');

    var storedVolume = null;
    try {
        var rawVolume = typeof GM_getValue === 'function' ? GM_getValue(KEY_VOLUME, null) : null;
        storedVolume = typeof rawVolume === 'number' && rawVolume >= 0 && rawVolume <= 1 ? rawVolume : null;
    } catch (err) {
        storedVolume = null;
    }
    var volumeSeen = new WeakMap();
    var expectedVolume = new WeakMap();
    var originalPause = HTMLMediaElement.prototype.pause;
    var ourStyle = null;
    var observer = null;
    var observedTarget = null;
    var rafPending = false;
    var intendedVideo = null;
    var swallowedPauses = new Set();
    var persistTimer = null;
    var volumeErrorLogged = false;
    var styleErrorLogged = false;
    var persistErrorLogged = false;

    function warnVolume(err) {
        if (volumeErrorLogged) return;
        volumeErrorLogged = true;
        if (typeof console !== 'undefined' && console.warn) console.warn('[tiktok-assist] volume setter failed', err);
    }

    function warnStyle(err) {
        if (styleErrorLogged) return;
        styleErrorLogged = true;
        if (typeof console !== 'undefined' && console.warn) console.warn('[tiktok-assist] GM_addStyle anomaly, using own style element', err);
    }

    function warnPersist(err) {
        if (persistErrorLogged) return;
        persistErrorLogged = true;
        if (typeof console !== 'undefined' && console.warn) console.warn('[tiktok-assist] volume persistence failed', err);
    }

    function pruneIntended() {
        if (intendedVideo && intendedVideo.isConnected === false) intendedVideo = null;
        return intendedVideo;
    }

    function isInViewport(video) {
        if (!video || typeof video.getBoundingClientRect !== 'function') return false;
        try {
            var rect = video.getBoundingClientRect();
            if (!rect || (!(rect.width > 0) && !(rect.height > 0))) return false;
            var viewHeight = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 0;
            var viewWidth = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 0;
            return rect.bottom > 0 && rect.right > 0 && (viewHeight === 0 || rect.top < viewHeight) && (viewWidth === 0 || rect.left < viewWidth);
        } catch (err) {
            return false;
        }
    }

    function isTikTokVideo(video) {
        if (!video) return false;
        try {
            if (typeof video.closest === 'function' && video.closest('[id^="media-card-"]')) return true;
        } catch (err) {
        }
        if (video.nodeType !== undefined && video.nodeType !== 1) return false;
        if (typeof video.tagName === 'string' && video.tagName.toUpperCase() !== 'VIDEO') return false;
        var container = null;
        try {
            container = document.getElementById('column-list-container');
        } catch (err) {
            return false;
        }
        if (!container) return false;
        try {
            return typeof container.contains === 'function' ? container.contains(video) : false;
        } catch (err) {
            return false;
        }
    }

    function isCurrentVideo(video) {
        if (!video || video.isConnected === false || !isTikTokVideo(video)) return false;
        if (video.ended === true) return false;
        if (video === pruneIntended()) return true;
        return isInViewport(video);
    }

    function isActiveVideo(video) {
        if (!video || video.paused === true) return false;
        return isCurrentVideo(video);
    }

    function getOrCreateInfo(video) {
        var info = volumeSeen.get(video);
        if (!info) {
            info = { time: Date.now(), userSet: false, suppressed: false, gen: 0, timers: [] };
            volumeSeen.set(video, info);
        }
        if (!info.timers) info.timers = [];
        return info;
    }

    function clearRetries(info) {
        if (!info || !info.timers) return;
        for (var i = 0; i < info.timers.length; i++) clearTimeout(info.timers[i]);
        info.timers = [];
    }

    function applyVolume(video) {
        if (storedVolume === null) return;
        if (video.volume === storedVolume) {
            expectedVolume.delete(video);
            return;
        }
        var info = volumeSeen.get(video);
        expectedVolume.set(video, { value: storedVolume, time: Date.now(), gen: info ? info.gen : 0 });
        try {
            video.volume = storedVolume;
        } catch (err) {
            expectedVolume.delete(video);
            warnVolume(err);
        }
    }

    function writePersist() {
        if (typeof GM_setValue !== 'function') {
            warnPersist(new Error('GM_setValue unavailable'));
            return;
        }
        try {
            GM_setValue(KEY_VOLUME, storedVolume);
        } catch (err) {
            warnPersist(err);
        }
    }

    function flushPersist() {
        if (persistTimer === null) return;
        clearTimeout(persistTimer);
        persistTimer = null;
        writePersist();
    }

    function schedulePersist() {
        if (typeof GM_setValue !== 'function') {
            warnPersist(new Error('GM_setValue unavailable'));
            return;
        }
        if (persistTimer !== null) clearTimeout(persistTimer);
        persistTimer = setTimeout(function () {
            persistTimer = null;
            writePersist();
        }, 250);
    }

    function onVolumeChange(event) {
        var video = event.target;
        if (!isTikTokVideo(video)) return;
        var now = Date.now();
        var info = getOrCreateInfo(video);
        var expected = expectedVolume.get(video);
        if (expected) {
            expectedVolume.delete(video);
            if (expected.value === video.volume && expected.gen === info.gen && now - expected.time <= 1000) return;
        }
        if (video.volume === 0.7 && storedVolume !== null && storedVolume !== 0.7 && !info.userSet && !info.suppressed && now - info.time < 2000) {
            info.suppressed = true;
            applyVolume(video);
            return;
        }
        if (document.hidden || !isCurrentVideo(video)) return;
        info.userSet = true;
        storedVolume = video.volume;
        schedulePersist();
    }

    function reinforceVolume(video) {
        if (storedVolume === null) return;
        var info = volumeSeen.get(video);
        if (!info) return;
        clearRetries(info);
        var gen = info.gen;
        var delays = [60, 300, 1000];
        for (var i = 0; i < delays.length; i++) {
            (function (target, delay) {
                var timer = setTimeout(function () {
                    if (target.isConnected === false) return;
                    var current = volumeSeen.get(target);
                    if (!current || current.gen !== gen) return;
                    applyVolume(target);
                }, delay);
                info.timers.push(timer);
            })(video, delays[i]);
        }
    }

    function resetVideo(video) {
        var info = getOrCreateInfo(video);
        clearRetries(info);
        info.time = Date.now();
        info.userSet = false;
        info.suppressed = false;
        info.gen = (info.gen || 0) + 1;
        reinforceVolume(video);
    }

    function onSourceEvent(event) {
        var video = event.target;
        if (!isTikTokVideo(video)) return;
        if (event.type === 'play') intendedVideo = video;
        resetVideo(video);
    }

    function collectVideos() {
        var container = document.getElementById('column-list-container');
        if (container && typeof container.querySelectorAll === 'function') return container.querySelectorAll('video');
        var marked = document.querySelectorAll('[id^="media-card-"] video');
        if (marked.length) return marked;
        if (container) return document.querySelectorAll('video');
        try {
            if (typeof document.querySelector === 'function' && document.querySelector('[id^="media-card-"]')) return document.querySelectorAll('video');
        } catch (err) {
        }
        var all = document.querySelectorAll('video');
        for (var i = 0; i < all.length; i++) {
            if (isTikTokVideo(all[i])) return all;
        }
        return [];
    }

    function scan() {
        ensureStyle();
        ensureObserver();
        var videos = collectVideos();
        for (var i = 0; i < videos.length; i++) {
            var video = videos[i];
            if (!video || video.isConnected === false) continue;
            if (!isTikTokVideo(video)) continue;
            if (!volumeSeen.has(video)) {
                getOrCreateInfo(video);
                reinforceVolume(video);
            }
            if (video.paused !== true && video.ended !== true && isActiveVideo(video)) intendedVideo = video;
        }
    }

    function scheduleScan() {
        if (rafPending) return;
        rafPending = true;
        var run = function () { rafPending = false; scan(); };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
        else setTimeout(run, 16);
    }

    function nodeHasRelevantVideo(node) {
        if (!node || node.nodeType !== 1) return false;
        var tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
        if (tag === 'VIDEO') return isTikTokVideo(node);
        if (typeof node.id === 'string' && (node.id === 'column-list-container' || node.id.indexOf('media-card-') === 0)) return true;
        if (typeof node.querySelector === 'function') {
            try {
                if (node.querySelector('video')) return true;
                if (node.querySelector('[id^="media-card-"]')) return true;
            } catch (err) {
                return false;
            }
        }
        return false;
    }

    function onMutations(records) {
        var needed = false;
        if (ourStyle && ourStyle.isConnected === false) needed = true;
        if (!needed && observedTarget && currentObserveTarget() !== observedTarget) needed = true;
        for (var i = 0; i < records.length && !needed; i++) {
            var added = records[i].addedNodes;
            for (var j = 0; added && j < added.length; j++) {
                if (nodeHasRelevantVideo(added[j])) { needed = true; break; }
            }
        }
        if (needed) scheduleScan();
    }

    function currentObserveTarget() {
        var container = document.getElementById('column-list-container');
        if (container) return container;
        return document.body || document.documentElement || document;
    }

    function ensureObserver() {
        var target = currentObserveTarget();
        if (!target) return;
        if (observer && observedTarget === target) return;
        if (!observer) observer = new MutationObserver(onMutations);
        else observer.disconnect();
        observedTarget = target;
        observer.observe(target, { childList: true, subtree: true });
    }

    var styleRetryScheduled = false;

    function scheduleStyleRetry() {
        if (styleRetryScheduled) return;
        styleRetryScheduled = true;
        var attempt = function () { addStyle(); };
        try {
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', attempt, { once: true });
            }
        } catch (err) {
        }
        var tries = 0;
        var timer = setInterval(function () {
            tries++;
            attempt();
            if (ourStyle || tries >= 100) clearInterval(timer);
        }, 100);
    }

    function addStyle() {
        if (ourStyle && ourStyle.isConnected !== false) return ourStyle;
        if (!document.head) {
            scheduleStyleRetry();
            return null;
        }
        var node = null;
        if (typeof GM_addStyle === 'function') {
            try {
                node = GM_addStyle(CSS);
            } catch (err) {
                warnStyle(err);
            }
        }
        if (node && node.nodeType === 1) {
            node.id = STYLE_ID;
            ourStyle = node;
            return node;
        }
        if (typeof GM_addStyle === 'function') warnStyle(node);
        try {
            var own = document.createElement('style');
            own.id = STYLE_ID;
            own.textContent = CSS;
            var parent = document.head;
            if (parent) parent.appendChild(own);
            ourStyle = own;
            return own;
        } catch (err) {
            warnStyle(err);
            return null;
        }
    }

    function ensureStyle() {
        if (!ourStyle || ourStyle.isConnected === false) addStyle();
    }

    function patchPause() {
        HTMLMediaElement.prototype.pause = function () {
            try {
                if (document.hidden && isActiveVideo(this)) {
                    swallowedPauses.add(this);
                    if (!pruneIntended()) intendedVideo = this;
                    return;
                }
            } catch (err) {
            }
            try {
                swallowedPauses.delete(this);
            } catch (err) {
            }
            return originalPause.apply(this, arguments);
        };
    }

    function onVisibilityChange() {
        if (document.hidden) {
            flushPersist();
            return;
        }
        try {
            ensureStyle();
        } catch (err) {
        }
        try {
            var intended = pruneIntended();
            var pending = Array.from(swallowedPauses);
            for (var i = 0; i < pending.length; i++) {
                try {
                    var video = pending[i];
                    if (video === intended) continue;
                    if (!video || video.isConnected === false || !isTikTokVideo(video)) continue;
                    if (video.paused === true) continue;
                    originalPause.call(video);
                } catch (err) {
                }
            }
        } catch (err) {
        } finally {
            swallowedPauses.clear();
        }
    }

    patchPause();
    addStyle();
    document.addEventListener('volumechange', onVolumeChange, { capture: true });
    document.addEventListener('play', onSourceEvent, { capture: true });
    document.addEventListener('loadedmetadata', onSourceEvent, { capture: true });
    document.addEventListener('emptied', onSourceEvent, { capture: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('pagehide', flushPersist);
    ensureObserver();
    scan();
})();
