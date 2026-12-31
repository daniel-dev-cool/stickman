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
    value: id === 'accountInput' ? 'FixTesterV82' : '',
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

  const windowListeners = {};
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
    window: {
      addEventListener: (t, fn) => { (windowListeners[t] ||= []).push(fn); },
      dispatchEvent: (e) => { for (const fn of windowListeners[e.type] || []) fn(e); },
    },
    requestAnimationFrame: () => 0,
  };

  const instrumentedScript = `
    ${scriptMatch[1]}
    globalThis.__TEST__ = {
      get currentZoneId() { return currentZoneId; },
      get saveData() { return saveData; },
      get player() { return player; },
      get enemies() { return enemies; },
      get summons() { return summons; },
      get introCutscene() { return introCutscene; },
      get CHARACTERS() { return CHARACTERS; },
      getSingleSkillTrait, executeComboAttack, triggerSkill,
      performLogin, selectProtagonist, updateIntroCutscene,
      enterZone, renderHeroes, unlockCharacter, selectCharacter,
      setEnemies: (list) => { enemies = list; },
      setAppMode: (m) => { appMode = m; },
      fireKeydown: (code) => { window.dispatchEvent({ type: 'keydown', code, key: code, preventDefault: () => {} }); },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__, elements };
}

test('v8.2 fix 1: login and intro finish directly inside seamless 22000px world with monsters spawned across it', () => {
  const { G, elements } = loadGameHarness();
  elements.get('accountInput').value = 'SeamlessWorldTester';
  G.performLogin();
  const bMax = G.introCutscene.maxTimer;
  for (let i = 0; i < bMax + 2; i++) G.updateIntroCutscene();
  G.selectProtagonist('male');
  const dMax = G.introCutscene.maxTimer;
  for (let i = 0; i < dMax + 2; i++) G.updateIntroCutscene();

  assert.equal(G.currentZoneId, 'world', 'must spawn directly into seamless world after intro');
  assert.ok(G.enemies.length >= 6, 'seamless world should have wild monsters populated across regions');
});

test('v8.2 fix 2: scythe basic attack (lifesteal_scythe) deals real damage and heals the player', () => {
  const { G } = loadGameHarness();
  G.unlockCharacter('reaper_scythe');
  G.selectCharacter('reaper_scythe');
  G.saveData.ownedWeapons.push('lifesteal_scythe');
  G.saveData.selectedWeapon = 'lifesteal_scythe';
  G.saveData.charWeapons.reaper_scythe = 'lifesteal_scythe';
  G.enterZone('world');
  G.setAppMode('playing');
  G.player.x = 1000;
  G.player.z = 500;
  G.player.hp = 100;
  G.player.maxHp = 300;
  G.player.attackCooldown = 0;

  const dummy = {
    name: '木樁妖獸', x: 1120, z: 500, h: 0, vx: 0, vz: 0,
    hp: 500, maxHp: 500, dmg: 0, color: '#ef4444', scale: 1,
    cd: 999, hurtTimer: 0, slowTimer: 0, freezeTimer: 0, burnTimer: 0, burnTick: 0, shockTimer: 0, shockTick: 0, stunTimer: 0,
    walkCycle: 0, facing: -1, aggro: true
  };
  G.setEnemies([dummy]);

  G.executeComboAttack();
  assert.ok(dummy.hp < 500, 'scythe basic attack must actually hit and damage enemies');
  assert.ok(G.player.hp > 100, 'lifesteal_scythe (吸血) must heal player on hit');
});

test('v8.2 fix 3: Hero Hall refuses to unlock locked gacha characters on click', () => {
  const { G, elements } = loadGameHarness();
  G.enterZone('world');
  G.saveData.unlockedChars = ['warrior'];
  G.renderHeroes();

  const lockedCards = elements.get('heroesGrid').children.filter((c) => c.className.includes('locked'));
  assert.ok(lockedCards.length > 0, 'should render locked gacha character cards');
  lockedCards[0].onclick();
  assert.equal(G.saveData.unlockedChars.length, 1, 'clicking a locked hero in Hero Hall must NOT unlock it for free');
  assert.ok(elements.get('heroesMsg').textContent.includes('祈願') || elements.get('heroesMsg').textContent.includes('抽卡'), 'must tell player to pull via gacha');
});

test('v8.2 fix 4: every skill has strictly ONE trait and pressing Z no longer spawns summons', () => {
  const { G } = loadGameHarness();
  G.enterZone('world');
  G.setAppMode('playing');

  // Pressing Z must NOT spawn summons
  const beforeSummons = G.summons.length;
  G.fireKeydown('KeyZ');
  assert.equal(G.summons.length, beforeSummons, 'pressing Z must NOT summon off-field creatures');

  // Every character maps to EXACTLY ONE allowed trait
  const allowed = new Set(['lifesteal', 'cc', 'summon', 'def', 'berserk', 'heal']);
  for (const cid of Object.keys(G.CHARACTERS)) {
    const tr = G.getSingleSkillTrait(G.CHARACTERS[cid]);
    assert.ok(allowed.has(tr), `character ${cid} must have exactly one valid skill trait, got ${tr}`);
  }
});
