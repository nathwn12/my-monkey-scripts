// ==UserScript==
// @name        YTM Optimize
// @namespace   ytm-optimize
// @version     1.0.0
// @description Instant press feedback for YouTube Music cards.
// @match       https://music.youtube.com/*
// @grant       GM_addStyle
// @run-at      document-start
// @updateURL    https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/ytm-optimize.user.js
// @downloadURL  https://raw.githubusercontent.com/nathwn12/my-monkey-scripts/main/userscripts/ytm-optimize.user.js
// ==/UserScript==

(function () {
    'use strict';

    if (typeof GM_addStyle !== 'function') { return; }

    GM_addStyle([
        'ytmusic-responsive-list-item-renderer,',
        'ytmusic-two-row-item-renderer',
        '{',
        '    transition: opacity 120ms ease-out;',
        '}',
        'ytmusic-responsive-list-item-renderer:active,',
        'ytmusic-two-row-item-renderer:active,',
        'ytmusic-responsive-list-item-renderer:focus-visible,',
        'ytmusic-two-row-item-renderer:focus-visible',
        '{',
        '    opacity: 0.82;',
        '}',
        '@media (prefers-reduced-motion: reduce) {',
        '    ytmusic-responsive-list-item-renderer,',
        '    ytmusic-two-row-item-renderer',
        '    {',
        '        transition: none;',
        '    }',
        '}'
    ].join('\n'));
})();