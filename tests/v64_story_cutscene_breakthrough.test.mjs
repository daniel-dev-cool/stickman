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
    value: id === 'accountInput' ? 'V64Tester' : '',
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
      get ITEM_DEFS() { return ITEM_DEFS; },
      get MONSTER_HP_MULT() { return typeof MONSTER_HP_MULT !== 'undefined' ? MONSTER_HP_MULT : undefined; },
      get CHAR_BREAKTHROUGH_MATS() { return typeof CHAR_BREAKTHROUGH_MATS !== 'undefined' ? CHAR_BREAKTHROUGH_MATS : undefined; },
      get STORY_CHAPTERS() { return typeof STORY_CHAPTERS !== 'undefined' ? STORY_CHAPTERS : undefined; },
      get ultCutscene() { return typeof ultCutscene !== 'undefined' ? ultCutscene : undefined; },
      get player() { return player; },
      get saveData() { return saveData; },
      get enemies() { return enemies; },
      get lootDrops() { return lootDrops; },
      get chests() { return chests; },
      get appMode() { return appMode; },
      set appMode(v) { appMode = v; },
      enterZone, loadAccount, unlockCharacter, selectCharacter,
      getCharProgress, breakthroughCharacter, pickupNearbyLoot,
      handleKill, tryInteractR, triggerUlt,
      getCurrentStoryChapter: typeof getCurrentStoryChapter !== 'undefined' ? getCurrentStoryChapter : undefined,
      advanceStoryTalk: typeof advanceStoryTalk !== 'undefined' ? advanceStoryTalk : undefined,
      acceptCurrentQuest: typeof acceptCurrentQuest !== 'undefined' ? acceptCurrentQuest : undefined,
      update, draw,
      renderStory: typeof renderStory !== 'undefined' ? renderStory : undefined,
      renderUpgrade,
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox);

  const G = sandbox.__GAME__;
  G.loadAccount('V64Tester');
  G.saveData.gold = 99999;
  G.enterZone('village');
  G.appMode = 'playing';

  const stepFrames = (n) => { for (let i = 0; i < n; i++) G.update(); };
  return { G, elements, stepFrames };
}

test('1. 怪物血量統一加厚 ×2.5（鬥獸場冠軍與 3 座秘境 Boss）', () => {
  const { G } = loadGameHarness();
  assert.ok(G.MONSTER_HP_MULT >= 2.5, 'MONSTER_HP_MULT 應至少為 2.5（v7.2 強化為 3.6）');

  G.enterZone('arena');
  const champ = G.enemies.find((e) => e.name === '鬥獸場冠軍');
  assert.equal(champ.hp, Math.round(900 * G.MONSTER_HP_MULT), '鬥獸場冠軍血量應正確乘上 MONSTER_HP_MULT');

  G.enterZone('realm_magma');
  const magmaBoss = G.enemies.find((e) => e.isRealmBoss);
  assert.equal(magmaBoss.hp, Math.round(2200 * G.MONSTER_HP_MULT), '炎魔領主血量應正確乘上 MONSTER_HP_MULT');
});

test('2. 10 位角色各有專屬秘境突破材料，突破須同時消耗破界突破核與專屬材料，且秘境 Boss 必掉專屬材料', () => {
  const { G } = loadGameHarness();
  assert.ok(G.CHAR_BREAKTHROUGH_MATS, '應定義 CHAR_BREAKTHROUGH_MATS');

  for (const cid of Object.keys(G.CHARACTERS)) {
    const matId = G.CHAR_BREAKTHROUGH_MATS[cid];
    assert.ok(matId && G.ITEM_DEFS[matId], `角色 ${cid} 必須對應一個有效的專屬突破材料`);
    assert.ok(G.ITEM_DEFS[matId].sourceRealm, `專屬突破材料 ${matId} 必須標示來源秘境`);
  }

  // 測試突破雙材料檢查
  const cid = 'warrior';
  const matId = G.CHAR_BREAKTHROUGH_MATS[cid];
  const prog = G.getCharProgress(cid);
  prog.level = 20;
  prog.cap = 20;

  // 只有破界核、無專屬秘境材料 → 失敗
  G.saveData.inventory.break_core = 5;
  G.saveData.inventory[matId] = 0;
  assert.equal(G.breakthroughCharacter(cid).ok, false, '缺少角色專屬秘境材料時不可突破');

  // 只有專屬秘境材料、無破界核 → 失敗
  G.saveData.inventory.break_core = 0;
  G.saveData.inventory[matId] = 5;
  assert.equal(G.breakthroughCharacter(cid).ok, false, '缺少破界突破核時不可突破');

  // 兩者皆備且達世界等級 WL2 → 成功並扣除兩者！
  G.saveData.worldLevel = 2;
  G.saveData.inventory.break_core = 2;
  G.saveData.inventory[matId] = 2;
  const okRes = G.breakthroughCharacter(cid);
  assert.equal(okRes.ok, true, '破界突破核與專屬秘境材料皆充足時應成功突破');
  assert.equal(prog.cap, 40);
  assert.equal(G.saveData.inventory.break_core, 1);
  assert.equal(G.saveData.inventory[matId], 1);

  // 測試秘境 Boss 擊殺必掉該秘境的專屬突破材料
  G.enterZone('realm_magma');
  const boss = G.enemies.find((e) => e.isRealmBoss);
  G.handleKill(boss);
  const realmDrop = G.lootDrops.find((d) => d.kind === 'item' && G.ITEM_DEFS[d.itemId]?.sourceRealm === 'realm_magma');
  assert.ok(realmDrop, '炎魔熔窟 Boss 應必掉炎魔熔窟專屬角色突破材料');
});

test('3. 5 章節主線劇情可正常推進並領取章節獎勵', () => {
  const { G } = loadGameHarness();
  assert.ok(Array.isArray(G.STORY_CHAPTERS) && G.STORY_CHAPTERS.length >= 15, '應定義 15 章節以上史詩主線劇情');
  assert.equal(G.saveData.storyChapter, 0, '新帳號應從第 1 章（index 0）開始');

  // 第 1 章：接受村長任務推進
  const goldBefore = G.saveData.gold;
  const ch1 = G.acceptCurrentQuest();
  assert.equal(ch1, true, '第 1 章應可透過接受村長任務完成並推進');
  assert.equal(G.saveData.storyChapter, 1);
  assert.ok(G.saveData.gold > goldBefore, '完成主線章節應獲得獎勵金幣');

  // 第 2 章：接受任務後於低級野外擊殺 2 隻怪 + 開啟 1 個寶箱
  G.acceptCurrentQuest();
  G.enterZone('wild');
  G.appMode = 'playing';
  G.handleKill({ name: '森林史萊姆', x: 300, z: 535 });
  G.handleKill({ name: '投石哥布林', x: 320, z: 535 });
  const chest = G.chests[0];
  G.player.x = chest.x; G.player.z = chest.z;
  G.tryInteractR();
  assert.equal(G.saveData.storyChapter, 2, '完成第 2 章野外清剿與開箱後應推進至第 3 章');

  // 渲染主線介面與升級介面無錯誤
  G.renderStory();
  G.renderUpgrade();
  G.draw();
});

test('4. 五星角色釋放大招 (Q) 觸發約 1.5 秒全螢幕大招過場演出動畫，期間無敵且渲染不拋錯', () => {
  const { G, stepFrames } = loadGameHarness();
  const fiveStarId = Object.keys(G.CHARACTERS).find((id) => G.CHARACTERS[id].rarity === 5);
  G.saveData.unlockedChars.push(fiveStarId);
  G.saveData.selectedChar = fiveStarId;
  G.enterZone('wild');
  G.appMode = 'playing';
  G.player.ult = 100;
  G.triggerUlt();

  assert.ok(G.ultCutscene && G.ultCutscene.timer >= 80, '釋放 Q 大招應觸發 ~1.5 秒（>=80 幀）全螢幕演出動畫');
  assert.ok(G.player.invincibleTimer >= G.ultCutscene.timer, '大招演出期間玩家應保持無敵');

  // 逐幀渲染完整過場動畫確認不拋錯且結束後自動歸 null
  for (let i = 0; i < 100; i++) {
    G.draw();
    G.update();
  }
  assert.equal(G.ultCutscene, null, '大招過場演出播放完畢後應自動結束');
  stepFrames(2);
});
