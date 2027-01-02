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
    value: id === 'accountInput' ? 'V87Tester' : '',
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
      get TERRAIN_FEATURES() { return TERRAIN_FEATURES; },
      get HOLD_E_FRAMES() { return HOLD_E_FRAMES; },
      get UNIQUE_CHAR_SKILLS() { return UNIQUE_CHAR_SKILLS; },
      get CHARACTERS() { return CHARACTERS; },
      get player() { return player; },
      get keys() { return keys; },
      get skillEffects() { return skillEffects; },
      updateClimbing, drawTerrainFeatures, triggerHoldSkill,
      enterZone, loadAccount, unlockCharacter, selectCharacter,
      setAppMode: (m) => { appMode = m; },
      setEnemies: (list) => { enemies = list; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__ };
}

test('v8.7: defines diverse 2D terrain features (cliff, vine_wall, bridge, slope, floating_island, city_wall)', () => {
  const { G } = loadGameHarness();
  const types = new Set(G.TERRAIN_FEATURES.map((t) => t.kind));
  for (const kind of ['cliff', 'vine_wall', 'bridge', 'slope', 'floating_island', 'city_wall']) {
    assert.ok(types.has(kind), `terrain feature kind ${kind} should exist`);
  }
  G.loadAccount('TerrainTester');
  G.enterZone('world');
  assert.doesNotThrow(() => G.drawTerrainFeatures());
});

test('v8.7: player can freely climb ANY vertical wall or city gate wall edge by holding W', () => {
  const { G } = loadGameHarness();
  G.loadAccount('ClimbTester');
  G.setAppMode('playing');
  G.enterZone('world');
  G.player.x = G.CITY_GATE_X - 24;
  G.player.h = 0;
  G.player.stamina = 100;
  G.keys['KeyW'] = true;

  const climbed = G.updateClimbing();
  assert.equal(climbed, true, 'should climb when near city wall holding W');
  assert.ok(G.player.h > 0, 'climbing must lift player upward');
  assert.ok(G.player.stamina < 100, 'climbing consumes a bit of stamina');
});

test('v8.7: every character has an enhanced unique Hold-E skill (>= 0.4s / 24 frames)', () => {
  const { G } = loadGameHarness();
  assert.equal(G.HOLD_E_FRAMES, 24);
  for (const cid of Object.keys(G.CHARACTERS)) {
    const u = G.UNIQUE_CHAR_SKILLS[cid];
    assert.ok(u && u.holdName && u.holdDesc, `character ${cid} must define holdName and holdDesc`);
  }

  G.loadAccount('HoldETester');
  G.setAppMode('playing');
  G.enterZone('world');
  G.unlockCharacter('mage');
  G.selectCharacter('mage');
  G.player.x = 5000;
  G.player.holdSkCooldown = 0;
  const dummy = {
    name: '木樁', x: 5060, z: 530, h: 0, vx: 0, vz: 0,
    hp: 500, maxHp: 500, dmg: 0, color: '#ef4444', scale: 1,
    cd: 999, hurtTimer: 0, slowTimer: 0, freezeTimer: 0, burnTimer: 0, burnTick: 0, shockTimer: 0, shockTick: 0, stunTimer: 0,
    walkCycle: 0, facing: -1, aggro: false
  };
  G.setEnemies([dummy]);

  const res = G.triggerHoldSkill();
  assert.equal(res.ok, true);
  assert.ok(G.player.holdSkCooldown > 0, 'hold-E skill sets independent cooldown');
  assert.equal(dummy.hp, 500, 'catalyst mage hold-E summon remains non-offensive');
});
