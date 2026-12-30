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
    value: id === 'accountInput' ? 'V74Tester' : '',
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
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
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
      get ELEMENTAL_REACTIONS() { return typeof ELEMENTAL_REACTIONS !== 'undefined' ? ELEMENTAL_REACTIONS : null; },
      get SUMMON_DEFS() { return typeof SUMMON_DEFS !== 'undefined' ? SUMMON_DEFS : null; },
      get summons() { return typeof summons !== 'undefined' ? summons : []; },
      get saveData() { return saveData; },
      get enemies() { return enemies; },
      get player() { return player; },
      get sfxEnabled() { return typeof sfxEnabled !== 'undefined' ? sfxEnabled : false; },
      applyElementalAura, spawnSummon, updateSummons,
      playSfx, exportSaveCode, importSaveCode, switchSquadSlot,
      loadAccount, enterZone, draw,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__ };
}

test('v7.4: elemental reaction requires TWO DIFFERENT elements (same element refreshes aura only)', () => {
  const { G } = loadGameHarness();
  G.loadAccount('ReactHero');
  G.setAppMode('playing');
  G.enterZone('wild');

  const en = { name: '標靶怪', x: 700, z: 500, hp: 5000, maxHp: 5000, dmg: 10, color: '#fff', scale: 1, facing: -1, aggro: true, aura: null };
  G.enemies.push(en);

  // First fire applies aura, NO reaction
  const r1 = G.applyElementalAura(en, 'fire');
  assert.equal(r1, null, 'single element must NOT trigger a reaction');
  assert.equal(en.elementAura, 'fire');

  // Same element (fire again) still NO reaction
  const r2 = G.applyElementalAura(en, 'fire');
  assert.equal(r2, null, 'same element repeated must NOT trigger a reaction');
  assert.equal(en.elementAura, 'fire');

  // Second different element (ice) triggers MELT reaction and clears aura
  const r3 = G.applyElementalAura(en, 'ice');
  assert.ok(r3 && r3.id === 'melt', 'fire + ice must trigger melt reaction');
  assert.equal(en.elementAura, null, 'aura should be consumed after reaction');

  // Ice + thunder triggers superconduct
  G.applyElementalAura(en, 'ice');
  const r4 = G.applyElementalAura(en, 'thunder');
  assert.ok(r4 && r4.id === 'superconduct', 'ice + thunder must trigger superconduct reaction');

  // Fire + thunder triggers overload
  G.applyElementalAura(en, 'fire');
  const r5 = G.applyElementalAura(en, 'thunder');
  assert.ok(r5 && r5.id === 'overload', 'fire + thunder must trigger overload reaction');
});

test('v7.4: off-field summons include finite-HP strong attackers and infinite-HP aura applicators', () => {
  const { G } = loadGameHarness();
  assert.ok(G.SUMMON_DEFS, 'SUMMON_DEFS should be defined');
  const defs = Object.values(G.SUMMON_DEFS);
  const finite = defs.find((d) => !d.infiniteHp);
  const infinite = defs.find((d) => d.infiniteHp);
  assert.ok(finite && infinite, 'must have both finite-HP and infinite-HP summons');
  assert.ok(finite.dmg > infinite.dmg, 'finite-HP summons should deal higher damage than infinite-HP summons');

  G.loadAccount('Summoner');
  G.setAppMode('playing');
  G.enterZone('wild');
  const en = { name: '木樁', x: G.player.x + 120, z: G.player.z, hp: 5000, maxHp: 5000, dmg: 10, color: '#fff', scale: 1, facing: -1, aggro: true };
  G.enemies.push(en);

  // Spawn finite-HP summon and verify it attacks
  const sf = G.spawnSummon(finite.id);
  assert.ok(sf && sf.hp > 0 && !sf.infiniteHp);

  // Spawn infinite-HP summon and verify it applies element aura periodically
  const si = G.spawnSummon(infinite.id);
  assert.ok(si && si.infiniteHp === true);
  for (let i = 0; i < 65; i++) G.updateSummons();
  assert.ok(en.elementAura !== null && en.elementAura !== undefined, 'infinite-HP summon should periodically apply elemental aura to mobs');
  assert.doesNotThrow(() => G.draw());
});

test('v7.4: save export/import, Web Audio safe play, 6 city landmarks render, and squad swap grants brief invincibility', () => {
  const { G } = loadGameHarness();
  G.loadAccount('PolishHero');
  G.saveData.gold = 4321;
  const code = G.exportSaveCode();
  assert.ok(typeof code === 'string' && code.length > 20, 'exportSaveCode should return non-empty Base64 code');

  G.saveData.gold = 1;
  const ok = G.importSaveCode(code);
  assert.equal(ok.ok, true);
  assert.equal(G.saveData.gold, 4321, 'importSaveCode should restore saved gold');

  assert.doesNotThrow(() => G.playSfx('hit'));
  assert.doesNotThrow(() => G.playSfx('reaction'));

  G.setAppMode('playing');
  for (const cid of ['city_iron', 'city_frost', 'city_flame', 'city_jade', 'city_thunder', 'city_star']) {
    G.enterZone(cid);
    assert.doesNotThrow(() => G.draw(), `city landmark should render cleanly in ${cid}`);
  }

  G.saveData.squad = ['warrior', 'thundergod'];
  G.player.invincibleTimer = 0;
  G.switchSquadSlot(2);
  assert.ok(G.player.invincibleTimer >= 20, 'switching squad slot should grant brief invincibility frames');
});
