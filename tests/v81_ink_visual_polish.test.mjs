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
    value: id === 'accountInput' ? 'V81Tester' : '',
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
  const calls = { radial: 0, linear: 0, bezier: 0, quad: 0 };
  const proxy = new Proxy(
    {
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
      globalAlpha: 1, shadowColor: '', shadowBlur: 0, font: '', textAlign: 'left',
      createLinearGradient: () => { calls.linear++; return gradient; },
      createRadialGradient: () => { calls.radial++; return gradient; },
      bezierCurveTo: () => { calls.bezier++; },
      quadraticCurveTo: () => { calls.quad++; },
      measureText: (t) => ({ width: String(t).length * 8 }), setLineDash: noop,
      __calls: calls,
    },
    { get(target, prop) { return prop in target ? target[prop] : noop; } }
  );
  return proxy;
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
      get ctx() { return ctx; },
      get ZONES() { return ZONES; },
      draw, drawInkAtmosphere, drawVillageStreet, enterZone, loadAccount,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__ };
}

test('v8.1: drawInkAtmosphere renders multi-layer ink mountains, drifting mist, and glowing moon without errors', () => {
  const { G } = loadGameHarness();
  G.loadAccount('VisualTester');
  G.setAppMode('playing');
  G.enterZone('village');
  const beforeRadial = G.ctx.__calls.radial;
  const beforeLinear = G.ctx.__calls.linear;
  G.drawInkAtmosphere(G.ZONES.village);
  assert.ok(G.ctx.__calls.radial > beforeRadial, 'moon & atmosphere should use radial gradients');
  assert.ok(G.ctx.__calls.linear > beforeLinear, 'ink mountain layers should use linear gradients');
});

test('v8.1: drawVillageStreet renders flying-eave architecture with curved roofs and lantern radial halos', () => {
  const { G } = loadGameHarness();
  G.loadAccount('StreetVisuals');
  G.setAppMode('playing');
  G.enterZone('village');
  const beforeQuad = G.ctx.__calls.quad;
  const beforeRadial = G.ctx.__calls.radial;
  G.drawVillageStreet();
  assert.ok(G.ctx.__calls.quad > beforeQuad, 'flying-eave roofs & lantern ropes should use quadratic curves');
  assert.ok(G.ctx.__calls.radial > beforeRadial, 'lanterns should render warm radial halos');
});

test('v8.1: draw() renders cleanly across 硯台村, 青墨山脈, 白紙荒原, and 千層天梯之巔', () => {
  const { G } = loadGameHarness();
  G.loadAccount('ZoneVisuals');
  G.setAppMode('playing');
  for (const zid of ['village', 'wild', 'wild_blank', 'final_boss']) {
    G.enterZone(zid);
    assert.doesNotThrow(() => G.draw(), `draw() should succeed in ${zid}`);
  }
});
