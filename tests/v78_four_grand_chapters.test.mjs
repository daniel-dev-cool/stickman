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
    value: id === 'accountInput' ? 'V78Tester' : '',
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
      get STORY_CHAPTERS() { return STORY_CHAPTERS; },
      get saveData() { return saveData; },
      get endingCutscene() { return endingCutscene; },
      chooseFinalEnding, loadAccount, enterZone, renderStory,
      setAppMode: (m) => { appMode = m; },
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__, elements };
}

test('v7.8: STORY_CHAPTERS is replaced with exactly 4 Grand Chapters', () => {
  const { G, elements } = loadGameHarness();
  assert.equal(G.STORY_CHAPTERS.length, 4, 'must have exactly 4 Grand Chapters');
  assert.ok(G.STORY_CHAPTERS[0].title.includes('硯台微光'));
  assert.ok(G.STORY_CHAPTERS[1].title.includes('五行錯亂'));
  assert.ok(G.STORY_CHAPTERS[2].title.includes('破紙而出'));
  assert.ok(G.STORY_CHAPTERS[3].title.includes('千層天啟'));

  // Key lore details present
  assert.ok(G.STORY_CHAPTERS[0].climax.includes('枯筆魔猿'));
  assert.ok(G.STORY_CHAPTERS[1].twist.includes('論墨大會'));
  assert.ok(G.STORY_CHAPTERS[2].dialogue.includes('墨衡'));
  assert.ok(G.STORY_CHAPTERS[3].ending.includes('玄墨新紀'));

  for (const ch of G.STORY_CHAPTERS) {
    assert.ok((ch.wishReward || 0) <= 50, `chapter ${ch.id} wishReward must be <= 50`);
  }

  G.loadAccount('FourActs');
  G.renderStory();
  assert.equal(elements.get('storyGrid').children.length, 4, 'storyGrid should render 4 Grand Chapters');
});

test('v7.8: final chapter supports dual ending choice (rewrite vs blank) and launches 30s ending cutscene', () => {
  const { G } = loadGameHarness();
  G.loadAccount('DualEnding');
  G.setAppMode('playing');
  G.enterZone('village');

  const r1 = G.chooseFinalEnding('rewrite');
  assert.equal(r1.ok, true);
  assert.equal(G.saveData.endingChoice, 'rewrite');
  assert.ok(G.endingCutscene && G.endingCutscene.maxTimer === 1800, 'should trigger 30s ending cutscene');
  assert.ok(r1.message.includes('玄墨新紀'));

  const r2 = G.chooseFinalEnding('blank');
  assert.equal(r2.ok, true);
  assert.equal(G.saveData.endingChoice, 'blank');
  assert.ok(r2.message.includes('自由生長'));
});
