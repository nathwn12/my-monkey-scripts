// ==UserScript==
// @name        Kick Optimizer
// @namespace   kick-optimizer
// @version     1.1.0
// @description Position, quality, volume, mute, and speed memory for Kick videos.
// @match       *://kick.com/videos/*
// @match       *://kick.com/*/videos/*
// @grant       GM_getValue
// @grant       GM_setValue
// @grant       GM_registerMenuCommand
// @run-at      document-start
// @noframes
// @updateURL   https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/kick-optimizer.user.js
// @downloadURL https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/kick-optimizer.user.js
// ==/UserScript==

(function () {
    'use strict';

    var KEY_POSITIONS = 'kick-optimizer.positions';
    var KEY_VOLUME = 'kick-optimizer.volume';
    var KEY_MUTED = 'kick-optimizer.muted';
    var KEY_SPEED = 'kick-optimizer.speed';
    var KEY_QUALITY = 'kick-optimizer.quality';
    var SAVE_INTERVAL_MS = 3000;
    var MAX_POSITIONS = 200;
    var MIN_RESTORE_SECONDS = 3;
    var END_MARGIN_SECONDS = 10;

    function loadValue(key, fallback) {
        try {
            if (typeof GM_getValue === 'function') {
                var value = GM_getValue(key, fallback);
                return value === undefined ? fallback : value;
            }
        } catch (err) {
        }
        return fallback;
    }

    function storeValue(key, value) {
        try {
            if (typeof GM_setValue === 'function') GM_setValue(key, value);
        } catch (err) {
            warnStore(err);
        }
    }

    var storeErrorLogged = false;
    function warnStore(err) {
        if (storeErrorLogged) return;
        storeErrorLogged = true;
        if (typeof console !== 'undefined' && console.warn) console.warn('[kick-optimizer] persistence failed', err);
    }

    var positions = loadValue(KEY_POSITIONS, null);
    if (!positions || typeof positions !== 'object' || Array.isArray(positions)) positions = {};
    var storedVolume = loadValue(KEY_VOLUME, null);
    if (typeof storedVolume !== 'number' || !(storedVolume >= 0 && storedVolume <= 1)) storedVolume = null;
    var storedMuted = loadValue(KEY_MUTED, null);
    if (typeof storedMuted !== 'boolean') storedMuted = null;
    var storedSpeed = loadValue(KEY_SPEED, null);
    if (typeof storedSpeed !== 'number' || !(storedSpeed > 0 && storedSpeed <= 4)) storedSpeed = null;
    var storedQuality = loadValue(KEY_QUALITY, null);
    if (typeof storedQuality !== 'string' || !storedQuality) storedQuality = null;

    var infos = new WeakMap();
    var expectedVolume = new WeakMap();
    var expectedMuted = new WeakMap();
    var expectedRate = new WeakMap();
    var currentVideo = null;
    var currentUuid = null;
    var lastSaveAt = 0;
    var persistTimer = null;
    var observer = null;
    var urlTimer = null;
    var scanRafPending = false;

    function getInfo(video) {
        var info = infos.get(video);
        if (!info) {
            info = { time: Date.now(), userSet: false, userSetVolume: false, userSetRate: false, guardVolumeCount: 0, guardVolumeValue: null, guardRateCount: 0, guardRateValue: null, seekedUuid: null, landedUuid: null, restoreTarget: null, restoreAt: null, gen: 0, timers: [], restoreTimers: [], mediaTimers: [], qualityTimers: [], restoredUuid: null, qualityAppliedFor: null };
            infos.set(video, info);
        }
        if (!info.timers) info.timers = [];
        return info;
    }

    function clearTimerList(list) {
        if (!list) return;
        for (var i = 0; i < list.length; i++) clearTimeout(list[i]);
        list.length = 0;
    }

    function clearTimers(info) {
        if (!info) return;
        clearTimerList(info.timers);
        clearTimerList(info.restoreTimers);
        clearTimerList(info.mediaTimers);
        clearTimerList(info.qualityTimers);
    }

    function getUuid(url) {
        var text = typeof url === 'string' ? url : '';
        var match = text.match(/\/videos\/([0-9a-fA-F-]{36}|[^/?#]+)/);
        if (match && match[1]) return match[1];
        return null;
    }

    function currentUuidFromUrl() {
        try {
            return getUuid(window.location.href);
        } catch (err) {
            return null;
        }
    }

    function prunePositions() {
        var keys = Object.keys(positions);
        var excess = keys.length - MAX_POSITIONS;
        for (var i = 0; i < excess; i++) {
            try {
                delete positions[keys[i]];
            } catch (err) {
            }
        }
    }

    function writePositions() {
        prunePositions();
        storeValue(KEY_POSITIONS, positions);
    }

    function schedulePositionsPersist() {
        if (persistTimer !== null) return;
        persistTimer = setTimeout(function () {
            persistTimer = null;
            writePositions();
        }, 250);
    }

    function isFiniteNumber(value) {
        return typeof value === 'number' && isFinite(value);
    }

    function savePosition(video, uuid, force) {
        if (!video || !uuid) return;
        var now = Date.now();
        if (!force && now - lastSaveAt < SAVE_INTERVAL_MS) return;
        try {
            var previewDuration = video.duration;
            if (isFiniteNumber(previewDuration) && previewDuration <= 60) return;
            if (video.ended === true) {
                if (Object.prototype.hasOwnProperty.call(positions, uuid)) {
                    delete positions[uuid];
                    lastSaveAt = now;
                    writePositions();
                }
                return;
            }
            var time = video.currentTime;
            var duration = video.duration;
            if (!isFiniteNumber(time) || time < MIN_RESTORE_SECONDS) return;
            if (isFiniteNumber(duration) && duration > 0 && duration - time < END_MARGIN_SECONDS) {
                if (Object.prototype.hasOwnProperty.call(positions, uuid)) {
                    delete positions[uuid];
                    lastSaveAt = now;
                    writePositions();
                }
                return;
            }
            delete positions[uuid];
            positions[uuid] = time;
            lastSaveAt = now;
            if (force) writePositions();
            else schedulePositionsPersist();
        } catch (err) {
        }
    }

    function flushCurrent(force) {
        if (currentVideo && currentUuid) savePosition(currentVideo, currentUuid, force);
        if (persistTimer !== null) {
            clearTimeout(persistTimer);
            persistTimer = null;
            writePositions();
        }
    }

    function canSeek(video) {
        if (!video) return false;
        try {
            if (!(video.readyState >= 1)) return false;
            if (!isFiniteNumber(video.duration) || !(video.duration > 0)) return false;
            return true;
        } catch (err) {
            return false;
        }
    }

    function tryRestore(video, uuid) {
        if (!video || !uuid) return false;
        if (video.isConnected === false) return false;
        if (!canSeek(video)) return false;
        var target = positions[uuid];
        if (!isFiniteNumber(target)) return true;
        var duration = video.duration;
        if (target < MIN_RESTORE_SECONDS) return true;
        if (duration - target < END_MARGIN_SECONDS) return true;
        var info = getInfo(video);
        if (info.seekedUuid === uuid) return true;
        var current = video.currentTime;
        if (info.landedUuid === uuid) {
            if (!isFiniteNumber(current) || current >= target - 1.5) return true;
            info.landedUuid = null;
        }
        if (isFiniteNumber(current) && Math.abs(current - target) <= 1.5) { info.landedUuid = uuid; return true; }
        try {
            info.restoreTarget = target;
            info.restoreAt = Date.now();
            video.currentTime = target;
            return true;
        } catch (err) {
            return false;
        }
    }

    function scheduleRestore(video, uuid) {
        if (!video || !uuid) return;
        var info = getInfo(video);
        var delays = [0, 150, 400, 1000, 2000, 3500, 6000, 10000];
        var gen = info.gen;
        if (!info.restoreTimers) info.restoreTimers = [];
        clearTimerList(info.restoreTimers);
        for (var i = 0; i < delays.length; i++) {
            (function (delay) {
                var timer = setTimeout(function () {
                    var current = infos.get(video);
                    if (!current || current.gen !== gen) return;
                    if (currentUuidFromUrl() !== uuid) return;
                    if (tryRestore(video, uuid)) current.restoredUuid = uuid;
                }, delay);
                info.restoreTimers.push(timer);
            })(delays[i]);
        }
    }

    function applyVolumeAndMute(video) {
        if (!video) return;
        var info = getInfo(video);
        if (info.userSetVolume) return;
        try {
            if (storedVolume !== null && video.volume !== storedVolume) {
                expectedVolume.set(video, { value: storedVolume, time: Date.now(), gen: info.gen });
                video.volume = storedVolume;
            }
        } catch (err) {
            expectedVolume.delete(video);
        }
        try {
            if (storedMuted !== null && video.muted !== storedMuted) {
                expectedMuted.set(video, { value: storedMuted, time: Date.now(), gen: info.gen });
                video.muted = storedMuted;
            }
        } catch (err) {
            expectedMuted.delete(video);
        }
    }

    function applySpeed(video) {
        if (!video || storedSpeed === null) return;
        if (getInfo(video).userSetRate) return;
        try {
            if (video.playbackRate !== storedSpeed) {
                expectedRate.set(video, { value: storedSpeed, time: Date.now(), gen: getInfo(video).gen });
                video.playbackRate = storedSpeed;
            }
        } catch (err) {
            expectedRate.delete(video);
        }
    }

    function applyMediaSettings(video) {
        applyVolumeAndMute(video);
        applySpeed(video);
    }

    function reinforceMediaSettings(video) {
        if (!video) return;
        var info = getInfo(video);
        if (!info.mediaTimers) info.mediaTimers = [];
        clearTimerList(info.mediaTimers);
        var gen = info.gen;
        var delays = [60, 300, 1000];
        for (var i = 0; i < delays.length; i++) {
            (function (delay) {
                var timer = setTimeout(function () {
                    var current = infos.get(video);
                    if (!current || current.gen !== gen) return;
                    if (video.isConnected === false) return;
                    applyMediaSettings(video);
                }, delay);
                info.mediaTimers.push(timer);
            })(delays[i]);
        }
    }

    function consumeExpected(map, video, value, info) {
        var expected = map.get(video);
        if (!expected) return false;
        map.delete(video);
        return expected.value === value && expected.gen === info.gen && Date.now() - expected.time <= 1000;
    }

    function normalizeLabel(text) {
        if (typeof text !== 'string') return null;
        var label = text.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
        if (!label || label.length > 40) return null;
        return label;
    }

    function isQualityLabel(label) {
        if (!label) return false;
        if (/^auto\b/i.test(label)) return true;
        return /\b(2160|1440|1080|720|480|360|240|144)p(\d+)?\b/i.test(label) || /\bsource\b/i.test(label);
    }

    function isAutoLabel(label) {
        return typeof label === 'string' && /^auto\b/i.test(label);
    }

    function qualityKey(label) {
        var normalized = normalizeLabel(label);
        return normalized ? normalized.toLowerCase() : null;
    }

    function qualityHeight(label) {
        if (typeof label !== 'string') return null;
        var match = label.match(/(4320|2160|1440|1080|720|480|360|240|144)p/i);
        return match ? parseInt(match[1], 10) : null;
    }

    function seedKickQuality() {
        var height = qualityHeight(storedQuality);
        if (!height) return;
        var existing = internalQualityHeight();
        if (existing && existing !== height) return;
        var text = String(height);
        try {
            if (window.sessionStorage && window.sessionStorage.getItem('stream_quality') !== text) window.sessionStorage.setItem('stream_quality', text);
        } catch (err) {
        }
        try {
            if (window.localStorage && window.localStorage.getItem('stream_quality') !== text) window.localStorage.setItem('stream_quality', text);
        } catch (err) {
        }
    }

    function parseInternalRaw(raw) {
        if (typeof raw !== 'string') return null;
        var match = raw.replace(/\s+/g, '').match(/^(4320|2160|1440|1080|720|480|360|240|144)$/);
        return match ? parseInt(match[1], 10) : null;
    }

    function internalQualityHeight() {
        var raw = null;
        try {
            if (window.localStorage) raw = window.localStorage.getItem('stream_quality');
        } catch (err) {
        }
        var height = parseInternalRaw(raw);
        if (height) return height;
        try {
            if (window.sessionStorage) raw = window.sessionStorage.getItem('stream_quality');
        } catch (err) {
            return null;
        }
        return parseInternalRaw(raw);
    }

    var spyCandidate = null;
    var spyCandidateSince = 0;
    function spyInternalQuality() {
        if (!storedQuality || isAutoLabel(storedQuality) || !qualityHeight(storedQuality)) return;
        var height = internalQualityHeight();
        if (!height) { spyCandidate = null; return; }
        if (qualityHeight(storedQuality) === height) { spyCandidate = null; return; }
        if (qualityHeight(storedQuality) > 1080 && height === 1080) { spyCandidate = null; return; }
        if (currentVideo && Date.now() - getInfo(currentVideo).time < 3000) { spyCandidate = null; return; }
        var now = Date.now();
        if (spyCandidate !== height) { spyCandidate = height; spyCandidateSince = now; return; }
        if (now - spyCandidateSince < 3000) return;
        spyCandidate = null;
        storedQuality = height + 'p';
        storeValue(KEY_QUALITY, storedQuality);
    }

    function findQualityMenuItem() {
        if (!storedQuality || isAutoLabel(storedQuality)) return null;
        var wanted = qualityKey(storedQuality);
        if (!wanted) return null;
        var candidates = null;
        try {
            candidates = document.querySelectorAll('[role="menuitem"],[role="menuitemradio"],[role="option"],[role="radio"],button,[class*="quality" i] [role],li');
        } catch (err) {
            return null;
        }
        if (!candidates) return null;
        var scopedFallback = null;
        var bestLower = null;
        var bestLowerHeight = 0;
        for (var i = 0; i < candidates.length; i++) {
            var el = candidates[i];
            if (!el || el.isConnected === false) continue;
            var label = normalizeLabel(el.textContent || '');
            if (!label || !isQualityLabel(label)) continue;
            try {
                var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
                if (rect && !(rect.width > 0 && rect.height > 0)) continue;
                if (rect && (rect.bottom <= 0 || rect.right <= 0 || rect.top >= window.innerHeight || rect.left >= window.innerWidth)) continue;
                var style = window.getComputedStyle ? window.getComputedStyle(el) : null;
                if (style && (style.visibility === 'hidden' || style.display === 'none' || parseFloat(style.opacity) === 0 || style.pointerEvents === 'none')) continue;
                if (el.disabled === true) continue;
                try {
                    if (el.getAttribute && el.getAttribute('aria-disabled') === 'true') continue;
                } catch (err) {
                }
                var ancestor = el.parentElement;
                var hiddenAncestor = false;
                while (ancestor && !hiddenAncestor) {
                    var aStyle = window.getComputedStyle ? window.getComputedStyle(ancestor) : null;
                    if (aStyle && (aStyle.visibility === 'hidden' || aStyle.display === 'none' || parseFloat(aStyle.opacity) === 0)) hiddenAncestor = true;
                    if (!hiddenAncestor && aStyle && /(hidden|auto|scroll)/.test(aStyle.overflow + ' ' + aStyle.overflowX + ' ' + aStyle.overflowY) && rect && ancestor.getBoundingClientRect) {
                        var aRect = ancestor.getBoundingClientRect();
                        if (rect.bottom <= aRect.top || rect.top >= aRect.bottom || rect.right <= aRect.left || rect.left >= aRect.right) hiddenAncestor = true;
                    }
                    ancestor = ancestor.parentElement;
                }
                if (hiddenAncestor) continue;
            } catch (err) {
                continue;
            }
            var inMenu = false;
            try {
                inMenu = !!(el.closest && el.closest('[role="menu"],[role="dialog"],[role="listbox"],[class*="quality" i],[class*="settings" i],[data-testid*="quality" i]'));
            } catch (err) {
            }
            if (qualityKey(label) === wanted) {
                if (inMenu) return el;
                continue;
            }
            if (wanted.indexOf('source') !== -1 && /source/i.test(label)) {
                if (inMenu && !scopedFallback) scopedFallback = el;
            }
            if (qualityHeight(label) && qualityHeight(label) === qualityHeight(storedQuality)) {
                if (inMenu && !scopedFallback) scopedFallback = el;
            }
            var itemHeight = qualityHeight(label);
            if (inMenu && itemHeight && qualityHeight(storedQuality) && itemHeight < qualityHeight(storedQuality) && itemHeight > bestLowerHeight) {
                bestLowerHeight = itemHeight;
                bestLower = el;
            }
        }
        return scopedFallback || bestLower;
    }

    function playerQualityMatches(scope) {
        if (!scope || !storedQuality) return null;
        var wantedKey = qualityKey(storedQuality);
        var wantedHeight = qualityHeight(storedQuality);
        var values = [];
        var getters = ['getQuality', 'getCurrentQuality', 'getQualityLevel'];
        for (var gi = 0; gi < getters.length; gi++) {
            try {
                if (typeof scope[getters[gi]] === 'function') values.push(scope[getters[gi]]());
            } catch (err) {
            }
        }
        try { if (scope.quality !== undefined) values.push(scope.quality); } catch (err) {
        }
        try { if (scope.currentQuality !== undefined) values.push(scope.currentQuality); } catch (err) {
        }
        var sawValue = false;
        for (var vi = 0; vi < values.length; vi++) {
            var value = values[vi];
            if (value === null || value === undefined) continue;
            sawValue = true;
            if (typeof value === 'string') {
                if (qualityKey(value) === wantedKey) return true;
                if (wantedHeight && qualityHeight(value) === wantedHeight) return true;
                continue;
            }
            if (typeof value === 'object') {
                var name = value.name || value.label || '';
                if (name && qualityKey(String(name)) === wantedKey) return true;
                if (wantedHeight && typeof value.height === 'number' && value.height === wantedHeight) return true;
                continue;
            }
            if (typeof value === 'number' && wantedHeight && value === wantedHeight) return true;
        }
        return sawValue ? false : null;
    }

    function collectPlayerScopes(video) {
        var scopes = [];
        try {
            var win = window;
            if (win) scopes.push(win.player, win.videoPlayer, win.kickPlayer, win._player);
            if (video && video.player) scopes.push(video.player);
        } catch (err) {
        }
        try {
            var vjs = window.videojs;
            if (typeof vjs === 'function' && typeof vjs.getPlayer === 'function') scopes.push(vjs.getPlayer(video));
        } catch (err) {
        }
        try {
            var vjsAll = window.videojs;
            if (typeof vjsAll === 'function' && typeof vjsAll.getAllPlayers === 'function') scopes.push(vjsAll.getAllPlayers()[0]);
        } catch (err) {
        }
        return scopes;
    }

    function tryPlayerQuality(video) {
        if (!video || !storedQuality || isAutoLabel(storedQuality)) return false;
        var scopes = collectPlayerScopes(video);
        for (var i = 0; i < scopes.length; i++) {
            var scope = scopes[i];
            if (!scope) continue;
            try {
                var triedSetter = false;
                if (typeof scope.setQuality === 'function') {
                    triedSetter = true;
                    scope.setQuality(storedQuality);
                    if (playerQualityMatches(scope) === true) return true;
                }
                if (!triedSetter && typeof scope.setQualityLevel === 'function') {
                    triedSetter = true;
                    scope.setQualityLevel(storedQuality);
                    if (playerQualityMatches(scope) === true) return true;
                }
                if (!triedSetter && typeof scope.setCurrentQuality === 'function') {
                    triedSetter = true;
                    scope.setCurrentQuality(storedQuality);
                    if (playerQualityMatches(scope) === true) return true;
                }
                var levels = scope.levels;
                if (levels && typeof levels === 'function') levels = levels();
                if (Array.isArray(levels)) {
                    var matchedLevel = null;
                    for (var j = 0; j < levels.length; j++) {
                        var level = levels[j];
                        if (!level) continue;
                        var levelKey = qualityKey(level.label || level.name || (level.height ? level.height + 'p' : ''));
                        if (levelKey && (levelKey === qualityKey(storedQuality) || (level.height && qualityHeight(storedQuality) === level.height))) matchedLevel = level;
                    }
                    if (matchedLevel) {
                        for (var k2 = 0; k2 < levels.length; k2++) {
                            if (levels[k2]) levels[k2].enabled = levels[k2] === matchedLevel;
                        }
                        if (playerQualityMatches(scope) === true) return true;
                        continue;
                    }
                }
            } catch (err) {
            }
        }
        return false;
    }

    function tryApplyQuality(video) {
        if (!video || !storedQuality || isAutoLabel(storedQuality)) return false;
        var info = getInfo(video);
        var key = qualityKey(storedQuality);
        if (info.qualityAppliedFor === key) {
            if (!qualityHeight(storedQuality)) return true;
            var scopesNow = collectPlayerScopes(video);
            var verdict = null;
            for (var si = 0; si < scopesNow.length; si++) {
                var scopeNow = scopesNow[si];
                if (!scopeNow) continue;
                var scopeVerdict = playerQualityMatches(scopeNow);
                if (scopeVerdict === true) { verdict = true; break; }
                if (scopeVerdict === false) verdict = false;
            }
            if (verdict === true) return true;
            var internalNow = internalQualityHeight();
            if (verdict === null && internalNow && internalNow === qualityHeight(storedQuality)) return true;
            info.qualityAppliedFor = null;
            info.qualityAttemptedFor = null;
        }
        if (tryPlayerQuality(video)) {
            info.qualityAppliedFor = key;
            return true;
        }
        if (info.pendingVerifyFor === key) {
            var pendingInternal = internalQualityHeight();
            if (pendingInternal && pendingInternal !== info.pendingInternalBefore && (!qualityHeight(storedQuality) || pendingInternal === qualityHeight(storedQuality))) {
                info.qualityAppliedFor = key;
                info.pendingVerifyFor = null;
                return true;
            }
        }
        if (info.qualityAttemptedFor === key) return false;
        var item = findQualityMenuItem();
        if (!item || typeof item.click !== 'function') return false;
        var clickedLabel = normalizeLabel(item.textContent || '');
        var clickedKey = qualityKey(clickedLabel);
        var clickedHeight = qualityHeight(clickedLabel);
        var heightMatch = clickedHeight && qualityHeight(storedQuality) && clickedHeight === qualityHeight(storedQuality);
        var sourceMatch = !qualityHeight(storedQuality) && clickedKey && clickedKey.indexOf('source') !== -1 && key.indexOf('source') !== -1;
        var isMatch = clickedKey === key || heightMatch || sourceMatch;
        var isLower = !isMatch && clickedHeight && qualityHeight(storedQuality) && clickedHeight < qualityHeight(storedQuality);
        if (!isMatch && !isLower) return false;
        if (isLower) {
            if (Date.now() - info.time < 4000) return false;
            if (info.lowerClickedFor === key) return false;
        }
        var internalBefore = internalQualityHeight();
        var ariaBefore = false;
        try {
            ariaBefore = !!(item.getAttribute && (item.getAttribute('aria-checked') === 'true' || item.getAttribute('aria-selected') === 'true'));
        } catch (err) {
        }
        try {
            item.click();
        } catch (err) {
            if (isMatch) info.qualityAttemptedFor = key;
            return false;
        }
        if (isLower) {
            info.lowerClickedFor = key;
            return false;
        }
        info.qualityAttemptedFor = key;
        info.pendingVerifyFor = key;
        info.pendingInternalBefore = internalBefore;
        var internalAfter = internalQualityHeight();
        var ariaAfter = false;
        try {
            ariaAfter = !!(item.getAttribute && (item.getAttribute('aria-checked') === 'true' || item.getAttribute('aria-selected') === 'true'));
        } catch (err) {
        }
        var internalChanged = internalAfter && internalAfter !== internalBefore && (!qualityHeight(storedQuality) || internalAfter === qualityHeight(storedQuality));
        if ((ariaAfter && !ariaBefore) || internalChanged) {
            info.qualityAppliedFor = key;
            info.pendingVerifyFor = null;
            return true;
        }
        return false;
    }

    function scheduleQuality(video) {
        if (!video || !storedQuality || isAutoLabel(storedQuality)) return;
        var info = getInfo(video);
        clearTimerList(info.qualityTimers);
        var delays = [300, 1000, 2500, 5000];
        var gen = info.gen;
        for (var i = 0; i < delays.length; i++) {
            (function (delay) {
                var timer = setTimeout(function () {
                    var current = infos.get(video);
                    if (!current || current.gen !== gen) return;
                    if (video.isConnected === false) return;
                    tryApplyQuality(video);
                }, delay);
                if (!info.qualityTimers) info.qualityTimers = [];
                info.qualityTimers.push(timer);
            })(delays[i]);
        }
    }

    function saveQuality(label) {
        spyCandidate = null;
        var normalized = normalizeLabel(label);
        if (!normalized || !isQualityLabel(normalized)) return;
        if (isAutoLabel(normalized)) {
            storedQuality = null;
            storeValue(KEY_QUALITY, null);
            try {
                if (window.sessionStorage) window.sessionStorage.removeItem('stream_quality');
            } catch (err) {
            }
            try {
                if (window.localStorage) window.localStorage.removeItem('stream_quality');
            } catch (err) {
            }
            return;
        }
        storedQuality = normalized;
        storeValue(KEY_QUALITY, normalized);
        seedKickQuality();
    }

    function resetVideo(video) {
        var info = getInfo(video);
        clearTimers(info);
        if (info.restoreTimers) info.restoreTimers = [];
        if (info.mediaTimers) info.mediaTimers = [];
        if (info.qualityTimers) info.qualityTimers = [];
        info.gen = (info.gen || 0) + 1;
        info.seekedUuid = null;
        info.landedUuid = null;
        info.qualityAttemptedFor = null;
        info.pendingVerifyFor = null;
        info.pendingInternalBefore = null;
        info.lowerClickedFor = null;
        spyCandidate = null;
        spyCandidateSince = 0;
        info.restoredUuid = null;
        info.qualityAppliedFor = null;
        info.restoreTarget = null;
        info.restoreAt = null;
        info.userSet = false;
        info.userSetVolume = false;
        info.userSetRate = false;
        info.guardVolumeCount = 0;
        info.guardVolumeValue = null;
        info.guardRateCount = 0;
        info.guardRateValue = null;
        info.time = Date.now();
        return info;
    }

    function initVideo(video, uuid) {
        if (!video || !uuid) return;
        var info = getInfo(video);
        var isNewContext = currentVideo !== video || currentUuid !== uuid;
        currentVideo = video;
        currentUuid = uuid;
        if (!isNewContext && info.restoredUuid === uuid) return;
        if (isNewContext) {
            resetVideo(video);
            info = getInfo(video);
        }
        seedKickQuality();
        applyMediaSettings(video);
        reinforceMediaSettings(video);
        scheduleRestore(video, uuid);
        scheduleQuality(video);
    }

    function pickVideo() {
        var videos = null;
        try {
            videos = document.querySelectorAll('video');
        } catch (err) {
            return null;
        }
        if (!videos || !videos.length) return null;
        var i;
        var video;
        i = 0;
        var best = null;
        var bestScore = -1;
        for (i = 0; i < videos.length; i++) {
            video = videos[i];
            if (!video || video.isConnected === false) continue;
            var score = 0;
            if (typeof video.duration === 'number' && isFinite(video.duration) && video.duration > 60) score += 4;
            if (video.videoWidth >= 480) score += 2;
            if (video.paused !== true && video.ended !== true) score += 1;
            if (video.readyState >= 2) score += 1;
            if (video === currentVideo) score += 3;
            if (video.loop === true) score -= 3;
            if (video.muted === true) score -= 1;
            if (score > bestScore) {
                bestScore = score;
                best = video;
            }
        }
        if (best) return best;
        for (i = 0; i < videos.length; i++) {
            video = videos[i];
            if (video && video.isConnected !== false) return video;
        }
        return null;
    }

    function scan() {
        var uuid = currentUuidFromUrl();
        if (!uuid) {
            if (currentUuid) {
                flushCurrent(true);
                currentUuid = null;
                currentVideo = null;
            }
            return;
        }
        var video = pickVideo();
        if (!video) return;
        if (currentUuid && currentUuid !== uuid) flushCurrent(true);
        initVideo(video, uuid);
    }

    function scheduleScan() {
        if (scanRafPending) return;
        scanRafPending = true;
        var run = function () {
            scanRafPending = false;
            scan();
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
        else setTimeout(run, 16);
    }

    function onMediaEvent(event) {
        var video = event.target;
        if (!video || video.tagName !== 'VIDEO') return;
        var uuid = currentUuidFromUrl();
        if (!uuid) return;
        if (event.type === 'timeupdate') {
            if (video === currentVideo) savePosition(video, uuid, false);
            return;
        }
        if (event.type === 'pause') {
            if (video === currentVideo) savePosition(video, uuid, true);
            return;
        }
        if (event.type === 'ended') {
            if (video === currentVideo) savePosition(video, uuid, true);
            return;
        }
        if (event.type === 'volumechange') {
            if (video !== currentVideo) return;
            var info = getInfo(video);
            if (consumeExpected(expectedVolume, video, video.volume, info)) {
                var pendingMuted = expectedMuted.get(video);
                if (pendingMuted && video.muted === pendingMuted.value) expectedMuted.delete(video);
                try {
                    if (storedMuted !== null && video.muted !== storedMuted) {
                        expectedMuted.set(video, { value: storedMuted, time: Date.now(), gen: info.gen });
                        video.muted = storedMuted;
                    }
                } catch (err) {
                    expectedMuted.delete(video);
                }
                return;
            }
            if (consumeExpected(expectedMuted, video, video.muted, info)) return;
            if (Date.now() - info.time < 1200 && !info.userSetVolume && (storedVolume !== null || storedMuted !== null)) {
                if (info.guardVolumeCount && video.volume !== info.guardVolumeValue) {
                    info.userSetVolume = true;
                    info.userSet = true;
                } else {
                    info.guardVolumeCount = 1;
                    info.guardVolumeValue = video.volume;
                    applyVolumeAndMute(video);
                    return;
                }
            }
            info.userSet = true;
            info.userSetVolume = true;
            if (typeof video.volume === 'number' && video.volume >= 0 && video.volume <= 1) {
                storedVolume = video.volume;
                storeValue(KEY_VOLUME, storedVolume);
            }
            if (typeof video.muted === 'boolean') {
                storedMuted = video.muted;
                storeValue(KEY_MUTED, storedMuted);
            }
            return;
        }
        if (event.type === 'ratechange') {
            if (video !== currentVideo) return;
            var rateInfo = getInfo(video);
            if (consumeExpected(expectedRate, video, video.playbackRate, rateInfo)) return;
            if (Date.now() - rateInfo.time < 1200 && !rateInfo.userSetRate && storedSpeed !== null) {
                if (rateInfo.guardRateCount && video.playbackRate !== rateInfo.guardRateValue) {
                    rateInfo.userSetRate = true;
                    rateInfo.userSet = true;
                } else {
                    rateInfo.guardRateCount = 1;
                    rateInfo.guardRateValue = video.playbackRate;
                    applySpeed(video);
                    return;
                }
            }
            rateInfo.userSet = true;
            rateInfo.userSetRate = true;
            if (typeof video.playbackRate === 'number' && video.playbackRate > 0 && video.playbackRate <= 4) {
                storedSpeed = video.playbackRate;
                storeValue(KEY_SPEED, storedSpeed);
            }
            return;
        }
        if (event.type === 'seeking') {
            if (video === currentVideo || pickVideo() === video) {
                var seekInfo = getInfo(video);
                var expectedSeek = seekInfo.restoreAt && Date.now() - seekInfo.restoreAt < 750 && Math.abs(video.currentTime - seekInfo.restoreTarget) <= 1;
                var recentInput = Date.now() - lastInputAt < 1500;
                if (!expectedSeek && (video.currentTime > 2 || recentInput && (seekInfo.landedUuid === uuid || !seekInfo.restoreAt))) seekInfo.seekedUuid = uuid;
            }
            return;
        }
        if (currentVideo !== video || currentUuid !== uuid) {
            if (!currentVideo || currentVideo.isConnected === false || pickVideo() === video) initVideo(video, uuid);
            return;
        }
        if (event.type === 'loadedmetadata' || event.type === 'canplay') {
            applyMediaSettings(video);
            scheduleRestore(video, uuid);
            tryApplyQuality(video);
        }
        if (event.type === 'emptied') {
            var fresh = resetVideo(video);
            fresh.restoredUuid = null;
            fresh.qualityAppliedFor = null;
            applyMediaSettings(video);
            scheduleRestore(video, uuid);
            scheduleQuality(video);
        }
    }

    function onDocumentClick(event) {
        var target = event.target;
        if (!target || typeof target.closest !== 'function') return;
        var el = null;
        try {
            el = target.closest('[role="menuitem"],[role="menuitemradio"],[role="option"],[role="radio"],button,li,a');
        } catch (err) {
            return;
        }
        if (!el) el = target;
        var label = normalizeLabel(el.textContent || '');
        if (!label || !isQualityLabel(label)) return;
        var inMenu = false;
        try {
            inMenu = !!(el.closest('[role="menu"],[role="dialog"],[role="listbox"],[class*="quality" i],[class*="settings" i],[data-testid*="quality" i]'));
        } catch (err) {
            inMenu = false;
        }
        if (!inMenu && !/\b(2160|1440|1080|720|480|360|240|144)p\d{0,3}\b/i.test(label) && !/^auto\b/i.test(label)) return;
        var internalBeforeClick = internalQualityHeight();
        saveQuality(label);
        if (currentVideo) {
            var info = getInfo(currentVideo);
            info.qualityAppliedFor = null;
            info.qualityAttemptedFor = null;
            if (isAutoLabel(label)) {
                info.pendingVerifyFor = null;
            } else {
                info.pendingVerifyFor = qualityKey(label);
                info.pendingInternalBefore = internalBeforeClick;
            }
        }
    }

    function onVisibilityChange() {
        if (document.hidden) flushCurrent(true);
        else scheduleScan();
    }

    function onFlushEvent() {
        flushCurrent(true);
    }

    function nodeHasVideo(node) {
        if (!node || node.nodeType !== 1) return false;
        var tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
        if (tag === 'VIDEO') return true;
        if (typeof node.querySelector === 'function') {
            try {
                return !!node.querySelector('video');
            } catch (err) {
                return false;
            }
        }
        return false;
    }

    function onMutations(records) {
        for (var i = 0; i < records.length; i++) {
            var added = records[i].addedNodes;
            for (var j = 0; added && j < added.length; j++) {
                if (nodeHasVideo(added[j])) {
                    scheduleScan();
                    return;
                }
            }
        }
    }

    function ensureObserver() {
        if (observer || typeof MutationObserver !== 'function') return;
        var root = document.body || document.documentElement;
        if (!root) return;
        observer = new MutationObserver(onMutations);
        observer.observe(root, { childList: true, subtree: true });
    }

    var historyHooked = false;
    function hookHistory() {
        if (historyHooked) return;
        historyHooked = true;
        try {
            window.addEventListener('popstate', function () { pollUrl(); scheduleScan(); });
        } catch (err) {
            return;
        }
        try {
            var originalPush = window.history.pushState;
            var originalReplace = window.history.replaceState;
            if (typeof originalPush === 'function') {
                window.history.pushState = function () {
                    var result = originalPush.apply(this, arguments);
                    pollUrl();
                    scheduleScan();
                    return result;
                };
            }
            if (typeof originalReplace === 'function') {
                window.history.replaceState = function () {
                    var result = originalReplace.apply(this, arguments);
                    pollUrl();
                    scheduleScan();
                    return result;
                };
            }
        } catch (err) {
        }
    }

    function pollUrl() {
        spyInternalQuality();
        var uuid = currentUuidFromUrl();
        if (uuid !== currentUuid) {
            if (currentUuid) flushCurrent(true);
            currentUuid = uuid;
            if (currentVideo) resetVideo(currentVideo);
            scheduleScan();
        }
    }

    function clearMemory() {
        spyCandidate = null;
        spyCandidateSince = 0;
        positions = {};
        storedVolume = null;
        storedMuted = null;
        storedSpeed = null;
        storedQuality = null;
        storeValue(KEY_POSITIONS, positions);
        storeValue(KEY_VOLUME, null);
        storeValue(KEY_MUTED, null);
        storeValue(KEY_SPEED, null);
        storeValue(KEY_QUALITY, null);
        try {
            if (window.sessionStorage) window.sessionStorage.removeItem('stream_quality');
        } catch (err) {
        }
        try {
            if (window.localStorage) window.localStorage.removeItem('stream_quality');
        } catch (err) {
        }
    }

    var lastInputAt = 0;
    function onUserInput() { lastInputAt = Date.now(); }
    document.addEventListener('mousedown', onUserInput, { capture: true });
    document.addEventListener('touchstart', onUserInput, { capture: true });
    document.addEventListener('keydown', onUserInput, { capture: true });
    document.addEventListener('loadedmetadata', onMediaEvent, { capture: true });
    document.addEventListener('canplay', onMediaEvent, { capture: true });
    document.addEventListener('timeupdate', onMediaEvent, { capture: true });
    document.addEventListener('pause', onMediaEvent, { capture: true });
    document.addEventListener('ended', onMediaEvent, { capture: true });
    document.addEventListener('emptied', onMediaEvent, { capture: true });
    document.addEventListener('volumechange', onMediaEvent, { capture: true });
    document.addEventListener('ratechange', onMediaEvent, { capture: true });
    document.addEventListener('seeking', onMediaEvent, { capture: true });
    document.addEventListener('click', onDocumentClick, { capture: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('pagehide', onFlushEvent);
    window.addEventListener('beforeunload', onFlushEvent);

    try {
        if (typeof GM_registerMenuCommand === 'function') {
            GM_registerMenuCommand('Reset Kick Optimizer memory', clearMemory);
        }
    } catch (err) {
    }

    seedKickQuality();
    hookHistory();
    ensureObserver();
    scan();
    urlTimer = setInterval(pollUrl, 500);
})();
