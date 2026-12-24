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
    value: id === 'accountInput' ? 'V71Tester' : '',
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
      get WEAPONS() { return WEAPONS; },
      get ITEM_DEFS() { return ITEM_DEFS; },
      get DECORATIVE_NPCS() { return typeof DECORATIVE_NPCS !== 'undefined' ? DECORATIVE_NPCS : []; },
      get saveData() { return saveData; },
      get triggerAmbushEvent() { return typeof triggerAmbushEvent === 'function' ? triggerAmbushEvent : null; },
      unequipRelic, equipRelic, buyRelic3Star, useInventoryItem, openNpcMenu,
      loadAccount, enterZone, draw,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { html, G: sandbox.__TEST__, elements };
}

test('v7.1: ambush event and minigame are removed', () => {
  const { html, G } = loadGameHarness();
  assert.equal(G.triggerAmbushEvent, null, 'triggerAmbushEvent should be removed');
  assert.ok(!html.includes('id="openMinigameBtn"'), 'openMinigameBtn should be removed');
  assert.ok(!html.includes('id="minigameOverlay"'), 'minigameOverlay should be removed');
});

test('v7.1: top bar collapses extra actions into single menu button and elder integrates story/world/daily', () => {
  const { html, G, elements } = loadGameHarness();
  assert.ok(html.includes('id="openMainMenuBtn"'), 'should have single main menu toggle button');
  assert.ok(html.includes('id="mainMenuOverlay"'), 'should have collapsible main menu overlay');

  G.loadAccount('ElderMenu');
  G.setAppMode('playing');
  G.enterZone('village');
  G.openNpcMenu({ id: 'elder', name: '村長', icon: '👑' });
  const grid = elements.get('npcGrid');
  assert.ok(grid.children.length >= 4, 'elder menu should include story, world level/promotion, daily commissions, and details');
});

test('v7.1: banner relics support unequipping individual slots', () => {
  const { G } = loadGameHarness();
  G.loadAccount('RelicUnequip');
  G.saveData.gold = 1000;
  assert.equal(G.buyRelic3Star('flag_atk_3').ok, true);
  assert.equal(G.equipRelic('warrior', 'flag_atk_3').ok, true);
  assert.equal(G.saveData.charRelics.warrior.length, 1);
  assert.equal(G.unequipRelic('warrior', 0).ok, true);
  assert.equal(G.saveData.charRelics.warrior.length, 0);
});

test('v7.1: adds scythe, dagger, and throwing weapons plus new utility gadgets and decorative NPCs', () => {
  const { G } = loadGameHarness();
  const weps = Object.values(G.WEAPONS);
  assert.ok(weps.some((w) => w.subType === 'scythe' || w.name.includes('鐮')), 'should include scythe weapons');
  assert.ok(weps.some((w) => w.subType === 'dagger' || w.name.includes('匕')), 'should include dagger weapons');
  assert.ok(weps.some((w) => w.subType === 'throwing' || w.name.includes('手裡劍') || w.name.includes('飛刀')), 'should include throwing weapons');

  for (const id of ['smoke_bomb', 'lucky_charm', 'recall_scroll', 'whetstone', 'energy_candy']) {
    assert.ok(G.ITEM_DEFS[id], `gadget ${id} should be defined in ITEM_DEFS`);
  }
  assert.ok(G.DECORATIVE_NPCS.length >= 10, 'should add at least 10 purely decorative ambient NPCs');

  G.loadAccount('GadgetTester');
  G.setAppMode('playing');
  G.enterZone('village');
  G.saveData.inventory.whetstone = 1;
  assert.equal(G.useInventoryItem('whetstone'), true, 'whetstone gadget should be usable');
  assert.doesNotThrow(() => G.draw());
});
