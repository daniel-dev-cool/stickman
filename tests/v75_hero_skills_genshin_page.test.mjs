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
    value: id === 'accountInput' ? 'V75Tester' : '',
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
  ensureEl('charPortraitCanvas', 'canvas');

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
      get CHARACTER_SKILL_MODES() { return typeof CHARACTER_SKILL_MODES !== 'undefined' ? CHARACTER_SKILL_MODES : null; },
      get summons() { return summons; },
      get saveData() { return saveData; },
      get player() { return player; },
      triggerSkill, triggerCharacterSkillMode, openCharPage, renderCharPage,
      loadAccount, enterZone,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { html, G: sandbox.__TEST__, elements };
}

test('v7.5: character skills include non-attack buffs (berserker flame aura boosts ATK/DEF/SPD) and off-field summons', () => {
  const { G } = loadGameHarness();
  assert.ok(G.CHARACTER_SKILL_MODES, 'CHARACTER_SKILL_MODES should be defined');
  assert.equal(G.CHARACTER_SKILL_MODES.berserker.kind, 'flame_aura_buff');

  G.loadAccount('SkillModeHero');
  G.setAppMode('playing');
  G.enterZone('wild');

  // Berserker flame aura boosts ATK, DEF, and SPD simultaneously
  G.saveData.unlockedChars.push('berserker');
  G.saveData.selectedChar = 'berserker';
  G.player.atkBuffTimer = 0;
  G.player.defBuffTimer = 0;
  G.player.hasteTimer = 0;
  G.player.skCooldown = 0;
  G.triggerSkill();
  // v8.2: every skill strictly has ONE trait (berserker boosts ATK/haste via berserk, NOT DEF)
  assert.ok(G.player.atkBuffTimer > 0 || G.player.berserkTimer > 0, 'berserker skill must boost ATK via berserk');
  assert.ok(!G.player.defBuffTimer, 'v8.2: single-trait berserk skill must not stack DEF buff');
  assert.ok(G.player.flameAuraTimer > 0, 'berserker skill must ignite visual flame aura');

  // Mage triggers infinite-HP frost totem summon directly from character skill
  G.saveData.selectedChar = 'mage';
  G.player.skCooldown = 0;
  const beforeSummons = G.summons.length;
  G.triggerSkill();
  assert.ok(G.summons.length > beforeSummons, 'mage skill should summon its off-field frost totem');
});

test('v7.5: Genshin-style 3-column Character Page renders portrait canvas and all 5 tabs', () => {
  const { html, G, elements } = loadGameHarness();
  assert.ok(html.includes('id="charPageOverlay"'), 'should have charPageOverlay');
  assert.ok(html.includes('id="charPortraitCanvas"'), 'should have center portrait canvas');
  assert.ok(html.includes('id="openCharPageBtn"'), 'should have menu entry button');

  G.loadAccount('PageHero');
  G.setAppMode('playing');
  G.enterZone('village');
  G.openCharPage('stats');

  for (const tab of ['stats', 'weapon', 'relic', 'talent', 'skill']) {
    assert.doesNotThrow(() => G.renderCharPage(tab), `tab ${tab} should render cleanly`);
    const body = elements.get('charPageRightBody');
    assert.ok(body.innerHTML.length > 0, `tab ${tab} should populate right panel content`);
  }
});
