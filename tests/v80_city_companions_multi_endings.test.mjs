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
    value: id === 'accountInput' ? 'V80Tester' : '',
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
      get CITY_COMPANIONS() { return CITY_COMPANIONS; },
      get STORY_NPCS() { return STORY_NPCS; },
      get ENDINGS() { return ENDINGS; },
      get saveData() { return saveData; },
      get introCutscene() { return introCutscene; },
      get endingCutscene() { return endingCutscene; },
      get currentZoneId() { return currentZoneId; },
      get player() { return player; },
      performLogin, selectProtagonist, updateIntroCutscene,
      recruitCityCompanion, getCurrentCharacter, getActiveProtagonist,
      recordStoryChoice, getAvailableHiddenEndings, chooseFinalEnding,
      renderStory, renderEndingPanel, talkToStoryNpc,
      enterZone, setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__, elements };
}

test('v8.0: after intro, player switches to chosen protagonist (name/style) and enters 硯台村 solo to meet remaining companions', () => {
  const { G, elements } = loadGameHarness();
  elements.get('accountInput').value = 'SoloHeroV80';
  G.performLogin();

  const bMax = G.introCutscene.maxTimer;
  for (let i = 0; i < bMax + 2; i++) G.updateIntroCutscene();
  G.selectProtagonist('female');
  const dMax = G.introCutscene.maxTimer;
  for (let i = 0; i < dMax + 2; i++) G.updateIntroCutscene();

  assert.equal(G.saveData.protagonist, 'female');
  assert.equal(G.getActiveProtagonist().name, '墨璃');
  assert.equal(G.getCurrentCharacter().id, 'warrior');
  assert.equal(G.getCurrentCharacter().name, '墨璃', 'active character display name must switch to chosen protagonist 墨璃');
  assert.equal(G.saveData.squad.length, 1, 'squad starts with only the chosen protagonist until meeting companions');
  assert.equal(G.currentZoneId, 'village');

  // Remaining 4 starter companions stand in 硯台村 and can be recruited for free
  assert.equal(G.CITY_COMPANIONS.length, 4);
  const compIds = G.CITY_COMPANIONS.map((c) => c.charId);
  for (const cid of ['thundergod', 'dragonknight', 'mage', 'ranger']) {
    assert.ok(compIds.includes(cid), `city companion ${cid} should be present in 硯台村`);
  }

  const r1 = G.recruitCityCompanion('thundergod');
  assert.equal(r1.ok, true);
  assert.ok(G.saveData.unlockedChars.includes('thundergod'));
  assert.ok(G.saveData.squad.includes('thundergod'));
  assert.equal(G.saveData.squad.length, 2);

  // Recruiting again returns already recruited
  const r2 = G.recruitCityCompanion('thundergod');
  assert.equal(r2.ok, false);
});

test('v8.0: defines 5 normal endings and 2 hidden endings (all 6 STORY_NPCS & early slayer boss/elite kills)', () => {
  const { G, elements } = loadGameHarness();
  elements.get('accountInput').value = 'EndingHunter';
  G.performLogin();
  const bMax = G.introCutscene.maxTimer;
  for (let i = 0; i < bMax + 2; i++) G.updateIntroCutscene();
  G.selectProtagonist('male');
  const dMax = G.introCutscene.maxTimer;
  for (let i = 0; i < dMax + 2; i++) G.updateIntroCutscene();

  const keys = Object.keys(G.ENDINGS);
  const normalKeys = keys.filter((k) => !G.ENDINGS[k].hidden);
  const hiddenKeys = keys.filter((k) => G.ENDINGS[k].hidden);
  assert.equal(normalKeys.length, 5, 'must have 5 normal endings');
  assert.equal(hiddenKeys.length, 2, 'must have 2 hidden endings');

  // Story choices can trigger each normal ending
  G.recordStoryChoice(1, 'mercy');
  assert.equal(G.saveData.storyChoices['1'], 'mercy');
  for (const nk of normalKeys) {
    const res = G.chooseFinalEnding(nk);
    assert.equal(res.ok, true, `normal ending ${nk} should be selectable`);
    assert.equal(G.saveData.endingChoice, nk);
    assert.ok(G.saveData.unlockedEndings.includes(nk));
    assert.equal(G.endingCutscene.endingId, nk);
  }

  // Hidden endings locked initially
  assert.equal(G.getAvailableHiddenEndings().length, 0);
  assert.equal(G.chooseFinalEnding('true_author').ok, false);
  assert.equal(G.chooseFinalEnding('early_slayer').ok, false);

  // Unlock hidden ending 1: talk to ALL 6 STORY_NPCS
  for (const npc of G.STORY_NPCS) G.talkToStoryNpc(npc.id);
  assert.ok(G.getAvailableHiddenEndings().includes('true_author'));
  const h1 = G.chooseFinalEnding('true_author');
  assert.equal(h1.ok, true);
  assert.ok(G.saveData.unlockedEndings.includes('true_author'));

  // Unlock hidden ending 2: defeat enough elites/bosses early
  G.saveData.eliteKills = 5;
  G.saveData.bossKills = 2;
  assert.ok(G.getAvailableHiddenEndings().includes('early_slayer'));
  const h2 = G.chooseFinalEnding('early_slayer');
  assert.equal(h2.ok, true);
  assert.ok(G.saveData.unlockedEndings.includes('early_slayer'));

  // Story overlay renders all endings summary cleanly
  G.renderStory();
  assert.ok(elements.get('storyStatusBar').innerHTML.includes('7 / 7') || elements.get('storyStatusBar').innerHTML.includes('結局'), 'story status bar should show endings progress');
});
