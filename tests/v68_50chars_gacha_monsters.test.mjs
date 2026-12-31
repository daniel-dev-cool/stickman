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
    value: id === 'accountInput' ? 'V68Tester' : '',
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
      get CHARACTERS() { return CHARACTERS; },
      get STARTER_CHARS() { return typeof STARTER_CHARS !== 'undefined' ? STARTER_CHARS : []; },
      get MONSTER_TYPES() { return typeof MONSTER_TYPES !== 'undefined' ? MONSTER_TYPES : []; },
      get ELITE_TYPES() { return typeof ELITE_TYPES !== 'undefined' ? ELITE_TYPES : []; },
      get STORY_CHAPTERS() { return STORY_CHAPTERS; },
      get HOSTAGE_MAP() { return HOSTAGE_MAP; },
      get saveData() { return saveData; },
      get chests() { return chests; },
      get player() { return player; },
      get ultCutscene() { return ultCutscene; },
      performWish, spawnEliteShieldEnemy, triggerUlt,
      loadAccount, enterZone, tryInteractR,
      trackDailyCommission, claimDailyCommissions,
      setAppMode: (m) => { appMode = m; },
      setUltCutscene: (v) => { ultCutscene = v; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__ };
}

test('v6.8: roster has 50 characters (5 starters + 10 five-star gacha-only + 35 four-star rescuable)', () => {
  const { G } = loadGameHarness();
  const all = Object.values(G.CHARACTERS);
  assert.equal(all.length, 52, 'total roster should be 52 characters (50 + scythe/throwing masters)');
  assert.equal(G.STARTER_CHARS.length, 5, 'must have exactly 5 starter characters');

  const fiveStars = all.filter((c) => c.rarity === 5);
  const fourStars = all.filter((c) => c.rarity === 4 && !G.STARTER_CHARS.includes(c.id));
  assert.equal(fiveStars.length, 10, 'must have exactly 10 five-star characters');
  assert.equal(fourStars.length, 37, 'must have 37 non-starter four-star characters (35 + 2 new)');

  // Verify no 5-star appears in HOSTAGE_MAP
  for (const list of Object.values(G.HOSTAGE_MAP)) {
    for (const h of list) {
      assert.equal(G.CHARACTERS[h.id]?.rarity, 4, `hostage ${h.id} must be 4-star (5-star is gacha-only)`);
    }
  }

  // New account starts with the 5 starters unlocked
  G.loadAccount('NewRoster');
  for (const sid of G.STARTER_CHARS) {
    assert.ok(G.saveData.unlockedChars.includes(sid), `starter ${sid} should be unlocked`);
  }
});

test('v6.8: gacha costs 160/1600 wish crystals, guarantees 4-star at 10 pulls and 5-star at 100 pulls', () => {
  const { G } = loadGameHarness();
  G.loadAccount('GachaTester');
  G.saveData.wishCrystals = 0;
  assert.equal(G.performWish(1).ok, false, 'should fail without 160 crystals');

  G.saveData.wishCrystals = 1600;
  const tenRes = G.performWish(10);
  assert.equal(tenRes.ok, true);
  assert.equal(tenRes.results.length, 10);
  assert.equal(G.saveData.wishCrystals, 0);
  assert.ok(tenRes.results.some((r) => r.rarity >= 4), '10-pull must guarantee at least one 4-star or 5-star');

  // Test 100-pull hard pity for 5-star
  G.saveData.wishCrystals = 160;
  G.saveData.pity5 = 99;
  const pityRes = G.performWish(1);
  assert.equal(pityRes.ok, true);
  assert.equal(pityRes.results[0].rarity, 5, '100th pull must guarantee a 5-star character');
  assert.equal(G.saveData.pity5, 0, 'pity5 should reset after pulling a 5-star');
});

test('v6.8: wish crystals drop from chests (10-30), daily commissions (20-50), and story (<=50)', () => {
  const { G } = loadGameHarness();
  G.loadAccount('CrystalTester');
  G.setAppMode('playing');
  G.enterZone('wild');

  // Chest drop 10-30
  G.saveData.wishCrystals = 0;
  const ch = G.chests[0];
  G.player.x = ch.x; G.player.z = ch.z;
  G.tryInteractR();
  assert.ok(G.saveData.wishCrystals >= 10 && G.saveData.wishCrystals <= 30, `chest should drop 10-30 crystals, got ${G.saveData.wishCrystals}`);

  // Daily commission drop 20-50
  G.saveData.wishCrystals = 0;
  G.trackDailyCommission('wild_kill', 5);
  const dRes = G.claimDailyCommissions();
  assert.equal(dRes.ok, true);
  assert.ok(G.saveData.wishCrystals >= 20 && G.saveData.wishCrystals <= 50, `daily claim should grant 20-50 crystals, got ${G.saveData.wishCrystals}`);

  // Story chapter rewards cap wish crystals at <= 50
  for (const s of G.STORY_CHAPTERS) {
    assert.ok((s.wishReward || 0) <= 50, `story chapter ${s.id} wishReward must be <= 50`);
  }
});

test('v6.8: diverse normal monsters (8+) and elite monsters (5+), and 4-star ult has no cutscene', () => {
  const { G } = loadGameHarness();
  assert.ok(G.MONSTER_TYPES.length >= 8, 'must have at least 8 normal monster types');
  assert.ok(G.ELITE_TYPES.length >= 5, 'must have at least 5 elite monster types');

  G.loadAccount('UltCheck');
  G.setAppMode('playing');
  G.enterZone('wild');
  const elite = G.spawnEliteShieldEnemy(800, 500);
  assert.ok(elite && elite.isElite);

  // 4-star starter should NOT trigger ult cutscene
  G.saveData.selectedChar = 'warrior'; // 4-star starter
  G.setUltCutscene(null);
  G.player.ult = 100;
  G.triggerUlt();
  assert.equal(G.ultCutscene, null, '4-star character should NOT play ult cutscene');

  // 5-star character SHOULD trigger ult cutscene
  const fiveStar = Object.values(G.CHARACTERS).find((c) => c.rarity === 5);
  G.saveData.unlockedChars.push(fiveStar.id);
  G.saveData.selectedChar = fiveStar.id;
  G.setUltCutscene(null);
  G.player.ult = 100;
  G.triggerUlt();
  assert.ok(G.ultCutscene !== null, '5-star character SHOULD play ult cutscene');
});
