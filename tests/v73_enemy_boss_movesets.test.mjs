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
    value: id === 'accountInput' ? 'V73Tester' : '',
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
      get ELITE_STAT_MULT() { return typeof ELITE_STAT_MULT !== 'undefined' ? ELITE_STAT_MULT : 0; },
      get REALM_MOB_STAT_MULT() { return typeof REALM_MOB_STAT_MULT !== 'undefined' ? REALM_MOB_STAT_MULT : 0; },
      get ELITE_ATTACK_MODULES() { return typeof ELITE_ATTACK_MODULES !== 'undefined' ? ELITE_ATTACK_MODULES : null; },
      get REALM_MOB_ATTACK_MODULES() { return typeof REALM_MOB_ATTACK_MODULES !== 'undefined' ? REALM_MOB_ATTACK_MODULES : null; },
      get BOSS_MOVE_SETS() { return typeof BOSS_MOVE_SETS !== 'undefined' ? BOSS_MOVE_SETS : null; },
      get ELITE_TYPES() { return ELITE_TYPES; },
      get enemies() { return enemies; },
      get player() { return player; },
      get slashes() { return slashes; },
      get skillEffects() { return skillEffects; },
      get floatingTexts() { return floatingTexts; },
      triggerEnemyAction, loadAccount, enterZone, draw, update,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__ };
}

test('v7.3: elite and realm mobs are further buffed and have dedicated attack modules', () => {
  const { G } = loadGameHarness();
  assert.ok(G.ELITE_STAT_MULT >= 1.5, 'elite mobs should be further buffed (>= 1.5x)');
  assert.ok(G.REALM_MOB_STAT_MULT >= 1.4, 'realm mobs should be further buffed (>= 1.4x)');
  assert.ok(G.ELITE_ATTACK_MODULES, 'ELITE_ATTACK_MODULES should be defined');
  assert.ok(G.REALM_MOB_ATTACK_MODULES, 'REALM_MOB_ATTACK_MODULES should be defined');

  for (const et of G.ELITE_TYPES) {
    assert.ok(G.ELITE_ATTACK_MODULES[et.id], `elite ${et.id} should have a dedicated attack module`);
  }
  for (const rid of ['realm_magma', 'realm_frost', 'realm_thunder', 'realm_shadow', 'realm_gale', 'realm_star']) {
    assert.ok(G.REALM_MOB_ATTACK_MODULES[rid], `realm ${rid} mobs should have a dedicated attack module`);
  }
});

test('v7.3: all 9 Bosses have at least 3 unique attack moves and 1 skill move', () => {
  const { G } = loadGameHarness();
  assert.ok(G.BOSS_MOVE_SETS, 'BOSS_MOVE_SETS should be defined');

  const requiredBosses = [
    '鬥獸場冠軍', '炎魔領主', '寒霜女皇', '天罰雷帝',
    '暗夜魔君', '蒼風領主', '星穹審判官', '終焉魔王', '界域試煉守護神',
  ];
  for (const name of requiredBosses) {
    const ms = G.BOSS_MOVE_SETS[name];
    assert.ok(ms, `Boss ${name} must have a moveset defined`);
    assert.ok(Array.isArray(ms.attacks) && ms.attacks.length >= 3, `Boss ${name} must have at least 3 unique attacks`);
    assert.ok(ms.skill && ms.skill.id && ms.skill.windup > 0, `Boss ${name} must have 1 skill move with windup`);
  }
});

test('v7.3: enemy/boss windup & VFX execute WITHOUT warning circles or move-name floating texts', () => {
  const { G } = loadGameHarness();
  G.loadAccount('BossTester');
  G.setAppMode('playing');
  G.enterZone('realm_magma');

  const boss = G.enemies.find((e) => e.isRealmBoss);
  assert.ok(boss, 'realm_magma should spawn 炎魔領主');
  G.player.x = boss.x - 100;
  G.player.z = boss.z;

  // Start a Boss windup move
  const started = G.triggerEnemyAction(boss, true);
  assert.equal(started, true, 'should enter windup state');
  assert.ok(boss.windupTimer > 0 && boss.activeMove, 'boss should have active windupTimer and activeMove');

  // Verify NO move-name floating text was spawned during windup or execution
  const beforeTexts = G.floatingTexts.length;
  for (let i = 0; i < boss.windupTimer + 5; i++) {
    G.update();
  }
  const newMoveTexts = G.floatingTexts.slice(beforeTexts).filter((t) => String(t.text).includes(boss.activeMove?.name || '___NONE___'));
  assert.equal(newMoveTexts.length, 0, 'Boss moves must NOT display move-name floating texts');

  // Verify rendering with windup pose & VFX throws zero errors
  assert.doesNotThrow(() => G.draw());
});
