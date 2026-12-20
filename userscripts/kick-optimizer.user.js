// ==UserScript==
// @name        Kick Optimizer
// @namespace   kick-optimizer
// @version     1.2.6
// @description Position memory for recorded Kick videos, plus highest quality and volume, mute, and speed memory for live and recorded videos, with instant animations.
// @match       *://kick.com/*
// @grant       GM_getValue
// @grant       GM_setValue
// @grant       GM_registerMenuCommand
// @grant       GM_addStyle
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
    var KEY_HIGHEST_QUALITY = 'kick-optimizer.highestQuality';
    var KEY_HIGHEST_VOLUME = 'kick-optimizer.highestVolume';
    var KEY_MIGRATION_123 = 'kick-optimizer.migration123Done';
    var SAVE_INTERVAL_MS = 1000;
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
    var highestQuality = loadValue(KEY_HIGHEST_QUALITY, true);
    if (typeof highestQuality !== 'boolean') highestQuality = true;
    var highestVolume = loadValue(KEY_HIGHEST_VOLUME, true);
    if (typeof highestVolume !== 'boolean') highestVolume = true;
    if (loadValue(KEY_MIGRATION_123, false) !== true && highestVolume === false && storedVolume === 0.5 && storedMuted === false) {
        highestVolume = true;
        storedVolume = null;
        storedMuted = null;
        storeValue(KEY_HIGHEST_VOLUME, true);
        storeValue(KEY_VOLUME, null);
        storeValue(KEY_MUTED, null);
        storeValue(KEY_MIGRATION_123, true);
    }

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
            info = { time: Date.now(), readyAt: null, menuOpenAt: null, userSet: false, userSetVolume: false, userSetRate: false, guardVolumeCount: 0, guardVolumeValue: null, guardRateCount: 0, guardRateValue: null, seekedUuid: null, landedUuid: null, restoreTarget: null, restoreAt: null, gen: 0, timers: [], restoreTimers: [], mediaTimers: [], qualityTimers: [], restoredUuid: null, qualityAppliedFor: null, qualityVerified: false, qualityClicks: 0, restoreAttempts: 0, qualityPollAt: 0 };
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
        var clipMatch = text.match(/\/clips\/(clip_[^/?#]+)/);
        if (clipMatch && clipMatch[1]) return clipMatch[1];
        var queryMatch = text.match(/[?&]clip=(clip_[^/?#]+)/);
        if (queryMatch && queryMatch[1]) return queryMatch[1];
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
        try {
            var stored = loadValue(KEY_POSITIONS, null);
            if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
                var storedKeys = Object.keys(stored);
                for (var i = 0; i < storedKeys.length; i++) {
                    if (!Object.prototype.hasOwnProperty.call(positions, storedKeys[i]) && isFiniteNumber(stored[storedKeys[i]])) positions[storedKeys[i]] = stored[storedKeys[i]];
                }
                prunePositions();
            }
        } catch (err) {
        }
        storeValue(KEY_POSITIONS, positions);
    }

    function refreshPositions() {
        var stored = loadValue(KEY_POSITIONS, null);
        if (stored && typeof stored === 'object' && !Array.isArray(stored)) positions = stored;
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
            if (isFiniteNumber(previewDuration) && previewDuration <= 60 && video.loop === true) return;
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
            if (!isFiniteNumber(time)) return;
            if (!isFiniteNumber(duration)) return;
            if (time < MIN_RESTORE_SECONDS) {
                if (getInfo(video).seekedUuid === uuid && Object.prototype.hasOwnProperty.call(positions, uuid)) {
                    delete positions[uuid];
                    lastSaveAt = now;
                    writePositions();
                }
                return;
            }
            if (isFiniteNumber(duration) && duration > 0 && duration - time < END_MARGIN_SECONDS) {
                if (Object.prototype.hasOwnProperty.call(positions, uuid)) {
                    delete positions[uuid];
                    lastSaveAt = now;
                    writePositions();
                }
                return;
            }
            if (Object.prototype.hasOwnProperty.call(positions, uuid) && getInfo(video).landedUuid !== uuid && getInfo(video).seekedUuid !== uuid) return;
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
        var current = video.currentTime;
        if (isFiniteNumber(current) && Math.abs(current - target) <= 1.5) { info.landedUuid = uuid; info.seekedUuid = null; return true; }
        if (info.seekedUuid === uuid) return true;
        if (info.landedUuid === uuid) {
            if (!isFiniteNumber(current) || current >= target - 1.5) return true;
            info.landedUuid = null;
        }
        try {
            info.restoreTarget = target;
            info.restoreAt = Date.now();
            info.restoreAttempts = (info.restoreAttempts || 0) + 1;
            var inst = info.restoreAttempts > 1 ? findPlayerInstance(video) : null;
            var seeked = false;
            if (inst && typeof inst.seekTo === 'function') {
                try {
                    inst.seekTo(target);
                } catch (err) {
                }
                seeked = isFiniteNumber(video.currentTime) && Math.abs(video.currentTime - target) <= 1.5;
            }
            if (!seeked) video.currentTime = target;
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
        var targetVolume = highestVolume ? 1 : storedVolume;
        var targetMuted = highestVolume ? false : storedMuted;
        try {
            if (targetVolume !== null && video.volume !== targetVolume) {
                expectedVolume.set(video, { value: targetVolume, time: Date.now(), gen: info.gen });
                video.volume = targetVolume;
            }
        } catch (err) {
            expectedVolume.delete(video);
        }
        try {
            if (targetMuted !== null && video.muted !== targetMuted) {
                expectedMuted.set(video, { value: targetMuted, time: Date.now(), gen: info.gen });
                video.muted = targetMuted;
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

    var playerInstances = new WeakMap();
    var playerMissAt = new WeakMap();

    function reactKeyOf(el, prefix) {
        try {
            var keys = Object.getOwnPropertyNames(el);
            for (var i = 0; i < keys.length; i++) {
                if (keys[i].indexOf(prefix) === 0) return keys[i];
            }
        } catch (err) {
        }
        return null;
    }

    function isPlayerInstance(obj) {
        try {
            return !!(obj && (typeof obj === 'object' || typeof obj === 'function') && typeof obj.getQualities === 'function' && typeof obj.setQuality === 'function');
        } catch (err) {
            return false;
        }
    }

    function findPlayerInstance(video) {
        if (!video) return null;
        var cachedEntry = null;
        try {
            cachedEntry = playerInstances.get(video);
        } catch (err) {
        }
        if (cachedEntry && cachedEntry.inst) {
            if (isPlayerInstance(cachedEntry.inst) && cachedEntry.gen === getInfo(video).gen && Date.now() - (cachedEntry.at || 0) < 30000) return cachedEntry.inst;
            try {
                playerInstances.delete(video);
            } catch (err) {
            }
        }
        var missAt = 0;
        try {
            missAt = playerMissAt.get(video) || 0;
        } catch (err) {
        }
        if (missAt && Date.now() - missAt < 5000) return null;
        var inst = locatePlayerInstance(video);
        try {
            if (inst) playerInstances.set(video, { inst: inst, at: Date.now(), gen: getInfo(video).gen });
            else playerMissAt.set(video, Date.now());
        } catch (err) {
        }
        return inst;
    }

    function locatePlayerInstance(video) {
        try {
            var el = video;
            for (var lvl = 0; lvl < 6 && el; lvl++) {
                var fiberKey = reactKeyOf(el, '__reactFiber$');
                var fiber = fiberKey ? el[fiberKey] : null;
                var sn = fiber ? fiber.stateNode : null;
                if (sn) {
                    var snKey = reactKeyOf(sn, '__reactFiber$');
                    var rootFiber = snKey ? sn[snKey] : fiber;
                    var cand = null;
                    try {
                        var c1 = rootFiber && rootFiber.child;
                        var c2 = c1 && c1.child;
                        var c3 = c2 && c2.sibling;
                        if (c3 && c3.pendingProps) cand = c3.pendingProps.videoPlayer;
                    } catch (err) {
                    }
                    if (isPlayerInstance(cand)) return cand;
                }
                el = el.parentElement;
            }
        } catch (err) {
        }
        try {
            var roots = [];
            var rootEl = video;
            for (var rl = 0; rl < 4 && rootEl; rl++) {
                var propsKey = reactKeyOf(rootEl, '__reactProps$');
                if (propsKey) roots.push(rootEl[propsKey]);
                var fKey = reactKeyOf(rootEl, '__reactFiber$');
                var fib = fKey ? rootEl[fKey] : null;
                var depth = 0;
                while (fib && depth < 40) {
                    if (fib.memoizedProps) roots.push(fib.memoizedProps);
                    if (fib.stateNode) roots.push(fib.stateNode);
                    var hook = fib.memoizedState;
                    var hd = 0;
                    while (hook && hd < 25) {
                        if (hook.memoizedState && typeof hook.memoizedState === 'object') roots.push(hook.memoizedState);
                        hook = hook.next;
                        hd++;
                    }
                    fib = fib.return;
                    depth++;
                }
                rootEl = rootEl.parentElement;
                if (roots.length > 400) break;
            }
            var seen = new Set();
            var queue = [];
            var queueHead = 0;
            for (var ri2 = 0; ri2 < roots.length; ri2++) {
                var rootValue = roots[ri2];
                if (rootValue && (typeof rootValue === 'object' || typeof rootValue === 'function') && !seen.has(rootValue)) {
                    seen.add(rootValue);
                    queue.push({ v: rootValue, d: 0 });
                }
            }
            var scanned = 0;
            while (queueHead < queue.length && scanned < 4000) {
                var cur = queue[queueHead++];
                var obj = cur.v;
                scanned++;
                if (isPlayerInstance(obj)) return obj;
                if (cur.d < 6) {
                    var keys = [];
                    try {
                        keys = Object.keys(obj);
                    } catch (err) {
                        continue;
                    }
                    for (var ki = 0; ki < keys.length && ki < 50; ki++) {
                        if (keys[ki] === '__proto__') continue;
                        var cv = null;
                        try {
                            cv = obj[keys[ki]];
                        } catch (err) {
                            continue;
                        }
                        if (cv && (typeof cv === 'object' || typeof cv === 'function') && !seen.has(cv)) {
                            seen.add(cv);
                            queue.push({ v: cv, d: cur.d + 1 });
                        }
                    }
                }
            }
        } catch (err) {
        }
        return null;
    }

    function pickInstanceQuality(inst, effective) {
        var levels = null;
        try {
            levels = inst.getQualities();
        } catch (err) {
            return null;
        }
        if (!Array.isArray(levels) || !levels.length) return null;
        if (effective === 'highest') {
            var best = null;
            var bestScore = -1;
            for (var i = 0; i < levels.length; i++) {
                var lv = levels[i];
                if (!lv) continue;
                var h = typeof lv.height === 'number' ? lv.height : qualityHeight(lv.name || lv.label || '');
                var br = typeof lv.bitrate === 'number' ? lv.bitrate : 0;
                if (!h && !br) continue;
                var score = h * 1000000 + br;
                if (score > bestScore) {
                    bestScore = score;
                    best = lv;
                }
            }
            return best;
        }
        var wantKey = qualityKey(effective);
        var wantH = qualityHeight(effective);
        for (var j = 0; j < levels.length; j++) {
            var entry = levels[j];
            if (!entry) continue;
            var nm = entry.name || entry.label || '';
            if (wantKey && qualityKey(nm) === wantKey) return entry;
            if (wantH && typeof entry.height === 'number' && entry.height === wantH) return entry;
            if (wantH && qualityHeight(nm) === wantH) return entry;
        }
        return null;
    }

    function instanceQualityMatches(inst, target) {
        var current = null;
        try {
            current = typeof inst.getQuality === 'function' ? inst.getQuality() : null;
        } catch (err) {
            return false;
        }
        if (!current || !target) return false;
        if (current === target) return true;
        if (target.name && current.name) return current.name === target.name;
        return !!(target.height && current.height && target.height === current.height);
    }

    function tryInstanceQuality(video) {
        var effective = effectiveQuality();
        if (!video || !effective) return false;
        var info = getInfo(video);
        var key = qualityKey(effective);
        var inst = findPlayerInstance(video);
        if (!inst) return false;
        var target = pickInstanceQuality(inst, effective);
        if (!target) return false;
        try {
            if (typeof inst.isAutoQualityMode === 'function' && typeof inst.setAutoQualityMode === 'function' && inst.isAutoQualityMode()) inst.setAutoQualityMode(false);
        } catch (err) {
        }
        if (instanceQualityMatches(inst, target)) {
            info.instancePendingFor = null;
            return true;
        }
        var now = Date.now();
        if (info.instancePendingFor === key && now - (info.instancePendingAt || 0) < 3000) return 'pending';
        if (info.instancePendingFor === key && (info.instanceIssues || 0) >= 3) return false;
        if (info.instancePendingFor !== key) info.instanceIssues = 0;
        info.instanceIssues = (info.instanceIssues || 0) + 1;
        info.instancePendingFor = key;
        info.instancePendingAt = now;
        try {
            inst.setQuality(target);
        } catch (err) {
            try {
                inst.setQuality(target.name || (target.height + 'p'));
            } catch (err2) {
                return false;
            }
        }
        if (instanceQualityMatches(inst, target)) {
            info.instancePendingFor = null;
            return true;
        }
        return 'pending';
    }

    function applyInstanceVolume(video) {
        if (!video) return;
        var info = getInfo(video);
        if (info.userSetVolume) return;
        var targetVolume = highestVolume ? 1 : storedVolume;
        var targetMuted = highestVolume ? false : storedMuted;
        if (targetVolume === null && targetMuted === null) return;
        var inst = findPlayerInstance(video);
        if (!inst) return;
        try {
            if (targetMuted !== null && typeof inst.isMuted === 'function' && typeof inst.setMuted === 'function' && inst.isMuted() !== targetMuted) inst.setMuted(targetMuted);
        } catch (err) {
        }
        try {
            if (targetVolume !== null && typeof inst.getVolume === 'function' && typeof inst.setVolume === 'function' && inst.getVolume() !== targetVolume) inst.setVolume(targetVolume);
        } catch (err) {
        }
    }

    function applyMediaSettings(video) {
        applyVolumeAndMute(video);
        applyInstanceVolume(video);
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
        if (expected.gen !== info.gen) {
            map.delete(video);
            return true;
        }
        if (Date.now() - expected.time > 2500) {
            map.delete(video);
            return false;
        }
        if (expected.value === value) {
            map.delete(video);
            return true;
        }
        return false;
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

    function effectiveQuality() {
        if (storedQuality && !isAutoLabel(storedQuality)) return storedQuality;
        return highestQuality ? 'highest' : null;
    }

    function seedKickQuality() {
        var height = qualityHeight(storedQuality);
        if (!height && highestQuality && !storedQuality) height = 1080;
        if (!height) return;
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
        var match = raw.replace(/\s+/g, '').match(/^(4320|2160|1440|1080|720|480|360|240|144)(p\d{0,3})?$/i);
        return match ? parseInt(match[1], 10) : null;
    }

    function internalQualityHeight() {
        var raw = null;
        try {
            if (window.sessionStorage) raw = window.sessionStorage.getItem('stream_quality');
        } catch (err) {
        }
        var height = parseInternalRaw(raw);
        if (height) return height;
        try {
            if (window.localStorage) raw = window.localStorage.getItem('stream_quality');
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
        var effective = effectiveQuality();
        if (!effective) return null;
        var highestMode = effective === 'highest';
        var wanted = highestMode ? null : qualityKey(effective);
        if (!highestMode && !wanted) return null;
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
        var bestHighest = null;
        var bestHighestScore = 0;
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
            if (highestMode) {
                if (!inMenu) continue;
                var hScore = 0;
                var hMatch = label.match(/(4320|2160|1440|1080|720|480|360|240|144)p(\d{0,3})/i);
                if (/source/i.test(label)) hScore = 9999000;
                else if (hMatch) hScore = parseInt(hMatch[1], 10) * 1000 + (hMatch[2] ? parseInt(hMatch[2], 10) : 0);
                if (/login required/i.test(label)) hScore = -1;
                if (hScore > bestHighestScore) {
                    bestHighestScore = hScore;
                    bestHighest = el;
                }
                continue;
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
        return highestMode ? bestHighest : (scopedFallback || bestLower);
    }

    function playerQualityMatches(scope, wantedLabel) {
        var wanted = wantedLabel || storedQuality;
        if (!scope || !wanted) return null;
        var wantedKey = qualityKey(wanted);
        var wantedHeight = qualityHeight(wanted);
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
        if (!video) return false;
        var highestMode = highestQuality && effectiveQuality() === 'highest';
        if (!highestMode && (!storedQuality || isAutoLabel(storedQuality))) return false;
        var scopes = collectPlayerScopes(video);
        for (var i = 0; i < scopes.length; i++) {
            var scope = scopes[i];
            if (!scope) continue;
            try {
                if (highestMode) {
                    var topLevels = scope.levels;
                    if (typeof topLevels === 'function') topLevels = topLevels();
                    if (Array.isArray(topLevels) && topLevels.length) {
                        var topBest = null;
                        var topBestScore = -1;
                        for (var tj = 0; tj < topLevels.length; tj++) {
                            var topLevel = topLevels[tj];
                            if (!topLevel) continue;
                            var topHeight = typeof topLevel.height === 'number' ? topLevel.height : qualityHeight(topLevel.label || topLevel.name || '');
                            var topRate = typeof topLevel.frameRate === 'number' ? topLevel.frameRate : (typeof topLevel.framerate === 'number' ? topLevel.framerate : 0);
                            if (!topHeight) continue;
                            var topScore = topHeight * 1000 + topRate;
                            if (topScore > topBestScore) {
                                topBestScore = topScore;
                                topBest = topLevel;
                            }
                        }
                        if (topBest) {
                            var topLabel = topBest.label || topBest.name || (topBest.height + 'p');
                            var topTried = false;
                            if (typeof scope.setQuality === 'function') {
                                topTried = true;
                                scope.setQuality(topLabel);
                                if (playerQualityMatches(scope, topLabel) === true) return true;
                            }
                            if (!topTried && typeof scope.setQualityLevel === 'function') {
                                topTried = true;
                                scope.setQualityLevel(topLabel);
                                if (playerQualityMatches(scope, topLabel) === true) return true;
                            }
                            if (!topTried && typeof scope.setCurrentQuality === 'function') {
                                topTried = true;
                                scope.setCurrentQuality(topLabel);
                                if (playerQualityMatches(scope, topLabel) === true) return true;
                            }
                            for (var tk = 0; tk < topLevels.length; tk++) {
                                if (topLevels[tk]) topLevels[tk].enabled = topLevels[tk] === topBest;
                            }
                            if (playerQualityMatches(scope, topLabel) === true) return true;
                            continue;
                        }
                    }
                    continue;
                }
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

    function openQualityMenu(video) {
        if (!video) return;
        var info = getInfo(video);
        var now = Date.now();
        if (info.menuOpenAt && now - info.menuOpenAt < 800) return;
        try {
            var openMenu = document.querySelector ? document.querySelector('[role="menu"],[role="listbox"]') : null;
            if (openMenu) {
                var openRect = openMenu.getBoundingClientRect ? openMenu.getBoundingClientRect() : null;
                var openStyle = window.getComputedStyle ? window.getComputedStyle(openMenu) : null;
                if (openRect && openRect.width > 0 && openRect.height > 0 && !(openStyle && (openStyle.display === 'none' || openStyle.visibility === 'hidden' || parseFloat(openStyle.opacity) === 0))) return;
            }
        } catch (err) {
        }
        var container = null;
        try {
            container = video.closest ? video.closest('[data-testid*="player" i],[class*="player" i]') : null;
        } catch (err) {
        }
        if (!container) {
            try {
                container = video.parentElement || null;
            } catch (err) {
            }
        }
        var cog = null;
        var roots = [];
        if (container) roots.push(container);
        roots.push(document);
        var videoRect = null;
        try {
            videoRect = video.getBoundingClientRect ? video.getBoundingClientRect() : null;
        } catch (err) {
        }
        for (var ri = 0; ri < roots.length && !cog; ri++) {
            var buttons = null;
            try {
                buttons = roots[ri].querySelectorAll ? roots[ri].querySelectorAll('button,[role="button"]') : null;
            } catch (err) {
                continue;
            }
            if (!buttons) continue;
            var fromDocument = roots[ri] === document;
            for (var bi = 0; bi < buttons.length; bi++) {
                var button = buttons[bi];
                if (!button || button.isConnected === false) continue;
                if (fromDocument && videoRect && button.getBoundingClientRect) {
                    var buttonRect = null;
                    try {
                        buttonRect = button.getBoundingClientRect();
                    } catch (err) {
                    }
                    if (buttonRect && !(buttonRect.width > 0 && buttonRect.height > 0 && buttonRect.bottom > videoRect.top && buttonRect.top < videoRect.bottom && buttonRect.right > videoRect.left && buttonRect.left < videoRect.right)) continue;
                }
                var label = '';
                try {
                    label = String(button.getAttribute('aria-label') || button.getAttribute('title') || '').toLowerCase();
                } catch (err) {
                }
                if (label.indexOf('settings') !== -1 || label.indexOf('quality') !== -1) {
                    cog = button;
                    break;
                }
                var buttonText = '';
                try {
                    buttonText = String(button.textContent || '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '').toLowerCase();
                } catch (err) {
                }
                if (buttonText === 'settings' || buttonText === 'quality') {
                    cog = button;
                    break;
                }
                try {
                    if (button.querySelector && (button.querySelector('svg path[d*="M25"]') || button.querySelector('svg path[d*="M17.5 8.33"]'))) {
                        cog = button;
                        break;
                    }
                } catch (err) {
                }
            }
        }
        info.menuOpenAt = now;
        var hoverX = 0;
        var hoverY = 0;
        try {
            var hoverRect = cog && cog.getBoundingClientRect ? cog.getBoundingClientRect() : (videoRect || (video.getBoundingClientRect ? video.getBoundingClientRect() : null));
            if (hoverRect) {
                hoverX = hoverRect.left + hoverRect.width / 2;
                hoverY = hoverRect.top + hoverRect.height / 2;
            }
        } catch (err) {
        }
        var hoverTargets = [];
        var hoverCandidates = [video, container, cog];
        for (var hci = 0; hci < hoverCandidates.length; hci++) {
            var hoverNode = hoverCandidates[hci];
            if (hoverNode && hoverTargets.indexOf(hoverNode) === -1) hoverTargets.push(hoverNode);
        }
        var hoverTypes = ['pointerenter', 'pointerover', 'mouseenter', 'mouseover', 'pointermove', 'mousemove'];
        for (var hti = 0; hti < hoverTargets.length; hti++) {
            for (var hi = 0; hi < hoverTypes.length; hi++) {
                try {
                    var HoverCtor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
                    hoverTargets[hti].dispatchEvent(new HoverCtor(hoverTypes[hi], { bubbles: true, cancelable: true, clientX: hoverX, clientY: hoverY, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
                } catch (err) {
                    break;
                }
            }
        }
        if (!cog || typeof cog.click !== 'function') return;
        try {
            cog.click();
        } catch (err) {
        }
    }

    function tryApplyQuality(video) {
        var effective = effectiveQuality();
        if (!video || !effective) return false;
        var internalAtEntry = internalQualityHeight();
        var info = getInfo(video);
        var key = qualityKey(effective);
        var highestMode = effective === 'highest';
        if (info.qualityAppliedFor === key) {
            if (highestMode) {
                if (info.qualityVerified) {
                    var verifyResult = tryInstanceQuality(video);
                    if (verifyResult === true || verifyResult === 'pending') return true;
                    if (!findPlayerInstance(video)) return true;
                    info.qualityVerified = false;
                }
                info.qualityAppliedFor = null;
                info.qualityAttemptedFor = null;
            } else {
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
                var internalNow = internalAtEntry;
                if (verdict === null && internalNow && internalNow === qualityHeight(effective)) return true;
                info.qualityAppliedFor = null;
                info.qualityAttemptedFor = null;
            }
        }
        seedKickQuality();
        var instanceResult = tryInstanceQuality(video);
        if (instanceResult === true) {
            info.qualityAppliedFor = key;
            info.qualityVerified = true;
            return true;
        }
        if (tryPlayerQuality(video)) {
            info.qualityAppliedFor = key;
            info.qualityVerified = true;
            return true;
        }
        if (info.pendingVerifyFor === key) {
            var pendingInternal = internalAtEntry;
            if (pendingInternal && pendingInternal !== info.pendingInternalBefore && (!qualityHeight(effective) || pendingInternal === qualityHeight(effective))) {
                info.qualityAppliedFor = key;
                info.qualityVerified = true;
                info.pendingVerifyFor = null;
                return true;
            }
            info.pendingVerifyFor = null;
            info.qualityAttemptedFor = null;
        }
        if (info.qualityAttemptedFor === key) return false;
        if ((info.qualityClicks || 0) >= 3) return false;
        var item = findQualityMenuItem();
        if (!item || typeof item.click !== 'function') {
            openQualityMenu(video);
            return false;
        }
        var clickedLabel = normalizeLabel(item.textContent || '');
        var clickedKey = qualityKey(clickedLabel);
        var clickedHeight = qualityHeight(clickedLabel);
        var heightMatch = clickedHeight && qualityHeight(storedQuality) && clickedHeight === qualityHeight(storedQuality);
        var sourceMatch = !qualityHeight(storedQuality) && clickedKey && clickedKey.indexOf('source') !== -1 && key.indexOf('source') !== -1;
        var isMatch = highestMode || clickedKey === key || heightMatch || sourceMatch;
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
        if (ariaBefore && !isLower) {
            info.qualityAppliedFor = key;
            info.qualityVerified = true;
            info.pendingVerifyFor = null;
            return true;
        }
        syntheticClickAt = Date.now();
        try {
            item.click();
        } catch (err) {
            syntheticClickAt = 0;
            return false;
        }
        syntheticClickAt = 0;
        if (isLower) {
            info.lowerClickedFor = key;
            return false;
        }
        info.qualityClicks = (info.qualityClicks || 0) + 1;
        info.qualityAttemptedFor = key;
        info.pendingVerifyFor = key;
        info.pendingInternalBefore = internalBefore;
        var internalAfter = internalQualityHeight();
        var ariaAfter = false;
        try {
            ariaAfter = !!(item.getAttribute && (item.getAttribute('aria-checked') === 'true' || item.getAttribute('aria-selected') === 'true'));
        } catch (err) {
        }
        var internalChanged = internalAfter && internalAfter !== internalBefore && (highestMode ? (clickedHeight && internalAfter === clickedHeight) : (!qualityHeight(effective) || internalAfter === qualityHeight(effective)));
        if ((ariaAfter && !ariaBefore) || internalChanged) {
            info.qualityAppliedFor = key;
            info.qualityVerified = true;
            info.pendingVerifyFor = null;
            return true;
        }
        return false;
    }

    function scheduleQuality(video) {
        if (!video || !effectiveQuality()) return;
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
            highestQuality = true;
            storeValue(KEY_HIGHEST_QUALITY, true);
            seedKickQuality();
            return;
        }
        storedQuality = normalized;
        storeValue(KEY_QUALITY, normalized);
        highestQuality = false;
        storeValue(KEY_HIGHEST_QUALITY, false);
        seedKickQuality();
    }

    function resetVideo(video) {
        var info = getInfo(video);
        clearTimers(info);
        if (info.restoreTimers) info.restoreTimers = [];
        if (info.mediaTimers) info.mediaTimers = [];
        if (info.qualityTimers) info.qualityTimers = [];
        info.gen = (info.gen || 0) + 1;
        playerInstances.delete(video);
        playerMissAt.delete(video);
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
        info.qualityVerified = false;
        info.qualityClicks = 0;
        info.qualityPollAt = 0;
        info.restoreAttempts = 0;
        info.instancePendingFor = null;
        info.instancePendingAt = 0;
        info.instanceIssues = 0;
        info.restoreTarget = null;
        info.restoreAt = null;
        info.userSet = false;
        info.userSetVolume = false;
        info.userSetRate = false;
        info.readyAt = null;
        info.menuOpenAt = null;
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
        refreshPositions();
        seedKickQuality();
        applyMediaSettings(video);
        reinforceMediaSettings(video);
        scheduleRestore(video, uuid);
        scheduleQuality(video);
    }

    function isMainPlayer(video) {
        if (!video || video.isConnected === false) return false;
        try {
            if (video.loop === true) return false;
            if (!(typeof video.duration === 'number' && video.duration > 60)) return false;
            if (!(video.videoWidth >= 480)) return false;
            if (!(video.readyState >= 2)) return false;
            return true;
        } catch (err) {
            return false;
        }
    }

    function initLiveMedia(video) {
        if (!video) return;
        currentVideo = video;
        currentUuid = null;
        resetVideo(video);
        seedKickQuality();
        applyMediaSettings(video);
        reinforceMediaSettings(video);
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
        var anyMain = false;
        for (var mi = 0; mi < videos.length; mi++) {
            if (isMainPlayer(videos[mi])) { anyMain = true; break; }
        }
        var i;
        var video;
        i = 0;
        var best = null;
        var bestScore = -1;
        for (i = 0; i < videos.length; i++) {
            video = videos[i];
            if (!video || video.isConnected === false) continue;
            if (anyMain && !isMainPlayer(video)) continue;
            var score = 0;
            if (typeof video.duration === 'number' && video.duration > 60) score += 4;
            if (video.videoWidth >= 480) score += 2;
            if (video.paused !== true && video.ended !== true) score += 1;
            if (video.readyState >= 2) score += 1;
            if (video === currentVideo && video.paused !== true) score += 3;
            if (video.loop === true) score -= 3;
            if (video.muted === true) score -= 1;
            if (score > bestScore || (score === bestScore && best && best.paused === true && video.paused !== true)) {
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
            var liveVideo = pickVideo();
            if (liveVideo && liveVideo !== currentVideo && isMainPlayer(liveVideo)) initLiveMedia(liveVideo);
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
        if (!uuid) {
            if (video !== currentVideo && !(pickVideo() === video && isMainPlayer(video))) return;
            if (video !== currentVideo) initLiveMedia(video);
            if (event.type === 'timeupdate' || event.type === 'pause' || event.type === 'ended' || event.type === 'seeked' || event.type === 'seeking') return;
        }
        if (event.type === 'timeupdate') {
            if (video !== currentVideo && pickVideo() === video) initVideo(video, uuid);
            if (video === currentVideo && uuid === currentUuid) savePosition(video, uuid, false);
            return;
        }
        if (event.type === 'pause') {
            if (video !== currentVideo && pickVideo() === video) initVideo(video, uuid);
            if (video === currentVideo && uuid === currentUuid) savePosition(video, uuid, true);
            return;
        }
        if (event.type === 'ended') {
            if (video !== currentVideo && pickVideo() === video) initVideo(video, uuid);
            if (video === currentVideo && uuid === currentUuid) savePosition(video, uuid, true);
            return;
        }
        if (event.type === 'volumechange') {
            if (video !== currentVideo) return;
            var info = getInfo(video);
            if (consumeExpected(expectedVolume, video, video.volume, info)) {
                var pendingMuted = expectedMuted.get(video);
                if (pendingMuted && video.muted === pendingMuted.value) expectedMuted.delete(video);
                var targetMuted = highestVolume ? false : storedMuted;
                try {
                    if (targetMuted !== null && video.muted !== targetMuted) {
                        expectedMuted.set(video, { value: targetMuted, time: Date.now(), gen: info.gen });
                        video.muted = targetMuted;
                    }
                } catch (err) {
                    expectedMuted.delete(video);
                }
                return;
            }
            if (consumeExpected(expectedMuted, video, video.muted, info)) {
                if (!gestureActive && highestVolume && !info.userSetVolume) applyVolumeAndMute(video);
                return;
            }
            var bootAnchor = Math.max(info.time, info.readyAt || 0);
            var inBoot = Date.now() - bootAnchor < 2500;
            var gestured = lastGestureAt && Date.now() - lastGestureAt < 1500;
            if (!info.userSetVolume && highestVolume && !gestureActive) {
                applyVolumeAndMute(video);
                return;
            }
            if (!info.userSetVolume && !highestVolume && inBoot && !gestured && (storedVolume !== null || storedMuted !== null)) {
                applyVolumeAndMute(video);
                return;
            }
            var echoVolume = highestVolume ? 1 : storedVolume;
            var echoMuted = highestVolume ? false : storedMuted;
            if ((echoVolume !== null || echoMuted !== null) && (echoVolume === null || video.volume === echoVolume) && (echoMuted === null || video.muted === echoMuted)) return;
            info.userSet = true;
            info.userSetVolume = true;
            highestVolume = false;
            storeValue(KEY_HIGHEST_VOLUME, false);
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
                var recentInput = gestureActive || (lastGestureAt && Date.now() - lastGestureAt < 1500);
                if (!expectedSeek && recentInput && (video.currentTime > 2 || seekInfo.landedUuid === uuid || !seekInfo.restoreAt)) seekInfo.seekedUuid = uuid;
            }
            return;
        }
        if (event.type === 'seeked') {
            if (video !== currentVideo && pickVideo() === video) initVideo(video, uuid);
            if (video === currentVideo && uuid === currentUuid) savePosition(video, uuid, true);
            return;
        }
        if (currentVideo !== video || currentUuid !== uuid) {
            if (!currentVideo || currentVideo.isConnected === false || pickVideo() === video) initVideo(video, uuid);
            return;
        }
        if (event.type === 'loadedmetadata' || event.type === 'canplay') {
            getInfo(video).readyAt = Date.now();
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
        if (Date.now() - syntheticClickAt < 500) return;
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
        var role = '';
        try {
            role = String(el.getAttribute ? (el.getAttribute('role') || '') : '').toLowerCase();
        } catch (err) {
        }
        var menuishRole = role === 'menuitem' || role === 'menuitemradio' || role === 'option' || role === 'radio';
        var exactLabel = /^(auto\b|source\b|\d{3,4}p\d{0,3}\b)/i.test(label);
        if (!inMenu && !(menuishRole && exactLabel)) return;
        var internalBeforeClick = internalQualityHeight();
        saveQuality(label);
        if (currentVideo) {
            var info = getInfo(currentVideo);
            info.qualityAppliedFor = null;
            info.qualityAttemptedFor = null;
            info.qualityVerified = false;
            info.qualityClicks = 0;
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
        try {
            var urlUuid = currentUuidFromUrl();
            if (urlUuid !== currentUuid) {
                if (currentUuid) flushCurrent(true);
                if (currentVideo) resetVideo(currentVideo);
                currentUuid = null;
                currentVideo = null;
                scheduleScan();
                return;
            }
            var watchVideo = (currentVideo && currentVideo.isConnected !== false) ? currentVideo : pickVideo();
            if (watchVideo && watchVideo !== currentVideo && pickVideo() === watchVideo) {
                if (currentUuid) initVideo(watchVideo, currentUuid);
                else if (isMainPlayer(watchVideo)) initLiveMedia(watchVideo);
            }
            if (watchVideo && effectiveQuality()) {
                var qualityInfo = getInfo(watchVideo);
                var qualityNow = Date.now();
                if (!qualityInfo.qualityPollAt || qualityNow - qualityInfo.qualityPollAt >= 3000) {
                    qualityInfo.qualityPollAt = qualityNow;
                    tryApplyQuality(watchVideo);
                }
            }
            if (watchVideo && !gestureActive) applyMediaSettings(watchVideo);
            if (currentUuid && watchVideo && watchVideo === currentVideo) {
                if (isFiniteNumber(positions[currentUuid]) && getInfo(watchVideo).landedUuid !== currentUuid) tryRestore(watchVideo, currentUuid);
                if (!watchVideo.paused) savePosition(watchVideo, currentUuid, false);
            }
        } catch (err) {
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
        highestQuality = true;
        highestVolume = true;
        storeValue(KEY_HIGHEST_QUALITY, true);
        storeValue(KEY_HIGHEST_VOLUME, true);
        try {
            if (window.sessionStorage) window.sessionStorage.removeItem('stream_quality');
        } catch (err) {
        }
        try {
            if (window.localStorage) window.localStorage.removeItem('stream_quality');
        } catch (err) {
        }
    }

    var fastAnimInjected = false;
    var fastAnimRetryTimer = null;
    var fastAnimRetryCount = 0;
    function injectFastAnimations() {
        if (fastAnimInjected) return;
        if (!document.head && !document.documentElement) {
            if (fastAnimRetryTimer === null && fastAnimRetryCount < 100) {
                fastAnimRetryTimer = setInterval(function () {
                    fastAnimRetryCount++;
                    injectFastAnimations();
                    if (fastAnimInjected || fastAnimRetryCount >= 100) {
                        clearInterval(fastAnimRetryTimer);
                        fastAnimRetryTimer = null;
                    }
                }, 100);
                try {
                    if (document.readyState === 'loading') {
                        document.addEventListener('DOMContentLoaded', injectFastAnimations, { once: true });
                    }
                } catch (err) {
                }
            }
            return;
        }
        var css = '*,*::before,*::after{animation-duration:0.01ms !important;animation-delay:0ms !important;animation-iteration-count:1 !important;transition-duration:0.01ms !important;transition-delay:0ms !important;scroll-behavior:auto !important}';
        try {
            if (typeof GM_addStyle === 'function') {
                GM_addStyle(css);
                fastAnimInjected = true;
                return;
            }
        } catch (err) {
        }
        try {
            var styleEl = document.createElement('style');
            styleEl.id = 'kick-optimizer-fast-animations';
            styleEl.textContent = css;
            var parent = document.head || document.documentElement;
            if (parent) {
                parent.appendChild(styleEl);
                fastAnimInjected = true;
            }
        } catch (err) {
        }
    }

    var syntheticClickAt = 0;
    var lastInputAt = 0;
    var lastGestureAt = 0;
    var gestureActive = false;
    function onUserInput(event) {
        lastInputAt = Date.now();
        if (!event) return;
        if (event.type === 'mousedown' || event.type === 'touchstart' || event.type === 'keydown') {
            gestureActive = true;
            lastGestureAt = Date.now();
        } else if (event.type === 'mouseup' || event.type === 'touchend' || event.type === 'touchcancel' || event.type === 'keyup') {
            gestureActive = false;
        } else if (event.type === 'mousemove' && event.buttons > 0) {
            gestureActive = true;
            lastGestureAt = Date.now();
        }
    }
    document.addEventListener('mousedown', onUserInput, { capture: true });
    document.addEventListener('mousemove', onUserInput, { capture: true });
    document.addEventListener('touchstart', onUserInput, { capture: true });
    document.addEventListener('keydown', onUserInput, { capture: true });
    document.addEventListener('mouseup', onUserInput, { capture: true });
    document.addEventListener('touchend', onUserInput, { capture: true });
    document.addEventListener('touchcancel', onUserInput, { capture: true });
    document.addEventListener('keyup', onUserInput, { capture: true });
    try {
        window.addEventListener('blur', function () { gestureActive = false; });
    } catch (err) {
    }
    document.addEventListener('loadedmetadata', onMediaEvent, { capture: true });
    document.addEventListener('canplay', onMediaEvent, { capture: true });
    document.addEventListener('timeupdate', onMediaEvent, { capture: true });
    document.addEventListener('pause', onMediaEvent, { capture: true });
    document.addEventListener('ended', onMediaEvent, { capture: true });
    document.addEventListener('emptied', onMediaEvent, { capture: true });
    document.addEventListener('volumechange', onMediaEvent, { capture: true });
    document.addEventListener('ratechange', onMediaEvent, { capture: true });
    document.addEventListener('seeking', onMediaEvent, { capture: true });
    document.addEventListener('seeked', onMediaEvent, { capture: true });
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

    injectFastAnimations();
    seedKickQuality();
    hookHistory();
    ensureObserver();
    scan();
    urlTimer = setInterval(pollUrl, 500);
})();
