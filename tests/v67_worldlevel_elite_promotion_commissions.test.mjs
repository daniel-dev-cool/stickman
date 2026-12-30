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
    value: id === 'accountInput' ? 'V67Tester' : '',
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
      get saveData() { return saveData; },
      get enemies() { return enemies; },
      get player() { return player; },
      get DAILY_COMMISSIONS() { return typeof DAILY_COMMISSIONS !== 'undefined' ? DAILY_COMMISSIONS : null; },
      get PROMOTION_OPTIONS() { return typeof PROMOTION_OPTIONS !== 'undefined' ? PROMOTION_OPTIONS : null; },
      getWorldLevelCap, getWorldHpMult, getWorldDmgMult, getWorldSpdMult,
      attemptWorldLevelUp, gainCharacterExp, getCharProgress,
      spawnEliteShieldEnemy, damageEnemy,
      getPromotionOptionsForChar, promoteCharacter,
      ensureDailyCommissions, trackDailyCommission, claimDailyCommissions,
      loadAccount, enterZone, draw, createPlayer,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__, storage };
}

test('v6.7: world level 1-5 caps level at 20/40/60/80/100 and scales HP/ATK 2x per level with moderate speed scaling', () => {
  const { G } = loadGameHarness();
  G.loadAccount('WorldTester');
  G.setAppMode('playing');
  G.enterZone('village');

  assert.equal(G.saveData.worldLevel, 1);
  assert.equal(G.getWorldLevelCap(1), 20);
  assert.equal(G.getWorldLevelCap(2), 40);
  assert.equal(G.getWorldLevelCap(3), 60);
  assert.equal(G.getWorldLevelCap(4), 80);
  assert.equal(G.getWorldLevelCap(5), 100);

  // Strict doubling for HP and ATK per WL
  assert.equal(G.getWorldHpMult(1), 1);
  assert.equal(G.getWorldHpMult(2), 2);
  assert.equal(G.getWorldHpMult(3), 4);
  assert.equal(G.getWorldHpMult(4), 8);
  assert.equal(G.getWorldHpMult(5), 16);

  assert.equal(G.getWorldDmgMult(1), 1);
  assert.equal(G.getWorldDmgMult(2), 2);
  assert.equal(G.getWorldDmgMult(3), 4);
  assert.equal(G.getWorldDmgMult(4), 8);
  assert.equal(G.getWorldDmgMult(5), 16);

  // Moderate speed scaling
  assert.ok(G.getWorldSpdMult(2) > G.getWorldSpdMult(1));
  assert.ok(G.getWorldSpdMult(5) <= 2.2, 'WL5 speed multiplier should stay moderate');

  // Cannot exceed WL1 cap (20)
  G.gainCharacterExp('warrior', 5000);
  assert.equal(G.getCharProgress('warrior').level, 20);

  // World level up fails without breakthrough requirements
  G.saveData.eliteKills = 0;
  G.saveData.inventory.break_core = 0;
  const failRes = G.attemptWorldLevelUp();
  assert.equal(failRes.ok, false);

  // Meets requirements (including WL1 trial passed) -> ascends to WL2, cap becomes 40, unlocks promotion
  G.saveData.wlTrialPassedFor = 1;
  G.saveData.eliteKills = 2;
  G.saveData.inventory.break_core = 2;
  const okRes = G.attemptWorldLevelUp();
  assert.equal(okRes.ok, true);
  assert.equal(G.saveData.worldLevel, 2);
  assert.equal(G.getWorldLevelCap(), 40);
  assert.ok(G.saveData.pendingPromotions >= 1);

  // Verify arena boss HP doubled at WL2 compared to WL1
  G.enterZone('arena');
  const bossWL2 = G.enemies.find((e) => e.isBoss);
  G.saveData.worldLevel = 1;
  G.enterZone('arena');
  const bossWL1 = G.enemies.find((e) => e.isBoss);
  assert.equal(bossWL2.maxHp, bossWL1.maxHp * 2);
});

test('v6.7: elite shield monster has high HP, shield bar, mitigation, and can be shield-broken', () => {
  const { G } = loadGameHarness();
  G.loadAccount('ShieldTester');
  G.setAppMode('playing');
  G.enterZone('wild');

  const elite = G.spawnEliteShieldEnemy(900, 500);
  assert.ok(elite, 'should spawn an elite shield enemy');
  assert.equal(elite.isElite, true);
  assert.equal(elite.hasShield, true);
  assert.ok(elite.shieldHp > 0 && elite.maxShieldHp > 0);
  assert.doesNotThrow(() => G.draw());

  // Front hit deals mitigated HP damage and reduces shield
  const hpBefore = elite.hp;
  const shBefore = elite.shieldHp;
  elite.facing = -1;
  G.player.x = elite.x - 100; // in front of elite
  G.damageEnemy(elite, 100, '#fff', '斬', { isHeavy: true });
  assert.ok(elite.shieldHp < shBefore, 'shield should absorb damage');
  assert.ok(hpBefore - elite.hp < 100, 'shield should mitigate HP damage');

  // Breaking shield stuns and marks shield broken
  G.damageEnemy(elite, elite.shieldHp * 4, '#facc15', '重擊', { isHeavy: true });
  assert.equal(elite.hasShield, false);
  assert.equal(elite.shieldHp, 0);
  assert.ok(elite.stunTimer > 0, 'breaking shield should stun the elite enemy');
});

test('v6.7: class promotion offers 3 options per world level breakthrough and enforces conditions', () => {
  const { G } = loadGameHarness();
  G.loadAccount('PromoTester');
  G.setAppMode('playing');
  G.enterZone('village');

  const opts = G.getPromotionOptionsForChar('warrior');
  assert.ok(Array.isArray(opts) && opts.length >= 3 && opts.length <= 5, 'each class should have 3-5 promotion options');

  // Cannot promote at WL1 before any breakthrough
  const failBefore = G.promoteCharacter('warrior', opts[0].id);
  assert.equal(failBefore.ok, false);

  // Reach WL2 with enough resources & kills
  const basePlayer = G.createPlayer();
  G.saveData.worldLevel = 2;
  G.saveData.pendingPromotions = 1;
  G.saveData.gold = 5000;
  G.saveData.eliteKills = 5;
  G.saveData.bossKills = 3;
  G.saveData.inventory.break_core = 5;
  G.saveData.materials = 50;

  const okPromo = G.promoteCharacter('warrior', opts[0].id);
  assert.equal(okPromo.ok, true);
  assert.ok((G.saveData.charPromotions.warrior || []).includes(opts[0].id));

  const promotedPlayer = G.createPlayer();
  assert.ok(promotedPlayer.maxHp >= basePlayer.maxHp, 'promoted character should gain stat bonus');
});

test('v6.7: daily commissions provide 4 tasks and elder rewards scale by completed count (bonus at 4/4)', () => {
  const { G } = loadGameHarness();
  G.loadAccount('DailyTester');
  G.setAppMode('playing');
  G.enterZone('village');

  G.ensureDailyCommissions();
  assert.ok(Array.isArray(G.DAILY_COMMISSIONS) && G.DAILY_COMMISSIONS.length === 4, 'must have exactly 4 daily commissions');

  // Cannot claim with 0 completed
  const noneRes = G.claimDailyCommissions();
  assert.equal(noneRes.ok, false);

  // Complete 2 of 4 -> partial reward
  G.trackDailyCommission('wild_kill', 5);
  G.trackDailyCommission('elite_kill', 1);
  const goldBefore = G.saveData.gold;
  const partRes = G.claimDailyCommissions();
  assert.equal(partRes.ok, true);
  assert.equal(partRes.completedCount, 2);
  assert.ok(G.saveData.gold > goldBefore);
  assert.equal(partRes.allBonus, false);

  // Reset claimed flag to test 4/4 bonus
  G.saveData.dailyClaimed = false;
  G.trackDailyCommission('open_chest', 2);
  G.trackDailyCommission('boss_kill', 1);
  const keysBefore = G.saveData.realmKeys || 0;
  const allRes = G.claimDailyCommissions();
  assert.equal(allRes.ok, true);
  assert.equal(allRes.completedCount, 4);
  assert.equal(allRes.allBonus, true);
  assert.ok((G.saveData.realmKeys || 0) > keysBefore, '4/4 commissions should award bonus realm key');
});
