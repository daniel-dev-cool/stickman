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
    value: id === 'accountInput' ? 'V70Tester' : '',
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
      get ZONES() { return ZONES; },
      get CITY_IDS() { return typeof CITY_IDS !== 'undefined' ? CITY_IDS : []; },
      get LOW_WILD_IDS() { return typeof LOW_WILD_IDS !== 'undefined' ? LOW_WILD_IDS : []; },
      get HIGH_WILD_IDS() { return typeof HIGH_WILD_IDS !== 'undefined' ? HIGH_WILD_IDS : []; },
      get MERCHANT_CATALOGS() { return typeof MERCHANT_CATALOGS !== 'undefined' ? MERCHANT_CATALOGS : null; },
      get VILLAGER_QUESTS() { return typeof VILLAGER_QUESTS !== 'undefined' ? VILLAGER_QUESTS : []; },
      get ambushEvent() { return typeof ambushEvent !== 'undefined' ? ambushEvent : null; },
      get allies() { return typeof allies !== 'undefined' ? allies : []; },
      get enemies() { return enemies; },
      get saveData() { return saveData; },
      get currentZoneId() { return currentZoneId; },
      triggerAmbushEvent, resolveAmbushWear, checkAmbushVictory,
      talkToVillager, acceptVillagerQuest, completeVillagerQuest,
      loadAccount, enterZone, draw, update,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__ };
}

test('v7.0: 7 main cities with distinct merchants, 10 low-tier wilds, 5 high-tier wilds, and 1 final Boss room', () => {
  const { G } = loadGameHarness();
  assert.equal(G.CITY_IDS.length, 7, 'must have exactly 7 main cities (including village)');
  assert.equal(G.LOW_WILD_IDS.length, 10, 'must have exactly 10 low-tier wild zones');
  assert.equal(G.HIGH_WILD_IDS.length, 5, 'must have exactly 5 high-tier wild zones');
  assert.ok(G.ZONES.final_boss && G.ZONES.final_boss.isFinalBoss, 'must define final_boss room');

  // Verify every city has distinct merchants in MERCHANT_CATALOGS
  assert.ok(G.MERCHANT_CATALOGS);
  for (const cid of G.CITY_IDS) {
    assert.ok(G.ZONES[cid], `city ${cid} should exist in ZONES`);
    assert.ok(Array.isArray(G.MERCHANT_CATALOGS[cid]) && G.MERCHANT_CATALOGS[cid].length >= 1, `city ${cid} should have merchant catalog`);
  }

  // Enter final boss room and confirm Final Boss spawns
  G.loadAccount('FinalChallenger');
  G.setAppMode('playing');
  G.enterZone('final_boss');
  assert.ok(G.enemies.some((e) => e.isFinalBoss), 'final_boss room should spawn the Final Boss');
  assert.doesNotThrow(() => G.draw());
});

test('v7.0: protagonist ambush event spawns allied soldiers, tracks wear (0-100), rewards victory, fails at 0 wear', () => {
  const { G } = loadGameHarness();
  G.loadAccount('AmbushHero');
  G.setAppMode('playing');
  G.enterZone('wild');

  G.triggerAmbushEvent();
  assert.ok(G.ambushEvent && G.ambushEvent.active, 'ambushEvent should be active');
  assert.equal(G.ambushEvent.wear, 100, 'wear should start at 100');
  assert.ok(G.allies.length >= 2, 'allied army soldiers should spawn to assist');
  assert.ok(G.enemies.some((e) => e.isAmbushEnemy), 'ambush enemies should spawn');

  // Victory path: clear all ambush enemies -> rewards granted
  const goldBefore = G.saveData.gold;
  for (const e of G.enemies) {
    if (e.isAmbushEnemy) e.hp = 0;
  }
  const winRes = G.checkAmbushVictory();
  assert.equal(winRes, true);
  assert.ok(G.saveData.gold > goldBefore, 'clearing ambush should award gold');

  // Failure path: wear drops to 0 -> fails and returns to village
  G.enterZone('wild');
  G.triggerAmbushEvent();
  const failRes = G.resolveAmbushWear(120);
  assert.equal(failRes, 'failed');
  assert.equal(G.currentZoneId, 'village', 'wear reaching 0 should fail ambush and return to village');
});

test('v7.0: villagers offer idle chatter, side quests can be accepted after chatting and completed for rewards', () => {
  const { G } = loadGameHarness();
  G.loadAccount('QuestSeeker');
  G.setAppMode('playing');
  G.enterZone('village');

  assert.ok(Array.isArray(G.VILLAGER_QUESTS) && G.VILLAGER_QUESTS.length >= 3, 'should define at least 3 villager side quests');

  const talkRes = G.talkToVillager(0);
  assert.ok(talkRes && talkRes.line && talkRes.quest, 'talking to quest villager should return chat line and quest');

  const acc = G.acceptVillagerQuest(talkRes.quest.id);
  assert.equal(acc.ok, true);

  const goldBefore = G.saveData.gold;
  const comp = G.completeVillagerQuest(talkRes.quest.id);
  assert.equal(comp.ok, true);
  assert.ok(G.saveData.gold > goldBefore, 'completing villager quest should reward gold');
});
