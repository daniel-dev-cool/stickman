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
    value: id === 'accountInput' ? 'V85Tester' : '',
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
      get STREET_SHOPS() { return STREET_SHOPS; },
      get HOUSE_INTERIORS() { return HOUSE_INTERIORS; },
      get ZONES() { return ZONES; },
      get STORY_NPCS() { return STORY_NPCS; },
      get DECORATIVE_NPCS() { return DECORATIVE_NPCS; },
      get currentZoneId() { return currentZoneId; },
      get saveData() { return saveData; },
      get player() { return player; },
      get enemies() { return enemies; },
      get activeTrialCharId() { return activeTrialCharId; },
      getCurrentCharacter, enterHouseInterior, exitHouseInterior,
      startCharacterTrial, exitCharacterTrial,
      tryInteract: tryInteractR, enterZone, loadAccount, draw,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__, elements };
}

test('v8.5: every main-city house in STREET_SHOPS has an enterable 2D indoor interior map', () => {
  const { G } = loadGameHarness();
  G.loadAccount('InteriorHero');
  G.setAppMode('playing');
  G.enterZone('world');

  assert.equal(Object.keys(G.HOUSE_INTERIORS).length, G.STREET_SHOPS.length, 'every shop/house must have an interior');
  const firstShop = G.STREET_SHOPS[0];
  const enterRes = G.enterHouseInterior(firstShop.sign);
  assert.equal(enterRes.ok, true);
  assert.ok(G.currentZoneId.startsWith('interior_'), 'should enter indoor interior zone');
  assert.doesNotThrow(() => G.draw(), 'indoor interior renders cleanly in 2D');

  const exitRes = G.exitHouseInterior();
  assert.equal(exitRes.ok, true);
  assert.equal(G.currentZoneId, 'world', 'exiting house returns to seamless world');
});

test('v8.5: NPC dialogue interaction works inside seamless world (STORY_NPCS & DECORATIVE_NPCS)', () => {
  const { G, elements } = loadGameHarness();
  G.loadAccount('NpcTalker');
  G.setAppMode('playing');
  G.enterZone('world');

  // Talk to a STORY_NPC in world
  const sn = G.STORY_NPCS[0];
  G.player.x = sn.x;
  G.player.z = sn.z;
  G.tryInteract();
  assert.equal(G.saveData.storyFlags[sn.flag], true, 'must be able to talk to STORY_NPC in world');

  // Talk to a DECORATIVE_NPC in world
  G.setAppMode('playing');
  const dn = G.DECORATIVE_NPCS[0];
  G.player.x = dn.x;
  G.player.z = dn.z;
  G.tryInteract();
  assert.ok(elements.get('villagerTitle').textContent.includes(dn.name), 'must be able to talk to DECORATIVE_NPC in world');
});

test('v8.5: character trial stage lets player test locked 5-star hero without permanently unlocking it', () => {
  const { G } = loadGameHarness();
  G.loadAccount('TrialTester');
  G.setAppMode('playing');
  G.enterZone('world');
  G.saveData.unlockedChars = ['warrior'];
  G.saveData.selectedChar = 'warrior';

  const startRes = G.startCharacterTrial('sword_emperor');
  assert.equal(startRes.ok, true);
  assert.equal(G.currentZoneId, 'trial_stage');
  assert.equal(G.activeTrialCharId, 'sword_emperor');
  assert.equal(G.getCurrentCharacter().id, 'sword_emperor', 'trial should let player play the locked 5-star hero');
  assert.equal(G.saveData.unlockedChars.includes('sword_emperor'), false, 'trial hero must NOT be unlocked permanently');
  assert.ok(G.enemies.length >= 1, 'trial stage should spawn training dummy');

  const exitRes = G.exitCharacterTrial();
  assert.equal(exitRes.ok, true);
  assert.equal(G.activeTrialCharId, null);
  assert.equal(G.currentZoneId, 'world');
  assert.equal(G.getCurrentCharacter().id, 'warrior', 'exiting trial restores original character');
  assert.equal(G.saveData.unlockedChars.includes('sword_emperor'), false, 'trial hero still locked after exiting');
});
