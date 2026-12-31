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
    value: id === 'accountInput' ? 'V82Tester' : '',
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
  const calls = { quad: 0, bezier: 0, arc: 0, fillText: [] };
  return new Proxy(
    {
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
      globalAlpha: 1, shadowColor: '', shadowBlur: 0, font: '', textAlign: 'left',
      createLinearGradient: () => gradient, createRadialGradient: () => gradient,
      quadraticCurveTo: () => { calls.quad++; },
      bezierCurveTo: () => { calls.bezier++; },
      arc: () => { calls.arc++; },
      fillText: (t) => { calls.fillText.push(String(t)); },
      measureText: (t) => ({ width: String(t).length * 8 }), setLineDash: noop,
      __calls: calls,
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
      get SYSTEMS_ENABLED() { return SYSTEMS_ENABLED; },
      get WEAPON_CATEGORIES() { return WEAPON_CATEGORIES; },
      get WEAPONS() { return WEAPONS; },
      get CHARACTERS() { return CHARACTERS; },
      get ZONES() { return ZONES; },
      get FIXED_REALM_PORTALS() { return FIXED_REALM_PORTALS; },
      get SIDE_QUESTS() { return SIDE_QUESTS; },
      get saveData() { return saveData; },
      get player() { return player; },
      get ctx() { return ctx; },
      drawWeaponModel, drawQuestArrow, acceptSideQuest, maybeTriggerMonsterSideQuest,
      getActiveSideQuest, completeSideQuest, enterZone, loadAccount,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__ };
}

test('v8.2: martialArts, promotion, and talentAwakening are disabled while weapons stay enabled', () => {
  const { G } = loadGameHarness();
  assert.equal(G.SYSTEMS_ENABLED.martialArts, false);
  assert.equal(G.SYSTEMS_ENABLED.promotion, false);
  assert.equal(G.SYSTEMS_ENABLED.talentAwakening, false);
  assert.equal(G.SYSTEMS_ENABLED.weapons, true);
});

test('v8.2: scythe and throwing are separate categories with dedicated classes, crescent scythe model, and lifesteal scythe 吸血', () => {
  const { G } = loadGameHarness();
  assert.ok(G.WEAPON_CATEGORIES.scythe, 'scythe must have its own category');
  assert.ok(G.WEAPON_CATEGORIES.throwing, 'throwing must have its own category');

  // Dedicated compatible classes
  assert.ok(G.CHARACTERS.reaper_scythe && G.CHARACTERS.reaper_scythe.weaponCategory === 'scythe');
  assert.ok(G.CHARACTERS.shuriken_master && G.CHARACTERS.shuriken_master.weaponCategory === 'throwing');

  // Existing scythes & throwing weapons migrated to their own categories
  assert.equal(G.WEAPONS.scythe_reaper.category, 'scythe');
  assert.equal(G.WEAPONS.scythe_moon.category, 'scythe');
  assert.equal(G.WEAPONS.shuriken_gale.category, 'throwing');
  assert.equal(G.WEAPONS.kunai_frost.category, 'throwing');

  // New lifesteal scythe named 吸血
  const vs = G.WEAPONS.lifesteal_scythe;
  assert.ok(vs, 'lifesteal_scythe must exist');
  assert.equal(vs.category, 'scythe');
  assert.equal(vs.name, '吸血');
  assert.equal(vs.trait, 'lifesteal');

  // Scythe renders unmistakably curved blade (uses quadraticCurveTo / bezierCurveTo)
  const beforeCurve = G.ctx.__calls.quad + G.ctx.__calls.bezier;
  G.drawWeaponModel(vs, false);
  assert.ok(G.ctx.__calls.quad + G.ctx.__calls.bezier > beforeCurve, 'scythe must draw a curved crescent blade distinct from claymore');
});

test('v8.2: single seamless 22000px open world map with 5 fixed secret realm portals', () => {
  const { G } = loadGameHarness();
  assert.ok(G.ZONES.world, 'seamless world zone must exist');
  assert.equal(G.ZONES.world.width, 22000, 'world map width should be 22000px');
  assert.equal(G.FIXED_REALM_PORTALS.length, 5, 'must have 5 fixed secret realm portals');
  for (const fp of G.FIXED_REALM_PORTALS) {
    assert.ok(G.ZONES[fp.target], `fixed portal targets valid realm ${fp.target}`);
    assert.ok(fp.x > 0 && fp.x < 22000);
  }
});

test('v8.2: side quests trigger from NPCs or monsters and render golden waypoint arrow', () => {
  const { G } = loadGameHarness();
  G.loadAccount('QuestHero');
  G.setAppMode('playing');
  G.enterZone('world');
  assert.ok(G.SIDE_QUESTS.length >= 4);

  const acc = G.acceptSideQuest(G.SIDE_QUESTS[0].id);
  assert.equal(acc.ok, true);
  assert.equal(G.getActiveSideQuest().id, G.SIDE_QUESTS[0].id);

  const beforeText = G.ctx.__calls.fillText.length;
  G.drawQuestArrow();
  assert.ok(G.ctx.__calls.fillText.length > beforeText, 'drawQuestArrow should render golden waypoint label/distance');

  const done = G.completeSideQuest(G.SIDE_QUESTS[0].id);
  assert.equal(done.ok, true);
  assert.ok(G.saveData.completedSideQuests.includes(G.SIDE_QUESTS[0].id));

  // Monster-triggered side quest works
  const mq = G.maybeTriggerMonsterSideQuest(true);
  assert.ok(mq && mq.ok, 'defeating a monster can trigger a side quest');
});
