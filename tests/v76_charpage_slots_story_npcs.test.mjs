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
    value: id === 'accountInput' ? 'V76Tester' : '',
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
      get STORY_NPCS() { return typeof STORY_NPCS !== 'undefined' ? STORY_NPCS : []; },
      get saveData() { return saveData; },
      talkToStoryNpc, getStoryOutcomeNote,
      openCharPage, renderCharPage, buyRelic3Star, equipRelic, unequipRelic,
      loadAccount, enterZone, draw,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__, elements };
}

test('v7.6: character page relic tab shows 5 interactive slots and weapon tab allows direct switching', () => {
  const { G, elements } = loadGameHarness();
  G.loadAccount('PanelEquip');
  G.setAppMode('playing');
  G.enterZone('village');

  G.saveData.gold = 2000;
  G.buyRelic3Star('flag_atk_3');
  G.equipRelic('warrior', 'flag_atk_3');
  G.openCharPage('relic');
  const relicBody = elements.get('charPageRightBody');
  assert.ok(relicBody.innerHTML.includes('槽位 1') && relicBody.innerHTML.includes('槽位 5'), 'relic tab must show all 5 slots');
  assert.ok(relicBody.innerHTML.includes('赤炎戰旗'), 'relic tab should show equipped relic');

  G.saveData.ownedWeapons.push('dualblade');
  G.renderCharPage('weapon');
  const weaponBody = elements.get('charPageRightBody');
  assert.ok(weaponBody.innerHTML.includes('鐵劍') && weaponBody.innerHTML.includes('雙刃影刀'), 'weapon tab should list compatible owned weapons for direct switching');
});

test('v7.6: adds 6 story-influencing NPCs whose dialogues record storyFlags without guaranteed rewards', () => {
  const { G } = loadGameHarness();
  assert.ok(Array.isArray(G.STORY_NPCS) && G.STORY_NPCS.length >= 6, 'should define at least 6 story-influencing NPCs');

  G.loadAccount('StoryNpcTester');
  G.setAppMode('playing');
  G.enterZone('village');

  const goldBefore = G.saveData.gold;
  const r = G.talkToStoryNpc(G.STORY_NPCS[0].id);
  assert.equal(r.ok, true);
  assert.ok(G.saveData.storyFlags && G.saveData.storyFlags[G.STORY_NPCS[0].flag], 'talking to story NPC must record its storyFlag');
  assert.equal(G.saveData.gold, goldBefore, 'story NPC conversation does not guarantee immediate gold reward');

  const note = G.getStoryOutcomeNote();
  assert.ok(typeof note === 'string' && note.length > 0, 'storyFlags should influence later story outcome note');
  assert.doesNotThrow(() => G.draw());
});
