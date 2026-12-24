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
    value: id === 'accountInput' ? 'V65Tester' : '',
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
    globalThis.__GAME__ = {
      get CHARACTERS() { return CHARACTERS; },
      get STORY_CHAPTERS() { return STORY_CHAPTERS; },
      get ULT_CUTSCENE_PROFILES() { return typeof ULT_CUTSCENE_PROFILES !== 'undefined' ? ULT_CUTSCENE_PROFILES : undefined; },
      get ultCutscene() { return ultCutscene; },
      get endingCutscene() { return typeof endingCutscene !== 'undefined' ? endingCutscene : undefined; },
      get currentZoneId() { return currentZoneId; },
      get player() { return player; },
      get saveData() { return saveData; },
      get enemies() { return enemies; },
      get chests() { return chests; },
      get appMode() { return appMode; },
      set appMode(v) { appMode = v; },
      enterZone, loadAccount, unlockCharacter, selectCharacter,
      handleKill, tryInteractR, triggerUlt,
      acceptCurrentQuest: typeof acceptCurrentQuest !== 'undefined' ? acceptCurrentQuest : undefined,
      openQuestDialogue: typeof openQuestDialogue !== 'undefined' ? openQuestDialogue : undefined,
      update, draw,
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox);

  const G = sandbox.__GAME__;
  G.loadAccount('V65Tester');
  G.saveData.gold = 99999;
  G.enterZone('village');
  G.appMode = 'playing';

  const stepFrames = (n) => { for (let i = 0; i < n; i++) G.update(); };
  return { html, G, elements, stepFrames };
}

test('1. 全部 10 位五星角色皆定義專屬大招過場動畫，且特寫角色高度至少佔全螢幕 1/2 (>=340px / 680px)', () => {
  const { G } = loadGameHarness();
  assert.ok(G.ULT_CUTSCENE_PROFILES, '應定義 ULT_CUTSCENE_PROFILES');

  const charIds = Object.keys(G.CHARACTERS).filter((id) => G.CHARACTERS[id].rarity === 5);
  assert.equal(charIds.length, 10);
  const styles = new Set();

  for (const cid of charIds) {
    const prof = G.ULT_CUTSCENE_PROFILES[cid];
    assert.ok(prof && prof.style && prof.heroScale, `角色 ${cid} 應有專屬大招動畫樣式與放大倍率`);
    assert.ok(prof.heroScale * 86 >= 340, `角色 ${cid} 大招特寫高度(${Math.round(prof.heroScale * 86)}px)應至少佔螢幕 1/2 (340px)`);
    styles.add(prof.style);

    G.unlockCharacter(cid);
    G.selectCharacter(cid);
    G.enterZone('wild');
    G.appMode = 'playing';
    G.player.ult = 100;
    G.triggerUlt();
    assert.equal(G.ultCutscene.style, prof.style, `${cid} 施放 Q 應使用自己的專屬動畫樣式`);
    G.draw();
  }
  assert.equal(styles.size, 10, '10 位角色應各自擁有不同的專屬大招動畫樣式');
});

test('2. 主線任務必須先與特定 NPC 對話並點選「接受任務」後才會開始累計並推進進度', () => {
  const { G } = loadGameHarness();
  assert.equal(G.saveData.storyChapter, 0);
  assert.equal(G.saveData.storyAccepted, false, '初始狀態尚未接受任何任務');

  // 檢查每一章皆綁定指定 NPC
  for (const ch of G.STORY_CHAPTERS) {
    assert.ok(ch.npcId && ch.npcName && ch.dialogue, `章節 ${ch.title} 必須指定任務 NPC 與對話內容`);
  }

  // 未接受第 1 章任務時，直接進行第 2 章動作不應推進
  G.enterZone('wild');
  G.handleKill({ name: '森林史萊姆', x: 600, z: 535 });
  assert.equal(G.saveData.storyChapter, 0, '未接受任務時不應跳章');

  // 與村長對話接受第 1 章 → 直接完成啟程並進入第 2 章（待接取）
  assert.equal(typeof G.acceptCurrentQuest, 'function');
  G.acceptCurrentQuest();
  assert.equal(G.saveData.storyChapter, 1, '接受第 1 章村長啟程任務後應推進至第 2 章');
  assert.equal(G.saveData.storyAccepted, false, '進入第 2 章後需再次向對應 NPC 接任務');

  // 未接受第 2 章任務前擊殺怪物與開箱 → 不計入進度
  G.saveData.storyWildKills = 0;
  G.saveData.storyChestsOpened = 0;
  G.handleKill({ name: '森林史萊姆', x: 600, z: 535 });
  G.handleKill({ name: '森林史萊姆', x: 620, z: 535 });
  const chest = G.chests[0];
  G.player.x = chest.x; G.player.z = chest.z;
  G.tryInteractR();
  assert.equal(G.saveData.storyChapter, 1, '未接受第 2 章任務前即使達成條件也不應推進');

  // 接受第 2 章任務並完成 → 順利推進至第 3 章
  G.acceptCurrentQuest();
  assert.equal(G.saveData.storyAccepted, true);
  G.handleKill({ name: '森林史萊姆', x: 600, z: 535 });
  G.handleKill({ name: '森林史萊姆', x: 620, z: 535 });
  G.chests[1].opened = false;
  G.player.x = G.chests[1].x; G.player.z = G.chests[1].z;
  G.tryInteractR();
  assert.equal(G.saveData.storyChapter, 2, '接受任務後完成目標應順利推進至第 3 章');
});

test('3. 完成主線終章後自動強制播放約 30 秒 (1800 幀) 結局過場動畫（無跳過按鈕），播畢回主城', () => {
  const { html, G, stepFrames } = loadGameHarness();
  assert.ok(!html.includes('skipEndingBtn'), '30 秒結局動畫不應提供跳過按鈕');

  // 設為終章已接受狀態（15 章終章 index = 14）
  G.saveData.storyChapter = 14;
  G.saveData.storyAccepted = true;
  G.enterZone('realm_magma');
  G.appMode = 'playing';

  const boss = G.enemies.find((e) => e.isRealmBoss);
  G.handleKill(boss);

  assert.ok(G.endingCutscene, '擊敗終章秘境 Boss 後應自動啟動 30 秒通關結局過場動畫');
  assert.equal(G.endingCutscene.maxTimer, 1800, '結局過場動畫應為 30 秒（1800 幀 @60fps）');
  assert.equal(G.endingCutscene.timer, 1800);

  // 抽樣渲染 6 個幕次確認不拋錯
  for (const frame of [1790, 1450, 1150, 850, 550, 200]) {
    G.endingCutscene.timer = frame;
    G.draw();
  }

  // 播到最後一幀結束後應自動返回主城並清空 endingCutscene
  G.endingCutscene.timer = 2;
  stepFrames(3);
  assert.equal(G.endingCutscene, null, '結局過場播畢後應結束');
  assert.equal(G.currentZoneId, 'village', '結局過場播畢後應自動回到主城');
});
