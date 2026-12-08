// ==UserScript==
// @name        TikTok Assist
// @namespace   tiktok-assist
// @version     1.0.0
// @description Volume memory, faster scrolling, and auto-advance controls for TikTok.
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
    var KEY_AUTO_ADVANCE = 'tiktok-assist.autoAdvance';
    var KEY_MASTER = 'tiktok-assist.master';

    var CSS = [
        '#tiktok-assist-controls {',
        '  display: flex;',
        '  flex-direction: column;',
        '  align-items: center;',
        '  gap: 12px;',
        '  z-index: 2147483647;',
        '}',
        '#tiktok-assist-controls.ta-floating {',
        '  position: fixed;',
        '  right: 20px;',
        '  bottom: 160px;',
        '}',
        '.ta-btn {',
        '  box-sizing: border-box;',
        '  width: 48px;',
        '  height: 48px;',
        '  padding: 0;',
        '  border: 0;',
        '  border-radius: 9999px;',
        '  background: var(--tux-v2-color-ui-shape-neutral-4, hsla(0, 0%, 100%, .13));',
        '  color: #fff;',
        '  display: flex;',
        '  align-items: center;',
        '  justify-content: center;',
        '  cursor: pointer;',
        '  -webkit-tap-highlight-color: transparent;',
        '}',
        '.ta-btn svg {',
        '  width: 21px;',
        '  height: 21px;',
        '  fill: currentColor;',
        '}',
        '.ta-btn[aria-pressed="true"] {',
        '  color: var(--tux-v2-color-ui-shape-primary, #fe2c55);',
        '}',
        '#column-list-container,',
        '#column-list-container * {',
        '  scroll-behavior: auto !important;',
        '  transition-duration: 80ms !important;',
        '  transition-delay: 0ms !important;',
        '  animation-duration: 80ms !important;',
        '  animation-delay: 0ms !important;',
        '}'
    ].join('\n');

    var ICON_NEXT = 'M6 5l10 7-10 7V5zm12 0h2v14h-2z';
    var ICON_POWER = 'M12 2a1 1 0 0 1 1 1v8a1 1 0 1 1-2 0V3a1 1 0 0 1 1-1zm5.66 3.34a1 1 0 0 1 0 1.41 7 7 0 1 1-11.32 0 1 1 0 0 1 1.41-1.41 5 5 0 1 0 8.5 0 1 1 0 0 1 0-1.41z';

    var rawVolume = GM_getValue(KEY_VOLUME, null);
    var storedVolume = typeof rawVolume === 'number' && rawVolume >= 0 && rawVolume <= 1 ? rawVolume : null;
    var autoAdvance = readFlag(KEY_AUTO_ADVANCE, false);
    var masterOn = readFlag(KEY_MASTER, true);

    var enabled = false;
    var controller = null;
    var observer = null;
    var styleNode = null;
    var controls = null;
    var autoBtn = null;
    var powerBtn = null;
    var rafId = 0;
    var timers = new Set();
    var endedBound = null;
    var volumeSeen = null;
    var expectedVolume = null;
    var originalPause = HTMLMediaElement.prototype.pause;
    var pausePatched = false;

    function readFlag(key, fallback) {
        var value = GM_getValue(key, null);
        if (value === null) return fallback;
        return value === true || value === 1 || value === 'true';
    }

    function isTikTokVideo(media) {
        return !!media && typeof media.closest === 'function' && !!media.closest('[id^="media-card-"]');
    }

    function applyVolume(video) {
        if (!enabled || storedVolume === null) return;
        if (video.volume === storedVolume) return;
        expectedVolume.set(video, storedVolume);
        try {
            video.volume = storedVolume;
        } catch (err) {
            expectedVolume.delete(video);
        }
    }

    function onVolumeChange(event) {
        if (!enabled) return;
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

    function onVisibility(event) {
        if (!enabled) return;
        event.stopPropagation();
        event.stopImmediatePropagation();
    }

    function patchPause() {
        if (pausePatched) return;
        HTMLMediaElement.prototype.pause = function () {
            if (enabled && document.hidden && isTikTokVideo(this)) return;
            return originalPause.apply(this, arguments);
        };
        pausePatched = true;
    }

    function trackTimeout(fn, ms) {
        var id = setTimeout(function () {
            timers.delete(id);
            if (!enabled) return;
            fn();
        }, ms);
        timers.add(id);
        return id;
    }

    function clearTimers() {
        timers.forEach(function (id) { clearTimeout(id); });
        timers.clear();
    }

    function reinforceVolume(video) {
        var delays = [0, 60, 300, 1000];
        for (var i = 0; i < delays.length; i++) {
            (function (target, delay) {
                trackTimeout(function () { applyVolume(target); }, delay);
            })(video, delays[i]);
        }
    }

    function onEnded(event) {
        if (!enabled || !autoAdvance) return;
        var ended = event.target;
        if (!isTikTokVideo(ended)) return;
        var item = ended.closest('[data-e2e="recommend-list-item-container"]');
        if (!item) return;
        var next = item.nextElementSibling;
        if (!next) return;
        next.scrollIntoView({ behavior: 'auto', block: 'start' });
        var nextVideo = next.querySelector('[id^="media-card-"] video');
        if (!nextVideo) nextVideo = next.querySelector('video');
        if (!nextVideo || nextVideo === ended) return;
        applyVolume(nextVideo);
        try {
            var promise = nextVideo.play();
            if (promise && typeof promise.catch === 'function') promise.catch(function () {});
        } catch (err) {}
    }

    function makeIcon(pathData) {
        var ns = 'http://www.w3.org/2000/svg';
        var svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        var path = document.createElementNS(ns, 'path');
        path.setAttribute('d', pathData);
        svg.appendChild(path);
        return svg;
    }

    function updatePowerButton() {
        if (!powerBtn) return;
        var label = enabled ? 'Disable TikTok Assist' : 'Enable TikTok Assist';
        powerBtn.setAttribute('aria-label', label);
        powerBtn.setAttribute('title', label);
        powerBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
        powerBtn.style.boxSizing = enabled ? '' : 'border-box';
        powerBtn.style.width = enabled ? '' : '48px';
        powerBtn.style.height = enabled ? '' : '48px';
        powerBtn.style.padding = enabled ? '' : '0';
        powerBtn.style.border = enabled ? '' : '0';
        powerBtn.style.borderRadius = enabled ? '' : '9999px';
        powerBtn.style.background = enabled ? '' : 'hsla(0, 0%, 100%, .13)';
        powerBtn.style.color = enabled ? '' : '#fff';
        powerBtn.style.display = enabled ? '' : 'flex';
        powerBtn.style.alignItems = enabled ? '' : 'center';
        powerBtn.style.justifyContent = enabled ? '' : 'center';
        powerBtn.style.cursor = enabled ? '' : 'pointer';
        powerBtn.style.position = enabled ? '' : 'fixed';
        powerBtn.style.right = enabled ? '' : '20px';
        powerBtn.style.bottom = enabled ? '' : '160px';
        powerBtn.style.zIndex = enabled ? '' : '2147483647';
        powerBtn.style.opacity = enabled ? '' : '0.6';
        var svg = powerBtn.querySelector('svg');
        if (svg) {
            svg.style.width = enabled ? '' : '21px';
            svg.style.height = enabled ? '' : '21px';
            svg.style.fill = enabled ? '' : 'currentColor';
            svg.style.display = enabled ? '' : 'block';
        }
    }

    function updateButtons() {
        if (autoBtn) {
            var label = autoAdvance ? 'Auto-advance on' : 'Auto-advance off';
            autoBtn.setAttribute('aria-pressed', autoAdvance ? 'true' : 'false');
            autoBtn.setAttribute('aria-label', label);
            autoBtn.setAttribute('title', label);
        }
        updatePowerButton();
    }

    function onAutoClick(event) {
        if (!enabled) return;
        event.preventDefault();
        event.stopPropagation();
        autoAdvance = !autoAdvance;
        GM_setValue(KEY_AUTO_ADVANCE, autoAdvance);
        updateButtons();
    }

    function onPowerClick(event) {
        event.preventDefault();
        event.stopPropagation();
        if (enabled) {
            masterOn = false;
            GM_setValue(KEY_MASTER, false);
            disable();
        } else {
            masterOn = true;
            GM_setValue(KEY_MASTER, true);
            enable();
        }
    }

    function ensurePowerButton() {
        var existing = document.getElementById('tiktok-assist-power');
        if (existing && existing.isConnected && (!powerBtn || !powerBtn.isConnected)) {
            powerBtn = existing;
            updatePowerButton();
            return powerBtn;
        }
        if (powerBtn) return powerBtn;
        powerBtn = document.createElement('button');
        powerBtn.type = 'button';
        powerBtn.id = 'tiktok-assist-power';
        powerBtn.className = 'ta-btn';
        powerBtn.appendChild(makeIcon(ICON_POWER));
        powerBtn.addEventListener('click', onPowerClick);
        updatePowerButton();
        return powerBtn;
    }

    function placePowerButton() {
        if (enabled) return;
        ensurePowerButton();
        updatePowerButton();
        if (powerBtn.isConnected) return;
        if (document.body) {
            document.body.appendChild(powerBtn);
        } else {
            document.addEventListener('DOMContentLoaded', placePowerButton, { once: true });
        }
    }

    function makeButton(id, label, iconPath) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.id = id;
        btn.className = 'ta-btn';
        btn.setAttribute('aria-label', label);
        btn.setAttribute('title', label);
        btn.setAttribute('aria-pressed', 'false');
        btn.appendChild(makeIcon(iconPath));
        return btn;
    }

    function findVolumeControl() {
        var selectors = [
            '[data-e2e="volume-control"]',
            '[data-e2e="mute-button"]',
            '[data-e2e="video-player-mute"]',
            '[aria-label*="volume"]',
            '[aria-label*="Volume"]',
            '[title*="volume"]',
            '[title*="Volume"]',
            '[class*="volume"]'
        ];
        for (var i = 0; i < selectors.length; i++) {
            var element = document.querySelector(selectors[i]);
            if (element && (!controls || !controls.contains(element))) return element;
        }
        return null;
    }

    function placeControls(anchor) {
        if (!controls) return;
        if (anchor && anchor.parentNode) {
            anchor.parentNode.insertBefore(controls, anchor.nextSibling);
            controls.classList.remove('ta-floating');
        } else if (document.body) {
            document.body.appendChild(controls);
            controls.classList.add('ta-floating');
        }
    }

    function removeControls() {
        if (autoBtn && autoBtn.parentNode) autoBtn.parentNode.removeChild(autoBtn);
        if (controls && controls.parentNode) controls.parentNode.removeChild(controls);
        autoBtn = null;
        controls = null;
    }

    function createControls(anchor) {
        controls = document.createElement('div');
        controls.id = 'tiktok-assist-controls';
        autoBtn = makeButton('tiktok-assist-auto', 'Auto-advance off', ICON_NEXT);
        autoBtn.addEventListener('click', onAutoClick, { signal: controller.signal });
        ensurePowerButton();
        controls.appendChild(autoBtn);
        controls.appendChild(powerBtn);
        placeControls(anchor);
        updateButtons();
    }

    function syncButtons() {
        if (!enabled) return;
        var anchor = findVolumeControl();
        if (!controls || !controls.isConnected) {
            var existing = document.getElementById('tiktok-assist-controls');
            removeControls();
            if (existing && existing.isConnected) {
                controls = existing;
                autoBtn = existing.querySelector('#tiktok-assist-auto');
                ensurePowerButton();
                updateButtons();
                return;
            }
            createControls(anchor);
            return;
        }
        if (anchor && anchor.parentNode && controls.parentNode !== anchor.parentNode) {
            placeControls(anchor);
        } else if (!anchor && !controls.classList.contains('ta-floating') && document.body) {
            placeControls(null);
        }
    }

    function scan() {
        syncButtons();
        var videos = document.querySelectorAll('[id^="media-card-"] video');
        for (var i = 0; i < videos.length; i++) {
            var video = videos[i];
            if (!volumeSeen.has(video)) {
                volumeSeen.set(video, { time: Date.now(), userSet: false });
                reinforceVolume(video);
            }
            applyVolume(video);
            if (!endedBound.has(video)) {
                endedBound.add(video);
                video.addEventListener('ended', onEnded, { signal: controller.signal });
            }
        }
    }

    function scheduleScan() {
        if (!enabled || rafId) return;
        rafId = requestAnimationFrame(function () {
            rafId = 0;
            if (!enabled) return;
            scan();
        });
    }

    function onMutations() {
        scheduleScan();
    }

    function addStyle() {
        var node = GM_addStyle(CSS);
        if (node && node.nodeType === 1) return node;
        var styles = document.querySelectorAll('style');
        for (var i = 0; i < styles.length; i++) {
            if (styles[i].textContent.indexOf('#tiktok-assist-controls') !== -1) return styles[i];
        }
        return null;
    }

    function bindGlobals() {
        document.addEventListener('volumechange', onVolumeChange, { capture: true, signal: controller.signal });
        window.addEventListener('visibilitychange', onVisibility, { capture: true, signal: controller.signal });
    }

    function enable() {
        if (enabled) return;
        enabled = true;
        controller = new AbortController();
        endedBound = new WeakSet();
        volumeSeen = new WeakMap();
        expectedVolume = new WeakMap();
        timers = new Set();
        patchPause();
        styleNode = addStyle();
        bindGlobals();
        observer = new MutationObserver(onMutations);
        observer.observe(document, { childList: true, subtree: true });
        scheduleScan();
    }

    function disable() {
        if (!enabled) return;
        enabled = false;
        if (controller) {
            controller.abort();
            controller = null;
        }
        if (observer) {
            observer.disconnect();
            observer = null;
        }
        clearTimers();
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
        }
        if (styleNode && styleNode.parentNode) styleNode.parentNode.removeChild(styleNode);
        styleNode = null;
        removeControls();
        placePowerButton();
        if (pausePatched) {
            HTMLMediaElement.prototype.pause = originalPause;
            pausePatched = false;
        }
        endedBound = null;
        volumeSeen = null;
        expectedVolume = null;
    }

    if (masterOn) enable();
    else placePowerButton();
})();