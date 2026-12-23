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
    value: id === 'accountInput' ? 'V66Tester' : '',
    textContent: '', innerHTML: '',
    width: id === 'game' ? 1360 : 200, height: id === 'game' ? 680 : 200,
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

function createMockCtx(calls = []) {
  const noop = () => {};
  const gradient = { addColorStop: noop };
  return new Proxy(
    {
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
      globalAlpha: 1, shadowColor: '', shadowBlur: 0, font: '', textAlign: 'left',
      createLinearGradient: () => gradient, createRadialGradient: () => gradient,
      measureText: (t) => ({ width: String(t).length * 8 }), setLineDash: noop,
      fillText: (...args) => calls.push({ fn: 'fillText', args }),
      fillRect: (...args) => calls.push({ fn: 'fillRect', args }),
      strokeRect: (...args) => calls.push({ fn: 'strokeRect', args }),
    },
    { get(target, prop) { return prop in target ? target[prop] : noop; } }
  );
}

function loadGameHarness() {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'index.html should contain an inline <script> tag');

  const drawCalls = [];
  const elements = new Map();
  const ensureEl = (id, tag = 'div') => {
    if (!elements.has(id)) elements.set(id, createMockElement(id, tag));
    return elements.get(id);
  };
  const canvasEl = ensureEl('game', 'canvas');
  canvasEl.getContext = () => createMockCtx(drawCalls);

  const storage = new Map();
  const windowListeners = {};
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
    window: {
      addEventListener(type, fn) { (windowListeners[type] ||= []).push(fn); },
      dispatchEvent(type, event = {}) { for (const fn of windowListeners[type] || []) fn(event); },
    },
    requestAnimationFrame: () => 0,
  };

  const instrumentedScript = `
    ${scriptMatch[1]}
    globalThis.__TEST__ = {
      get ZONES() { return ZONES; },
      get STREET_SHOPS() { return typeof STREET_SHOPS !== 'undefined' ? STREET_SHOPS : null; },
      get townspeople() { return typeof townspeople !== 'undefined' ? townspeople : []; },
      get HOSTAGE_MAP() { return HOSTAGE_MAP; },
      get terrainPlatforms() { return terrainPlatforms; },
      get traps() { return traps; },
      get chests() { return chests; },
      get enemies() { return enemies; },
      get hostages() { return hostages; },
      get activeRealmPortal() { return activeRealmPortal; },
      get player() { return player; },
      get saveData() { return saveData; },
      get drawVillageStreet() { return typeof drawVillageStreet === 'function' ? drawVillageStreet : null; },
      get drawMinimap() { return typeof drawMinimap === 'function' ? drawMinimap : null; },
      loadAccount, enterZone, draw, update,
      setAppMode: (m) => { appMode = m; },
      setCameraX: (x) => { cameraX = x; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__, drawCalls, storage };
}

test('v6.6: all 7 maps are expanded to 3x their original width', () => {
  const { G } = loadGameHarness();
  assert.equal(G.ZONES.village.width, 7500);
  assert.equal(G.ZONES.wild.width, 7800);
  assert.equal(G.ZONES.wild_mid.width, 7800);
  assert.equal(G.ZONES.arena.width, 4200);
  assert.equal(G.ZONES.realm_magma.width, 6000);
  assert.equal(G.ZONES.realm_frost.width, 6000);
  assert.equal(G.ZONES.realm_thunder.width, 6000);
});

test('v6.6: village renders prosperous ancient street with shops, lanterns, and strolling townspeople', () => {
  const { G, drawCalls } = loadGameHarness();
  G.loadAccount('StreetHero');
  G.setAppMode('playing');
  G.enterZone('village');

  assert.equal(typeof G.drawVillageStreet, 'function', 'drawVillageStreet should be defined');
  assert.ok(Array.isArray(G.STREET_SHOPS) && G.STREET_SHOPS.length >= 6, 'STREET_SHOPS should define at least 6 street shops');
  assert.ok(Array.isArray(G.townspeople) && G.townspeople.length >= 10, 'townspeople should have at least 10 strolling ambient NPCs');

  const village = G.ZONES.village;
  const maxNpcX = Math.max(...village.npcs.map((n) => n.x));
  assert.ok(maxNpcX > 5500, 'village NPCs should be spread across the 7500px street');
  const maxPortalX = Math.max(...village.portals.map((p) => p.x));
  assert.ok(maxPortalX > 6500, 'village right portal should be near the far end of the 7500px street');

  const initialTownX = G.townspeople[0].x;
  G.update();
  assert.notEqual(G.townspeople[0].x, initialTownX, 'ambient townspeople should stroll during update()');

  drawCalls.length = 0;
  assert.doesNotThrow(() => G.draw());
  const signboardTexts = drawCalls.filter((c) => c.fn === 'fillText' && G.STREET_SHOPS.some((s) => String(c.args[0]).includes(s.sign)));
  assert.ok(signboardTexts.length > 0, 'street shop signboards should be drawn on canvas');
});

test('v6.6: non-village platforms, traps, chests, hostages, and bosses are spread across 3x maps', () => {
  const { G } = loadGameHarness();
  G.loadAccount('Explorer');
  G.setAppMode('playing');

  G.enterZone('wild');
  assert.ok(G.terrainPlatforms.length >= 6, 'wild should have expanded platforms');
  assert.ok(Math.max(...G.terrainPlatforms.map((p) => p.x)) > 4500, 'wild platforms should span across the 7800px map');
  assert.ok(Math.max(...G.traps.map((t) => t.x)) > 4000, 'wild traps should span across the 7800px map');
  assert.ok(Math.max(...G.chests.map((c) => c.x)) > 4500, 'wild chests should span across the 7800px map');
  assert.ok(Math.max(...G.HOSTAGE_MAP.wild.map((h) => h.x)) > 4500, 'wild hostages should be spread out');

  G.enterZone('wild_mid');
  assert.ok(Math.max(...G.HOSTAGE_MAP.wild_mid.map((h) => h.x)) > 4000, 'wild_mid hostage should be spread out');

  G.enterZone('arena');
  const champ = G.enemies.find((e) => e.isBoss);
  assert.ok(champ && champ.x > 2200, 'arena champion should be positioned further right in 4200px arena');
  assert.ok(Math.max(...G.HOSTAGE_MAP.arena.map((h) => h.x)) > 3000, 'arena hostage should be spread out');

  G.enterZone('realm_magma');
  const realmBoss = G.enemies.find((e) => e.isRealmBoss);
  assert.ok(realmBoss && realmBoss.x > 3500, 'realm boss should be positioned deeper inside the 6000px realm');
});

test('v6.6: top-right minimap renders cleanly across village, wild, and realm zones', () => {
  const { G, drawCalls } = loadGameHarness();
  G.loadAccount('Navigator');
  G.setAppMode('playing');
  assert.equal(typeof G.drawMinimap, 'function', 'drawMinimap should be defined');

  for (const zid of ['village', 'wild', 'realm_frost']) {
    G.enterZone(zid);
    drawCalls.length = 0;
    assert.doesNotThrow(() => G.draw(), `draw() should not throw in ${zid}`);
    const minimapHeader = drawCalls.find((c) => c.fn === 'fillText' && String(c.args[0]).includes('小地圖'));
    assert.ok(minimapHeader, `minimap label should render in ${zid}`);
  }
});
