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
    value: id === 'accountInput' ? 'V84Tester' : '',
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
  let setItemCalls = 0;
  const sandbox = {
    console, Math, Date, JSON, Array, Object, String, Number, Set, Map,
    document: {
      getElementById: (id) => ensureEl(id),
      createElement: (tag) => createMockElement('', tag),
      querySelectorAll: () => [],
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { setItemCalls++; storage.set(k, String(v)); },
      removeItem: (k) => storage.delete(k),
    },
    window: { addEventListener: () => {}, dispatchEvent: () => {} },
    requestAnimationFrame: () => 0,
  };

  const instrumentedScript = `
    ${scriptMatch[1]}
    globalThis.__TEST__ = {
      get IS_PURE_2D() { return IS_PURE_2D; },
      get GROUND_Y() { return GROUND_Y; },
      get AUTO_SAVE_INTERVAL_FRAMES() { return AUTO_SAVE_INTERVAL_FRAMES; },
      get autoSaveCount() { return autoSaveCount; },
      get lastAutoSaveTime() { return lastAutoSaveTime; },
      get player() { return player; },
      get enemies() { return enemies; },
      getZScale, autoSaveNow, update,
      loadForumPosts, postForumMessage, replyForumMessage, likeForumMessage,
      enterZone, loadAccount, setAppMode: (m) => { appMode = m; },
      getSetItemCalls: () => 0,
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox, { filename: 'index.html' });
  return { G: sandbox.__TEST__, storage, getSetItemCalls: () => setItemCalls };
}

test('v8.4: auto-save runs manually and periodically every 10s (600 frames)', () => {
  const { G } = loadGameHarness();
  G.loadAccount('AutoSaveHero');
  G.setAppMode('playing');
  G.enterZone('world');

  assert.equal(G.AUTO_SAVE_INTERVAL_FRAMES, 600);
  const before = G.autoSaveCount;
  G.autoSaveNow('manual_test');
  assert.equal(G.autoSaveCount, before + 1);
  assert.ok(G.lastAutoSaveTime.length > 0, 'lastAutoSaveTime should be recorded');

  const beforeLoop = G.autoSaveCount;
  for (let i = 0; i < 605; i++) G.update();
  assert.ok(G.autoSaveCount > beforeLoop, 'update() should trigger periodic auto-save after 600 frames');
});

test('v8.4: world forum supports post/reply/like and triggers auto-save on EVERY message sent', () => {
  const { G } = loadGameHarness();
  G.loadAccount('ForumHero');
  const before = G.autoSaveCount;

  const p1 = G.postForumMessage('大家好，我剛打通藏經殘閣！');
  assert.equal(p1.ok, true);
  assert.equal(G.autoSaveCount, before + 1, 'posting a message must trigger auto-save immediately');

  const r1 = G.replyForumMessage(p1.post.id, '恭喜大佬！');
  assert.equal(r1.ok, true);
  assert.equal(G.autoSaveCount, before + 2, 'replying must trigger auto-save immediately');

  const l1 = G.likeForumMessage(p1.post.id);
  assert.equal(l1.ok, true);
  assert.equal(l1.post.likes, 1);

  const all = G.loadForumPosts();
  assert.equal(all.length, 1);
  assert.equal(all[0].replies.length, 1);
});

test('v8.4: game is pure 2D side-scroller (getZScale() === 1, flat GROUND_Y plane)', () => {
  const { G } = loadGameHarness();
  assert.equal(G.IS_PURE_2D, true);
  assert.equal(G.getZScale(400), 1);
  assert.equal(G.getZScale(530), 1);
  assert.equal(G.getZScale(650), 1);

  G.loadAccount('Hero2D');
  G.setAppMode('playing');
  G.enterZone('world');
  assert.equal(G.player.z, G.GROUND_Y, 'player should stand on the unified 2D ground plane');
  for (const en of G.enemies) {
    assert.equal(en.z, G.GROUND_Y, `enemy ${en.name} should stay on the unified 2D ground plane`);
  }
});
