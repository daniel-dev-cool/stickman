import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const INDEX_HTML_PATH = path.resolve(import.meta.dirname, '..', 'index.html');

function createMockElement(id = '', tag = 'div') {
  const listeners = {};
  const classes = new Set();
  return {
    id, tagName: tag.toUpperCase(), dataset: {}, style: {},
    value: id === 'accountInput' ? 'V86Tester' : '',
    textContent: '', innerHTML: '',
    width: id === 'game' ? 1360 : 280, height: id === 'game' ? 680 : 340,
    clientWidth: 300, clientHeight: 200, children: [], className: '',
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
      contains: (c) => classes.has(c),
    },
    appendChild(child) { this.children.push(child); return child; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    dispatchEvent(type, event = {}) { for (const fn of listeners[type] || []) fn(event); },
    getBoundingClientRect() { return { left: 0, top: 0, width: 1360, height: 680 }; },
    getContext() { return createMockCtx(); },
  };
}

function createMockCtx() {
  const noop = () => {};
  const gradient = { addColorStop: noop };
  return new Proxy(
    {
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
      globalAlpha: 1, shadowColor: '', shadowBlur: 0, font: '', textAlign: 'left',
      createLinearGradient: () => gradient, createRadialGradient: () => gradient,
      measureText: (t) => ({ width: String(t).length * 8 }), setLineDash: noop,
    },
    { get(target, prop) { return prop in target ? target[prop] : noop; } }
  );
}

function loadGameHarness() {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'index.html should contain an inline <script> tag');

  const elements = new Map();
  const ensureEl = (id, tag = 'div') => {
    if (!elements.has(id)) elements.set(id, createMockElement(id, tag));
    return elements.get(id);
  };
  ensureEl('game', 'canvas');

  const storage = new Map();
  const sandbox = {
    console, Math, Date, JSON, Array, Object, String, Number, Set, Map,
    document: {
      getElementById: (id) => ensureEl(id),
      createElement: (tag) => createMockElement('', tag),
      querySelectorAll: () => [],
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    window: { addEventListener: () => {}, dispatchEvent: () => {} },
    requestAnimationFrame: () => 0,
  };

  const instrumentedScript = `
    ${scriptMatch[1]}
    globalThis.__TEST__ = {
      get CITY_GATE_X() { return CITY_GATE_X; },
      get PLATFORM_HEIGHT_BONUS() { return PLATFORM_HEIGHT_BONUS; },
      get terrainPlatforms() { return terrainPlatforms; },
      get enemies() { return enemies; },
      enterZone, loadAccount,
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__ };
}

test('v8.6: platforms are raised cleanly by PLATFORM_HEIGHT_BONUS (all >= 100px)', () => {
  const { G } = loadGameHarness();
  G.loadAccount('PlatTester');
  G.enterZone('world');
  assert.equal(G.PLATFORM_HEIGHT_BONUS, 48);
  assert.ok(G.terrainPlatforms.length >= 6);
  for (const pl of G.terrainPlatforms) {
    assert.ok(pl.h >= 100, `platform height should be raised (>=100), got ${pl.h}`);
  }
});

test('v8.6: world spawns slightly more wild monsters (8 wild + 2 elites), all outside city gate', () => {
  const { G } = loadGameHarness();
  G.loadAccount('SpawnTester');
  G.enterZone('world');
  const wildCount = G.enemies.filter((e) => !e.isElite).length;
  assert.equal(wildCount, 8, `world should spawn 8 wild monsters, got ${wildCount}`);
  for (const en of G.enemies) {
    assert.ok(en.x > G.CITY_GATE_X, `enemy ${en.name} must spawn outside city gate`);
  }
});
