// ==UserScript==
// @name        TikTok Optimizer
// @namespace   tiktok-assist
// @version     1.2.1
// @description Volume memory, pause guard, faster scrolling, and comments pinning for TikTok.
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
        '}',
        '[data-testid="tux-web-tab-bar"],',
        'div[class*="tux-tabbar__indicator"],',
        'div[class*="RightPanelContainer"],',
        'div[class*="DivRelatedTabContainer"],',
        '[class*="DivCommentListContainer"],',
        '[data-e2e="comment-list"],',
        '[data-e2e="browse-comments"] {',
        '  transition: none !important;',
        '  animation: none !important;',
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

    var pinRaf = 0;
    var pinnedTabBars = new WeakSet();

    function isVisible(element) {
        if (!element || !element.isConnected) return false;
        return element.getBoundingClientRect().height > 0;
    }

    function findVisiblePanel() {
        var panels = document.querySelectorAll('div[class*="RightPanelContainer"]');
        for (var i = 0; i < panels.length; i++) {
            if (isVisible(panels[i])) return panels[i];
        }
        return null;
    }

    function findCommentsByText(panel) {
        if (!panel) return null;
        var candidates = panel.querySelectorAll('*');
        var label = null;
        for (var i = 0; i < candidates.length; i++) {
            var element = candidates[i];
            if (!isVisible(element)) continue;
            if (element.textContent.trim().toLowerCase() !== 'comments') continue;
            if (!label || label.contains(element)) label = element;
        }
        if (!label) return null;
        var target = label.closest('button') || label.closest('[role="tab"], [role="button"], div[class*="tux-tabbar__item"]') || label;
        if (!isVisible(target)) return label;
        if (target.textContent.trim().toLowerCase() !== 'comments') return label;
        return target;
    }

    function findCommentsTab(panel) {
        var tabs = document.querySelectorAll('div[data-testid="tux-web-tab-bar"] button[data-testid="tux-web-tab-bar"]');
        for (var i = 0; i < tabs.length; i++) {
            var labels = tabs[i].querySelectorAll('span[data-testid="tux-web-text"]');
            for (var j = 0; j < labels.length; j++) {
                if (labels[j].textContent.trim().toLowerCase() === 'comments') return tabs[i];
            }
        }
        return findCommentsByText(panel);
    }

    function hasVisible(selector) {
        var elements = document.querySelectorAll(selector);
        for (var i = 0; i < elements.length; i++) {
            if (isVisible(elements[i])) return true;
        }
        return false;
    }

    function pinComments() {
        var panel = findVisiblePanel();
        if (!panel) return;
        if (hasVisible('[data-e2e="comment-list"], [data-e2e="browse-comments"], [class*="DivCommentListContainer"], [data-e2e="comment-input"]')) return;
        if (!hasVisible('div[class*="DivRelatedTabContainer"]')) return;
        var tab = findCommentsTab(panel);
        if (!tab) return;
        var tabBar = tab.closest('div[data-testid="tux-web-tab-bar"]') || tab;
        if (pinnedTabBars.has(tabBar)) return;
        pinnedTabBars.add(tabBar);
        tab.click();
    }

    function schedulePin() {
        if (pinRaf) return;
        pinRaf = requestAnimationFrame(function () {
            pinRaf = 0;
            pinComments();
        });
    }

    function startPin() {
        if (!document.body) {
            document.addEventListener('DOMContentLoaded', startPin, { once: true });
            return;
        }
        new MutationObserver(schedulePin).observe(document.body, { childList: true, subtree: true });
        schedulePin();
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
    startPin();
})();