// Stub-DOM userscript harness for node:test guards.
// Ported from the phase-1 measurement harness: El, storageStub,
// callerLine, the timer registry, and the GM/media/XHR/document stubs
// are kept verbatim in shape. The CLI, sampling, and JSON report are
// replaced by loadScript() plus bounded drain/fire helpers.
// Timers are recorded, never run on a real clock. Tests must assert
// structure (delays, counts, call records), never wall-clock times.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const SCRIPTS = [
  { id: 'kick', file: 'kick-optimizer.user.js', rel: 'userscripts/kick-optimizer.user.js', url: 'https://kick.com/videos/12345678-1234-1234-1234-123456789abc', idleIntervals: [3000] },
  { id: 'ytm', file: 'ytm-optimizer.user.js', rel: 'userscripts/ytm-optimizer.user.js', url: 'https://music.youtube.com/', idleIntervals: [4000] },
  { id: 'npm', file: 'npm-download-stats.user.js', rel: 'userscripts/npm-download-stats.user.js', url: 'https://www.npmjs.com/package/lodash', idleIntervals: [] },
  { id: 'nyaa', file: 'nyaa-multi-copy.user.js', rel: 'userscripts/nyaa-multi-copy.user.js', url: 'https://nyaa.si/', idleIntervals: [] },
  { id: 'tiktok', file: 'tiktok-assist.user.js', rel: 'userscripts/tiktok-assist.user.js', url: 'https://www.tiktok.com/', idleIntervals: [] },
];

export function scriptById(id) {
  return SCRIPTS.find((s) => s.id === id);
}

export function readScriptSource(entry) {
  return fs.readFileSync(path.join(REPO_ROOT, entry.rel), 'utf8');
}

const URLS = Object.fromEntries(SCRIPTS.map((s) => [s.file, s.url]));

let ACTIVE_REG = null;
export class El {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase(); this.nodeType = 1;
    this.children = []; this.childNodes = this.children; this.style = {};
    this._attrs = {}; this.isConnected = true; this.parentNode = null; this.parentElement = null;
    this.textContent = ''; this.innerHTML = ''; this.className = ''; this.id = '';
    this.value = ''; this.checked = false; this.disabled = false; this.type = '';
    this.complete = false; this.naturalWidth = 0; this.paused = true; this.ended = false;
    this.volume = 1; this.muted = false; this.playbackRate = 1; this.readyState = 0;
    this.scrollHeight = 0; this.scrollTop = 0; this.clientHeight = 0; this.videoWidth = 0;
    this.shadowRoot = null;
  }
  get attributes() { return Object.entries(this._attrs).map(([name, value]) => ({ name, value })); }
  get nextSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.children.indexOf(this);
    return i >= 0 && i + 1 < this.parentNode.children.length ? this.parentNode.children[i + 1] : null;
  }
  appendChild(c) { if (c) { c.parentNode = this; c.parentElement = this; this.children.push(c); } return c; }
  insertBefore(c, ref) { if (c) { c.parentNode = this; c.parentElement = this; const i = ref ? this.children.indexOf(ref) : -1; if (i >= 0) this.children.splice(i, 0, c); else this.children.push(c); } return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); if (c) { c.parentNode = null; c.parentElement = null; } return c; }
  replaceChildren(...cs) { this.children.length = 0; cs.forEach((c) => this.appendChild(c)); }
  setAttribute(k, v) { this._attrs[k] = String(v); if (k === 'id') this.id = String(v); if (k === 'class') this.className = String(v); }
  getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; }
  hasAttribute(k) { return k in this._attrs; }
  removeAttribute(k) { delete this._attrs[k]; }
  addEventListener(t, fn) { if (ACTIVE_REG) ACTIVE_REG.listeners.push({ target: 'element:' + this.tagName, type: t, fn, element: this }); }
  removeEventListener() {}
  descendants() { const out = []; const walk = (el) => { for (const c of el.children) { out.push(c); walk(c); } }; walk(this); return out; }
  querySelector() { return null; }
  querySelectorAll(sel) { return String(sel || '').trim() === '*' ? this.descendants() : []; }
  getElementsByClassName() { return []; } getElementsByTagName() { return []; }
  closest() { return null; }
  contains(other) { let n = other; while (n) { if (n === this) return true; n = n.parentNode; } return false; }
  matches() { return false; }
  compareDocumentPosition(other) { return other === this ? 1 : 4; }
  getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0, bottom: 0, right: 0, x: 0, y: 0 }; }
  cloneNode(deep) {
    const c = new El(this.tagName);
    c._attrs = { ...this._attrs }; c.style = { ...this.style };
    c.textContent = this.textContent; c.innerHTML = this.innerHTML;
    c.className = this.className; c.id = this.id; c.value = this.value;
    c.checked = this.checked; c.disabled = this.disabled; c.type = this.type;
    if (deep) for (const child of this.children) c.appendChild(child.cloneNode(true));
    return c;
  }
  select() {} focus() {} click() {} remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  set innerText(v) { this.textContent = v; } get innerText() { return this.textContent; }
}

export function walkEl(root) {
  const out = [];
  const visit = (el) => { out.push(el); for (const c of el.children || []) visit(c); };
  if (root) visit(root);
  return out;
}

function storageStub() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear(), get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null };
}

function callerLine() {
  const st = (new Error()).stack || '';
  for (const line of st.split('\n')) {
    const m = line.match(/\.user\.js:(\d+)/);
    if (m) return Number(m[1]);
  }
  return null;
}

export function makeFetchResponse(text, status = 200) {
  return {
    status, ok: status >= 200 && status < 300,
    headers: { get: () => 'application/json' },
    text: () => Promise.resolve(text),
    json: () => Promise.resolve(text ? JSON.parse(text) : {}),
    clone() { return this; },
  };
}

function makeContext(base, opts) {
  const reg = {
    timers: [], active: new Map(), observers: [], listeners: [],
    gmStore: new Map(), gmCalls: [], styles: [], styleEls: [],
    menus: [], menuCommands: [], xhrUrls: [], consoleCalls: [], errors: [],
    fetchQueue: [], fetchCalls: [], confirmCalls: 0, confirmResult: opts.confirmResult ?? true,
  };
  for (const [k, v] of Object.entries(opts.seedStorage || {})) reg.gmStore.set(k, v);
  ACTIVE_REG = reg;
  let seq = 0;
  const regTimer = (type, fn, delay, targs) => {
    const id = ++seq;
    const rec = { id, type, delay: Number(delay) || 0, line: callerLine(), fn, args: targs, active: true };
    reg.timers.push(rec); reg.active.set(id, rec); return id;
  };
  const clearTimer = (id) => { const r = reg.active.get(id); if (r) { r.active = false; reg.active.delete(id); } };

  class MutationObserverStub {
    constructor(cb) { this._cb = cb; this._observing = false; this.options = null; reg.observers.push(this); }
    observe(target, options) { this._observing = true; this.targetTag = target && target.tagName ? target.tagName : typeof target; this.options = options || {}; }
    disconnect() { this._observing = false; }
    takeRecords() { return []; }
  }
  function HTMLMediaElement() {}
  HTMLMediaElement.prototype.pause = function () { this.paused = true; };
  HTMLMediaElement.prototype.play = function () { this.paused = false; return Promise.resolve(); };
  function XMLHttpRequestStub() {}
  XMLHttpRequestStub.prototype.open = function () {};
  XMLHttpRequestStub.prototype.send = function () {};
  XMLHttpRequestStub.prototype.addEventListener = function () {};
  XMLHttpRequestStub.prototype.setRequestHeader = function () {};

  const docEl = new El('html'); const headEl = new El('head'); const bodyEl = new El('body');
  reg.docEl = docEl; reg.headEl = headEl; reg.bodyEl = bodyEl;
  const documentStub = {
    documentElement: docEl, head: opts.headNull ? null : headEl, body: bodyEl, scrollingElement: bodyEl,
    readyState: 'complete', hidden: false, visibilityState: 'visible', cookie: '',
    createElement: (t) => new El(t), createElementNS: (_n, t) => new El(t),
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    getElementsByClassName: () => [], getElementsByTagName: () => [],
    addEventListener: (t, f) => reg.listeners.push({ target: 'document', type: t, fn: f }),
    removeEventListener: () => {}, execCommand: () => true,
  };
  const url = opts.url || URLS[base] || 'https://example.com/';
  const u = new URL(url);
  const fetchStub = (input, init) => {
    reg.fetchCalls.push({ url: String(typeof input === 'string' ? input : (input && (input.url || input.href)) || ''), init });
    const next = reg.fetchQueue.shift();
    if (next instanceof Error) return Promise.reject(next);
    if (next) return Promise.resolve(next);
    return Promise.resolve(makeFetchResponse('{}', 200));
  };
  const sandbox = {
    document: documentStub,
    location: { href: url, pathname: u.pathname, search: u.search, hash: u.hash, origin: u.origin },
    history: { pushState() {}, replaceState() {}, back() {}, forward() {}, go() {}, state: null },
    navigator: { userAgent: 'stub-harness', clipboard: { writeText: () => Promise.resolve() } },
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    localStorage: storageStub(), sessionStorage: storageStub(),
    MutationObserver: MutationObserverStub, HTMLMediaElement, XMLHttpRequest: XMLHttpRequestStub,
    Node: { DOCUMENT_POSITION_FOLLOWING: 4, DOCUMENT_POSITION_PRECEDING: 2, ELEMENT_NODE: 1, TEXT_NODE: 3 },
    fetch: fetchStub,
    confirm: () => { reg.confirmCalls++; return reg.confirmResult; },
    alert: () => {},
    console: { log: (...a) => reg.consoleCalls.push(['log', String(a[0] || '')]), warn: (...a) => reg.consoleCalls.push(['warn', String(a[0] || '')]), error: (...a) => reg.consoleCalls.push(['error', String(a[0] || '')]), info: () => {}, debug: () => {} },
    setTimeout: (fn, delay, ...a) => regTimer('timeout', fn, delay, a),
    setInterval: (fn, delay, ...a) => regTimer('interval', fn, delay, a),
    clearTimeout: clearTimer, clearInterval: clearTimer,
    requestAnimationFrame: (fn) => regTimer('raf', fn, 16, []),
    cancelAnimationFrame: clearTimer,
    addEventListener: (t, f) => reg.listeners.push({ target: 'window', type: t, fn: f }),
    removeEventListener: () => {},
    getComputedStyle: () => ({ overflow: '', overflowX: '', overflowY: '', visibility: 'visible', display: 'block' }),
    GM_getValue: (k, fb) => { reg.gmCalls.push({ name: 'GM_getValue', key: k }); return reg.gmStore.has(k) ? reg.gmStore.get(k) : fb; },
    GM_setValue: (k, v) => { reg.gmCalls.push({ name: 'GM_setValue', key: k, value: v }); reg.gmStore.set(k, v); },
    GM_deleteValue: (k) => { reg.gmCalls.push({ name: 'GM_deleteValue', key: k }); reg.gmStore.delete(k); },
    GM_listValues: () => [...reg.gmStore.keys()],
    GM_addStyle: (css) => { reg.gmCalls.push({ name: 'GM_addStyle' }); const el = new El('style'); el.textContent = String(css); reg.styles.push(String(css).length); reg.styleEls.push(el); return el; },
    GM_registerMenuCommand: (name, fn) => { reg.menus.push(String(name)); reg.menuCommands.push({ name: String(name), fn }); reg.gmCalls.push({ name: 'GM_registerMenuCommand', key: String(name) }); return reg.menuCommands.length; },
    GM_setClipboard: () => { reg.gmCalls.push({ name: 'GM_setClipboard' }); return true; },
    GM_xmlhttpRequest: (details) => { reg.xhrUrls.push(String(details && details.url || '')); reg.gmCalls.push({ name: 'GM_xmlhttpRequest', key: String(details && details.url || '') }); return { abort() {} }; },
    GM_info: { script: { name: base } },
  };
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
  sandbox.unsafeWindow = sandbox;
  const ctx = vm.createContext(sandbox);
  return { ctx, sandbox, reg, documentStub };
}

// Parse choice: in-process vm.Script compile (no child_process spawn).
// loadScript(path, {url, seedStorage, headNull, confirmResult, seed})
// `seed` runs before the script, with {document, sandbox, El, reg,
// headEl, bodyEl, docEl}, so a test can seed a subtree or override
// selector stubs for the init path it exercises.
export function loadScript(scriptPath, opts = {}) {
  const absPath = path.isAbsolute(scriptPath) ? scriptPath : path.join(REPO_ROOT, scriptPath);
  const base = path.basename(absPath);
  const relPath = path.relative(REPO_ROOT, absPath).split(path.sep).join('/');
  const code = fs.readFileSync(absPath, 'utf8');
  const { ctx, sandbox, reg, documentStub } = makeContext(base, opts);
  if (typeof opts.seed === 'function') {
    opts.seed({ document: documentStub, sandbox, El, reg, headEl: reg.headEl, bodyEl: reg.bodyEl, docEl: reg.docEl });
  }
  let error = null;
  try {
    new vm.Script(code, { filename: relPath }).runInContext(ctx, { timeout: 5000 });
  } catch (e) {
    error = String((e && e.message) || e);
    reg.errors.push(error);
  }
  return {
    reg, sandbox, error, code, relPath, absPath,
    menuCommands: reg.menuCommands, gmCalls: reg.gmCalls, gmStore: reg.gmStore,
    document: documentStub,
  };
}

// Bounded drain. One tick runs each currently-active matching timer
// once; intervals stay active unless their callback clears them.
// Errors are collected on reg.errors, never swallowed silently.
export function drainTimers(reg, { types = ['timeout', 'raf'], maxTicks = 1000 } = {}) {
  let drained = 0;
  for (let tick = 0; tick < maxTicks; tick++) {
    const pending = [...reg.active.values()].filter((t) => types.includes(t.type));
    if (!pending.length) break;
    for (const t of pending) {
      if (!reg.active.has(t.id)) continue;
      if (t.type !== 'interval') { reg.active.delete(t.id); t.active = false; }
      drained++;
      try { t.fn(...(t.type === 'raf' ? [0] : t.args)); } catch (e) { reg.errors.push(String((e && e.message) || e)); }
    }
  }
  return drained;
}

export function fireObservers(reg, records) {
  let calls = 0;
  const errors = [];
  for (const ob of reg.observers.filter((o) => o._observing)) {
    calls++;
    try { ob._cb(records, ob); } catch (e) { errors.push(String((e && e.message) || e)); }
  }
  return { calls, errors, error: errors[0] || null };
}

export function fireListeners(reg, target, type, event = {}) {
  let calls = 0;
  const errors = [];
  for (const l of reg.listeners.filter((x) => x.target === target && x.type === type && typeof x.fn === 'function')) {
    calls++;
    try { l.fn(event); } catch (e) { errors.push(String((e && e.message) || e)); }
  }
  return { calls, errors, error: errors[0] || null };
}

export function activeTimers(reg, type) {
  return [...reg.active.values()].filter((t) => !type || t.type === type);
}


