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
    value: id === 'accountInput' ? 'V83Tester' : '',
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
  const texts = [];
  return new Proxy(
    {
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
      globalAlpha: 1, shadowColor: '', shadowBlur: 0, font: '', textAlign: 'left',
      createLinearGradient: () => gradient, createRadialGradient: () => gradient,
      fillText: (t) => texts.push(String(t)),
      measureText: (t) => ({ width: String(t).length * 8 }), setLineDash: noop,
      __texts: texts,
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
      get CITY_GATE_X() { return CITY_GATE_X; },
      get PARALYZE_CHANCE() { return PARALYZE_CHANCE; },
      get UNIQUE_CHAR_SKILLS() { return UNIQUE_CHAR_SKILLS; },
      get CHARACTERS() { return CHARACTERS; },
      get enemies() { return enemies; },
      get saveData() { return saveData; },
      get player() { return player; },
      get ctx() { return ctx; },
      isInsideSafeZone, getBasicAtkMultForWorldLevel, getSingleSkillTrait,
      drawCityGateWall, enterZone, loadAccount, triggerSkill,
      unlockCharacter, selectCharacter,
      setAppMode: (m) => { appMode = m; },
      setEnemies: (list) => { enemies = list; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__ };
}

test('v8.3: city wall & gate divide safe zone (inside) from wild (outside)', () => {
  const { G } = loadGameHarness();
  G.loadAccount('GateTester');
  G.setAppMode('playing');
  G.enterZone('world');

  assert.equal(G.CITY_GATE_X, 4800);
  assert.equal(G.isInsideSafeZone(1200), true, 'city center is inside safe zone');
  assert.equal(G.isInsideSafeZone(4800), true, 'at gate inner edge is safe');
  assert.equal(G.isInsideSafeZone(4801), false, 'outside the gate is wild');

  // All spawned enemies start strictly outside the gate
  for (const en of G.enemies) {
    assert.ok(en.x > G.CITY_GATE_X, `enemy ${en.name} must spawn outside city gate (${en.x})`);
  }

  // City gate wall renders cleanly
  G.drawCityGateWall();
  assert.ok(G.ctx.__texts.some((t) => t.includes('城門')), 'gate wall should render gate label');
});

test('v8.3: fewer but tougher wild enemies; WL1-2 stay solo-killable while WL3-5 resist plain basic attacks', () => {
  const { G } = loadGameHarness();
  G.loadAccount('BalanceTester');
  G.enterZone('world');
  const wildCount = G.enemies.filter((e) => !e.isElite).length;
  assert.ok(wildCount <= 8, `wild spawns should stay controlled (<=8 in v8.6), got ${wildCount}`);

  const wl1 = G.getBasicAtkMultForWorldLevel(1);
  const wl2 = G.getBasicAtkMultForWorldLevel(2);
  const wl3 = G.getBasicAtkMultForWorldLevel(3);
  const wl5 = G.getBasicAtkMultForWorldLevel(5);
  assert.ok(wl1 >= 0.55 && wl1 <= 0.75, `WL1 basic attack mult should feel strong yet solo-beatable (${wl1})`);
  assert.ok(wl2 >= 0.45 && wl2 <= 0.65, `WL2 basic attack mult should feel strong yet solo-beatable (${wl2})`);
  assert.ok(wl3 < 0.40 && wl5 <= 0.30, `WL3-5 plain basic attacks should barely scratch (${wl3}, ${wl5})`);
});

test('v8.3: paralyze chance is capped strictly at 10%', () => {
  const { G } = loadGameHarness();
  assert.equal(G.PARALYZE_CHANCE, 0.10, 'PARALYZE_CHANCE must be exactly 0.10');
});

test('v8.3: ONLY catalyst (mage) characters can have summon skills, and summon skills are non-offensive', () => {
  const { G } = loadGameHarness();
  G.loadAccount('MageSummonTester');
  G.setAppMode('playing');
  G.enterZone('world');

  for (const ch of Object.values(G.CHARACTERS)) {
    const tr = G.getSingleSkillTrait(ch);
    if (tr === 'summon') {
      assert.equal(ch.weaponCategory, 'catalyst', `ONLY catalyst mages may summon! Invalid: ${ch.id} (${ch.weaponCategory})`);
    }
  }

  // Casting mage summon skill deals zero direct damage to nearby enemy
  G.unlockCharacter('mage');
  G.selectCharacter('mage');
  G.player.x = 5000;
  G.player.z = 500;
  G.player.skCooldown = 0;
  const dummy = {
    name: '木樁', x: 5060, z: 500, h: 0, vx: 0, vz: 0,
    hp: 500, maxHp: 500, dmg: 0, color: '#ef4444', scale: 1,
    cd: 999, hurtTimer: 0, slowTimer: 0, freezeTimer: 0, burnTimer: 0, burnTick: 0, shockTimer: 0, shockTick: 0, stunTimer: 0,
    walkCycle: 0, facing: -1, aggro: false
  };
  G.setEnemies([dummy]);
  G.triggerSkill();
  assert.equal(dummy.hp, 500, 'mage summon skill must be non-offensive (zero direct damage)');
});

test('v8.3: ALL 52 characters have unique special skill profiles (UNIQUE_CHAR_SKILLS)', () => {
  const { G } = loadGameHarness();
  const cids = Object.keys(G.CHARACTERS);
  assert.equal(cids.length, 52);
  const seenKeys = new Set();
  for (const cid of cids) {
    const u = G.UNIQUE_CHAR_SKILLS[cid];
    assert.ok(u && u.eName && u.qName && u.style && u.fxColor, `missing unique skill for ${cid}`);
    assert.ok(!seenKeys.has(u.style), `unique skill style must not collide: ${cid} -> ${u.style}`);
    seenKeys.add(u.style);
  }
});
