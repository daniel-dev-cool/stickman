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
    value: id === 'accountInput' ? 'V79Tester' : '',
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
      get ZONES() { return ZONES; },
      get CITY_IDS() { return CITY_IDS; },
      get LOW_WILD_IDS() { return LOW_WILD_IDS; },
      get HIGH_WILD_IDS() { return HIGH_WILD_IDS; },
      get REALM_IDS() { return REALM_IDS; },
      get PROTAGONISTS() { return PROTAGONISTS; },
      get appMode() { return appMode; },
      get introCutscene() { return introCutscene; },
      get saveData() { return saveData; },
      get currentZoneId() { return currentZoneId; },
      loadAccount, performLogin, startIntroCutscene, updateIntroCutscene,
      selectProtagonist, renderIntroCutscene, renderStory, getActiveProtagonist,
      enterZone, setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__, elements };
}

test('v7.9: maps are streamlined to only 《墨劫．千層天》 4 Grand Chapters core zones', () => {
  const { G } = loadGameHarness();

  // Only 1 main city (硯台村)
  assert.deepEqual([...G.CITY_IDS], ['village']);
  assert.ok(G.ZONES.village.name.includes('硯台村'));

  // Streamlined chapter-aligned wilds
  assert.deepEqual([...G.LOW_WILD_IDS], ['wild', 'wild_flame']);
  assert.ok(G.ZONES.wild.name.includes('青墨山脈'));
  assert.ok(G.ZONES.wild_flame.name.includes('赤炎荒原'));

  assert.deepEqual([...G.HIGH_WILD_IDS], ['wild_mid', 'wild_blank']);
  assert.ok(G.ZONES.wild_mid.name.includes('天機閣總壇'));
  assert.ok(G.ZONES.wild_blank.name.includes('白紙荒原'));

  // 5 chapter-aligned secret realms + arena + final_boss
  assert.deepEqual([...G.REALM_IDS], ['realm_magma', 'realm_frost', 'realm_thunder', 'realm_shadow', 'realm_star']);
  assert.ok(G.ZONES.realm_magma.name.includes('藏經殘閣'));
  assert.equal(G.ZONES.realm_magma.boss.name, '枯筆魔猿');
  assert.ok(G.ZONES.realm_frost.name.includes('玄冰澤'));
  assert.ok(G.ZONES.realm_thunder.name.includes('雷鳴峽谷'));
  assert.ok(G.ZONES.realm_shadow.name.includes('鏡像秘境'));
  assert.equal(G.ZONES.realm_shadow.boss.name, '墨衡');
  assert.ok(G.ZONES.realm_star.name.includes('輪迴秘境'));
  assert.ok(G.ZONES.arena.name.includes('論墨大會'));
  assert.ok(G.ZONES.final_boss.name.includes('千層天梯之巔'));

  // Unrelated legacy maps removed
  for (const oldId of ['city_iron', 'city_frost', 'city_flame', 'city_jade', 'city_thunder', 'city_star', 'wild_2', 'high_2', 'realm_gale']) {
    assert.equal(G.ZONES[oldId], undefined, `legacy zone ${oldId} should be removed`);
  }

  // Every portal points to an existing zone
  for (const [zid, zone] of Object.entries(G.ZONES)) {
    for (const p of zone.portals || []) {
      assert.ok(G.ZONES[p.target], `portal in ${zid} targets missing zone ${p.target}`);
    }
  }
});

test('v7.9: dual protagonists (墨塵 / 墨璃) share starter role with distinct styling', () => {
  const { G } = loadGameHarness();
  assert.ok(G.PROTAGONISTS.male && G.PROTAGONISTS.female, 'must define male and female protagonists');
  assert.equal(G.PROTAGONISTS.male.name, '墨塵');
  assert.equal(G.PROTAGONISTS.female.name, '墨璃');
  assert.notEqual(G.PROTAGONISTS.male.cloakColor, G.PROTAGONISTS.female.cloakColor);
  assert.notEqual(G.PROTAGONISTS.male.hairStyle, G.PROTAGONISTS.female.hairStyle);
});

test('v7.9: first login plays unskippable battle intro, prompts choice, then plays devour cutscene and echoes lost partner in story', () => {
  const { G, elements } = loadGameHarness();
  elements.get('accountInput').value = 'NewInkHero';
  G.performLogin();

  // First login triggers battle intro cutscene
  assert.equal(G.saveData.protagonistChosen, false);
  assert.equal(G.appMode, 'intro_cutscene');
  assert.ok(G.introCutscene, 'introCutscene should be active');
  assert.equal(G.introCutscene.phase, 'battle');
  assert.ok(G.introCutscene.maxTimer >= 480 && G.introCutscene.maxTimer <= 720, 'intro battle should last ~8-12s (480-720 frames)');

  // Render during battle without errors
  G.renderIntroCutscene();

  // Advance until battle finishes -> enters choose phase
  const battleMax = G.introCutscene.maxTimer;
  for (let i = 0; i < battleMax + 5; i++) G.updateIntroCutscene();
  assert.equal(G.introCutscene.phase, 'choose');
  assert.equal(elements.get('protagonistChoiceOverlay').classList.contains('hidden'), false, 'choice overlay must appear');

  // Choose female protagonist -> male (墨塵) is swallowed
  G.selectProtagonist('female');
  assert.equal(G.saveData.protagonist, 'female');
  assert.equal(G.saveData.lostPartner, '墨塵');
  assert.equal(G.introCutscene.phase, 'devour');
  assert.equal(G.getActiveProtagonist().name, '墨璃');
  G.renderIntroCutscene();

  // Advance until devour cutscene completes -> enters village and marks chosen
  const devourMax = G.introCutscene.maxTimer;
  for (let i = 0; i < devourMax + 5; i++) G.updateIntroCutscene();
  assert.equal(G.saveData.protagonistChosen, true);
  assert.equal(G.appMode, 'playing');
  assert.equal(G.currentZoneId, 'village');

  // Story overlay echoes swallowed partner
  G.renderStory();
  assert.ok(elements.get('storyStatusBar').innerHTML.includes('墨塵'), 'story status should echo swallowed partner');

  // Logging in again with the same account skips intro
  G.performLogin();
  assert.equal(G.appMode, 'playing');
  assert.equal(G.currentZoneId, 'village');
});
