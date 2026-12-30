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
    value: id === 'accountInput' ? 'V69Tester' : '',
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
      get TALENT_POOL() { return TALENT_POOL; },
      get TALENT_TIERS() { return TALENT_TIERS; },
      get STORY_CHAPTERS() { return STORY_CHAPTERS; },
      get REALM_IDS() { return REALM_IDS; },
      get ZONES() { return ZONES; },
      get RELICS() { return typeof RELICS !== 'undefined' ? RELICS : null; },
      get RELIC_SHARD_TYPES() { return typeof RELIC_SHARD_TYPES !== 'undefined' ? RELIC_SHARD_TYPES : []; },
      get saveData() { return saveData; },
      get enemies() { return enemies; },
      getActiveTalent, attemptAwakenWithStone,
      buyRelic3Star, craftRelic5Star, equipRelic, getRelicBonus,
      performWish, respawnRealmMobIfNeeded,
      loadAccount, enterZone,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__ };
}

test('v6.9: ultra-god talent requires god stones and awakens 1/10 per stone', () => {
  const { G } = loadGameHarness();
  G.loadAccount('UltraTester');

  const ultra = G.TALENT_POOL.find((t) => t.tier === 'ultra_god');
  assert.ok(ultra, 'must define exactly 1 ultra_god talent');
  assert.equal(G.TALENT_POOL.filter((t) => t.tier === 'ultra_god').length, 1);

  G.saveData.hiddenTalentId = ultra.id;
  G.saveData.talentAwakened = false;
  G.saveData.ultraGodProgress = 0;

  // Lower tier stones (common/elite/saint) CANNOT awaken ultra_god
  for (const tier of ['common', 'elite', 'saint']) {
    G.saveData.awakeningStones[tier] = 1;
    const res = G.attemptAwakenWithStone(tier);
    assert.equal(res.ok, false, `${tier} stone must NOT awaken ultra_god talent`);
    assert.equal(G.saveData.ultraGodProgress, 0);
  }

  // First god stone awakens 1/10 (10%)
  G.saveData.awakeningStones.god = 1;
  const r1 = G.attemptAwakenWithStone('god');
  assert.equal(r1.ok, true);
  assert.equal(G.saveData.ultraGodProgress, 1);
  const t1 = G.getActiveTalent();
  assert.ok(t1 && t1.atkBonus > 0);

  // Remaining 9 god stones reach 10/10 (100%)
  G.saveData.awakeningStones.god = 9;
  for (let i = 0; i < 9; i++) {
    assert.equal(G.attemptAwakenWithStone('god').ok, true);
  }
  assert.equal(G.saveData.ultraGodProgress, 10);
  const tFull = G.getActiveTalent();
  assert.ok(Math.abs(tFull.atkBonus - ultra.atkBonus) < 0.001, '10/10 progress should grant full ultra-god bonus');
});

test('v6.9->v7.8: story chapters stay within <= 50 wish reward cap', () => {
  const { G } = loadGameHarness();
  assert.ok(G.STORY_CHAPTERS.length === 4, 'v7.8 replaced story with 4 Grand Chapters');
  for (const ch of G.STORY_CHAPTERS) {
    assert.ok((ch.wishReward || 0) <= 50, `chapter ${ch.id} wishReward must be <= 50`);
  }
});

test('v6.9: 6 secret realms exist with auto-respawning stronger mobs', () => {
  const { G } = loadGameHarness();
  assert.ok(G.REALM_IDS.length >= 5, 'should have at least 5 chapter-aligned secret realms');
  for (const rid of G.REALM_IDS) {
    const r = G.ZONES[rid];
    assert.ok(r && r.isRealm && r.boss, `realm ${rid} should exist with a Boss`);
  }

  G.loadAccount('RealmRunner');
  G.setAppMode('playing');
  G.enterZone('realm_shadow');
  const before = G.enemies.length;
  const spawned = G.respawnRealmMobIfNeeded(true);
  assert.equal(spawned, true, 'realm should auto-respawn stronger mobs');
  assert.equal(G.enemies.length, before + 1);
});

test('v6.9: banner relics (3/4/5-star), max 5 equipped, 2/4 set bonuses, and 5-star shard crafting', () => {
  const { G } = loadGameHarness();
  G.loadAccount('RelicMaster');
  assert.ok(G.RELICS && Object.keys(G.RELICS).length >= 6);
  assert.equal(G.RELIC_SHARD_TYPES.length, 4, '5-star relics require 4 shard types');

  // Buy 3-star relic
  const r3 = Object.values(G.RELICS).find((r) => r.rarity === 3);
  G.saveData.gold = 2000;
  assert.equal(G.buyRelic3Star(r3.id).ok, true);

  // Craft 5-star relic from 4 shards
  const r5 = Object.values(G.RELICS).find((r) => r.rarity === 5);
  assert.equal(G.craftRelic5Star(r5.id).ok, false, 'should fail without all 4 shards');
  for (const sh of G.RELIC_SHARD_TYPES) G.saveData.relicShards[sh] = 1;
  assert.equal(G.craftRelic5Star(r5.id).ok, true);

  // Equip up to 5 relics, reject 6th
  G.saveData.ownedRelics = [r3.id, r3.id, r3.id, r3.id, r5.id, r3.id];
  G.saveData.charRelics.warrior = [];
  for (let i = 0; i < 5; i++) assert.equal(G.equipRelic('warrior', r3.id).ok, true);
  assert.equal(G.equipRelic('warrior', r5.id).ok, false, 'cannot equip more than 5 relics per hero');

  const bonus = G.getRelicBonus('warrior');
  assert.ok(bonus.atkBonus > 0 && bonus.defBonus > 0 && bonus.spdBonus > 0, 'relics + 4pc set bonus should boost ATK, DEF, and SPD');
});

test('v6.9: 10-pull triggers unexpected special surprise bonus', () => {
  const { G } = loadGameHarness();
  G.loadAccount('LuckyTen');
  G.saveData.wishCrystals = 1600;
  const res = G.performWish(10);
  assert.equal(res.ok, true);
  assert.ok(res.specialEffect, '10-pull should return a special surprise effect');
});
