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
    value: id === 'accountInput' ? 'V72Tester' : '',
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
      get WEAPONS() { return WEAPONS; },
      get MONSTER_HP_MULT() { return MONSTER_HP_MULT; },
      get SKILL_ARCHETYPES() { return typeof SKILL_ARCHETYPES !== 'undefined' ? SKILL_ARCHETYPES : null; },
      get saveData() { return saveData; },
      get enemies() { return enemies; },
      get player() { return player; },
      shouldAutoLockAttack, getAutoLockAngle,
      checkWorldTrialCleared, attemptWorldLevelUp,
      triggerSkill, loadAccount, enterZone,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__ };
}

test('v7.2: auto-locks all attacks except claymore heavy, bow heavy, and throwing heavy', () => {
  const { G } = loadGameHarness();
  assert.equal(G.shouldAutoLockAttack(G.WEAPONS.greatsword, true), false, 'claymore heavy should NOT auto-lock');
  assert.equal(G.shouldAutoLockAttack(G.WEAPONS.bow, true), false, 'bow heavy should NOT auto-lock');
  assert.equal(G.shouldAutoLockAttack(G.WEAPONS.shuriken_gale, true), false, 'throwing heavy should NOT auto-lock');

  assert.equal(G.shouldAutoLockAttack(G.WEAPONS.greatsword, false), true, 'claymore combo SHOULD auto-lock');
  assert.equal(G.shouldAutoLockAttack(G.WEAPONS.bow, false), true, 'bow combo SHOULD auto-lock');
  assert.equal(G.shouldAutoLockAttack(G.WEAPONS.sword, true), true, 'sword heavy SHOULD auto-lock');
  assert.equal(G.shouldAutoLockAttack(G.WEAPONS.scythe_reaper, true), true, 'scythe heavy SHOULD auto-lock');
  assert.equal(G.shouldAutoLockAttack(G.WEAPONS.dagger_steel, true), true, 'dagger heavy SHOULD auto-lock');
  assert.equal(G.shouldAutoLockAttack(G.WEAPONS.spear, true), true, 'polearm heavy SHOULD auto-lock');
  assert.equal(G.shouldAutoLockAttack(G.WEAPONS.orb, true), true, 'catalyst heavy SHOULD auto-lock');
});

test('v7.2: monsters are buffed and world level ascension requires clearing hard wl_trial', () => {
  const { G } = loadGameHarness();
  assert.ok(G.MONSTER_HP_MULT >= 3.5, 'monsters should be further buffed (>= 3.5x HP)');
  assert.ok(G.ZONES.wl_trial && G.ZONES.wl_trial.isTrial, 'wl_trial arena should exist');

  G.loadAccount('TrialHero');
  G.setAppMode('playing');
  G.enterZone('wl_trial');
  assert.ok(G.enemies.some((e) => e.isTrialBoss), 'wl_trial must spawn the Trial Guardian Boss');
  assert.ok(G.enemies.filter((e) => e.isElite).length >= 3, 'wl_trial must spawn at least 3 elite guards');

  // Cannot ascend WL1 -> WL2 before passing trial
  G.saveData.charProgress.warrior = { level: 20, exp: 0, cap: 20 };
  G.saveData.eliteKills = 5;
  G.saveData.inventory.break_core = 5;
  G.saveData.wlTrialPassedFor = 0;
  assert.equal(G.attemptWorldLevelUp().ok, false, 'WL ascension must require passing the hard trial');

  // Clearing trial enables ascension
  for (const e of G.enemies) e.hp = 0;
  assert.equal(G.checkWorldTrialCleared(), true);
  assert.equal(G.saveData.wlTrialPassedFor, 1);
  assert.equal(G.attemptWorldLevelUp().ok, true);
  assert.equal(G.saveData.worldLevel, 2);
});

test('v7.2: skills are diversified into cc, def, berserk, and heal archetypes', () => {
  const { G } = loadGameHarness();
  assert.ok(G.SKILL_ARCHETYPES, 'SKILL_ARCHETYPES should be defined');
  const types = new Set(Object.values(G.SKILL_ARCHETYPES));
  for (const req of ['cc', 'def', 'berserk', 'heal']) {
    assert.ok(types.has(req), `must include skill archetype: ${req}`);
  }

  G.loadAccount('SkillHero');
  G.setAppMode('playing');
  G.enterZone('wild');

  // Verify heal archetype restores HP
  G.saveData.unlockedChars.push('mage');
  G.saveData.selectedChar = 'mage';
  G.player.skCooldown = 0;
  G.player.hp = 50;
  G.triggerSkill();
  assert.ok(G.player.hp > 50 || G.player.shield > 0 || G.player.berserkTimer > 0, 'skill should trigger tangible diversified effect');
});
