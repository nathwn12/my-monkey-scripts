// ==UserScript==
// @name        TikTok Optimizer
// @namespace   tiktok-assist
// @version     1.1.0
// @description Volume memory, pause guard, and faster scrolling for TikTok.
// @match       https://www.tiktok.com/*
// @grant       GM_getValue
// @grant       GM_setValue
// @grant       GM_addStyle
// @run-at      document-start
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
        '  scroll-snap-type: y mandatory;',
        '  transition-duration: 80ms !important;',
        '  transition-delay: 0ms !important;',
        '  animation-duration: 80ms !important;',
        '  animation-delay: 0ms !important;',
        '}'
    ].join('\n');

    var rawVolume = GM_getValue(KEY_VOLUME, null);
    var storedVolume = typeof rawVolume === 'number' && rawVolume >= 0 && rawVolume <= 1 ? rawVolume : null;
    var volumeSeen = new WeakMap();
    var expectedVolume = new WeakMap();
    var originalPause = HTMLMediaElement.prototype.pause;

    function isTikTokVideo(media) {
        return !!media && typeof media.closest === 'function' && !!media.closest('[id^="media-card-"]');
    }

    function applyVolume(video) {
        if (storedVolume === null) return;
        if (video.volume === storedVolume) return;
        expectedVolume.set(video, storedVolume);
        try {
            video.volume = storedVolume;
        } catch (err) {
            expectedVolume.delete(video);
        }
    }

    function onVolumeChange(event) {
        var video = event.target;
        if (!isTikTokVideo(video)) return;
        if (expectedVolume.get(video) === video.volume) {
            expectedVolume.delete(video);
            return;
        }
        var now = Date.now();
        var info = volumeSeen.get(video);
        if (!info) {
            info = { time: now, userSet: false };
            volumeSeen.set(video, info);
        }
        if (video.volume === 0.7 && storedVolume !== null && storedVolume !== 0.7 && !info.userSet && now - info.time < 2000) {
            applyVolume(video);
            return;
        }
        info.userSet = true;
        storedVolume = video.volume;
        GM_setValue(KEY_VOLUME, storedVolume);
    }

    function reinforceVolume(video) {
        var delays = [0, 60, 300, 1000];
        for (var i = 0; i < delays.length; i++) {
            (function (target, delay) {
                setTimeout(function () { applyVolume(target); }, delay);
            })(video, delays[i]);
        }
    }

    function scan() {
        var videos = document.querySelectorAll('[id^="media-card-"] video');
        for (var i = 0; i < videos.length; i++) {
            var video = videos[i];
            if (!volumeSeen.has(video)) {
                volumeSeen.set(video, { time: Date.now(), userSet: false });
                reinforceVolume(video);
            }
            applyVolume(video);
        }
    }

    function addStyle() {
        var existing = document.getElementById(STYLE_ID);
        if (existing && existing.isConnected) return existing;
        var node = GM_addStyle(CSS);
        if (node && node.nodeType === 1) {
            node.id = STYLE_ID;
            return node;
        }
        var styles = document.querySelectorAll('style');
        for (var i = 0; i < styles.length; i++) {
            if (styles[i].textContent.indexOf('scroll-snap-type: y mandatory') !== -1) {
                styles[i].id = STYLE_ID;
                return styles[i];
            }
        }
        return null;
    }

    function patchPause() {
        HTMLMediaElement.prototype.pause = function () {
            if (document.hidden && isTikTokVideo(this)) return;
            return originalPause.apply(this, arguments);
        };
    }

    patchPause();
    addStyle();
    document.addEventListener('volumechange', onVolumeChange, { capture: true });
    new MutationObserver(function () { scan(); }).observe(document, { childList: true, subtree: true });
    scan();
})();