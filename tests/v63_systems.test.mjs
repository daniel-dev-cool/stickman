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
    id,
    tagName: tag.toUpperCase(),
    dataset: {},
    style: {},
    value: id === 'accountInput' ? 'V63Tester' : '',
    textContent: '',
    innerHTML: '',
    width: id === 'game' ? 1360 : 200,
    height: id === 'game' ? 680 : 200,
    clientWidth: 300,
    clientHeight: 200,
    children: [],
    className: '',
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
      get ITEM_DEFS() { return typeof ITEM_DEFS !== 'undefined' ? ITEM_DEFS : undefined; },
      get MAX_ENEMIES_WILD() { return typeof MAX_ENEMIES_WILD !== 'undefined' ? MAX_ENEMIES_WILD : undefined; },
      get player() { return player; },
      get saveData() { return saveData; },
      get enemies() { return enemies; },
      set enemies(v) { enemies = v; },
      get lootDrops() { return typeof lootDrops !== 'undefined' ? lootDrops : undefined; },
      get terrainPlatforms() { return typeof terrainPlatforms !== 'undefined' ? terrainPlatforms : undefined; },
      get traps() { return typeof traps !== 'undefined' ? traps : undefined; },
      get chests() { return typeof chests !== 'undefined' ? chests : undefined; },
      get enemyProjectiles() { return typeof enemyProjectiles !== 'undefined' ? enemyProjectiles : undefined; },
      get appMode() { return appMode; },
      set appMode(v) { appMode = v; },
      enterZone, loadAccount, unlockCharacter, selectCharacter,
      toggleSquadMember: typeof toggleSquadMember !== 'undefined' ? toggleSquadMember : undefined,
      switchSquadSlot: typeof switchSquadSlot !== 'undefined' ? switchSquadSlot : undefined,
      pickupNearbyLoot: typeof pickupNearbyLoot !== 'undefined' ? pickupNearbyLoot : undefined,
      useInventoryItem: typeof useInventoryItem !== 'undefined' ? useInventoryItem : undefined,
      sellInventoryItem: typeof sellInventoryItem !== 'undefined' ? sellInventoryItem : undefined,
      getCharProgress: typeof getCharProgress !== 'undefined' ? getCharProgress : undefined,
      addCharExp: typeof addCharExp !== 'undefined' ? addCharExp : undefined,
      breakthroughCharacter: typeof breakthroughCharacter !== 'undefined' ? breakthroughCharacter : undefined,
      triggerDash, triggerSkill, handleKill, tryInteractR,
      update, draw, renderBag: typeof renderBag !== 'undefined' ? renderBag : undefined,
      renderUpgrade: typeof renderUpgrade !== 'undefined' ? renderUpgrade : undefined,
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox);

  const canvasEl = ensureEl('game');
  const G = sandbox.__GAME__;
  G.loadAccount('V63Tester');
  G.saveData.gold = 99999;
  G.enterZone('wild');
  G.appMode = 'playing';

  const stepFrames = (n) => { for (let i = 0; i < n; i++) G.update(); };
  const holdLeftClick = (frames, x = 750, y = 490, release = true) => {
    canvasEl.dispatchEvent('mousedown', { button: 0, clientX: x, clientY: y });
    stepFrames(frames);
    if (release) sandbox.window.dispatchEvent('mouseup', { button: 0, clientX: x, clientY: y });
  };
  return { G, elements, stepFrames, holdLeftClick };
}

test('1. 體力條：衝刺與長按重擊消耗體力，體力會隨時間回復，不足時無法衝刺', () => {
  const { G, stepFrames, holdLeftClick } = loadGameHarness();
  assert.ok(G.player.maxStamina >= 100, '應具備最大體力值');
  assert.equal(G.player.stamina, G.player.maxStamina, '進場應滿體力');

  // 衝刺消耗體力
  G.triggerDash();
  const afterDash = G.player.stamina;
  assert.ok(afterDash < G.player.maxStamina, '衝刺應消耗體力');

  // 回復一段時間
  stepFrames(60);
  assert.ok(G.player.stamina > afterDash, '體力應隨時間自動回復');

  // 體力歸零時無法衝刺
  G.player.stamina = 0;
  G.player.dashCooldown = 0;
  G.triggerDash();
  assert.equal(G.player.dashTimer, 0, '體力不足時不應能衝刺');

  // 重擊消耗體力
  G.player.stamina = G.player.maxStamina;
  holdLeftClick(24, 720, 490, true);
  assert.ok(G.player.stamina < G.player.maxStamina, '長按重擊應消耗體力');
});

test('2. 野外地形、機關與寶箱：具備高低跳台、尖刺/彈跳機關與可開啟寶箱（獲得經驗與物資）', () => {
  const { G, stepFrames } = loadGameHarness();
  assert.ok(G.terrainPlatforms.length >= 2, '野外應有高低跳台地形');
  assert.ok(G.traps.length >= 2, '野外應有機關（尖刺／彈跳台）');
  assert.ok(G.chests.length >= 1, '野外應有寶箱');

  // 測試彈跳機關
  const bouncePad = G.traps.find((t) => t.kind === 'bounce');
  assert.ok(bouncePad, '應有彈跳台機關');
  G.player.x = bouncePad.x;
  G.player.z = bouncePad.z;
  G.player.h = 0;
  G.player.onGround = true;
  stepFrames(2);
  assert.ok(G.player.vh > 10 || G.player.h > 0, '踩到彈跳台應彈飛角色');

  // 測試開啟寶箱獲得角色經驗與物資
  const chest = G.chests[0];
  G.player.x = chest.x;
  G.player.z = chest.z;
  const progBefore = G.getCharProgress(G.saveData.selectedChar);
  const expBefore = progBefore.exp;
  const lvBefore = progBefore.level;
  G.tryInteractR();
  assert.equal(chest.opened, true, '按 R 後寶箱應開啟');
  const progAfter = G.getCharProgress(G.saveData.selectedChar);
  assert.ok(progAfter.exp > expBefore || progAfter.level > lvBefore, '開寶箱應增加當前角色經驗值');
});

test('3. 4 人小隊編隊與 1~4 熱切：最多編入 4 名已解鎖角色並可即時切換', () => {
  const { G } = loadGameHarness();
  assert.ok(typeof G.toggleSquadMember === 'function', '應提供 toggleSquadMember');
  G.saveData.squad = ['warrior'];
  for (const cid of ['assassin', 'thundergod', 'dragonknight', 'mage']) {
    G.unlockCharacter(cid);
    G.toggleSquadMember(cid);
  }
  assert.equal(G.saveData.squad.length, 4, '小隊人數上限應為 4 人');

  // 切換到第 2 號位隊員
  const slot2 = G.saveData.squad[1];
  G.switchSquadSlot(2);
  assert.equal(G.saveData.selectedChar, slot2, '按 2 號位應切換為小隊第 2 名角色');
});

test('4. 掉落物必須手動走過去按 R / F 拾取，且怪物上限提升至 8 隻並支援新敵人（投石／飛行）', () => {
  const { G } = loadGameHarness();
  assert.ok(G.MAX_ENEMIES_WILD >= 8, '野外同場怪物上限應至少為 8 隻');

  const goldBefore = G.saveData.gold;
  const dropCountBefore = G.lootDrops.length;
  G.handleKill({ name: '投石哥布林', x: 760, z: 535 });
  assert.ok(G.lootDrops.length > dropCountBefore, '擊殺敵人後應於地面生成掉落物，不可自動直接入帳');
  assert.equal(G.saveData.gold, goldBefore, '掉落物未手動拾取前金幣不應增加');

  // 距離過遠時按拾取失敗
  G.player.x = 200;
  G.player.z = 535;
  assert.equal(G.pickupNearbyLoot(), 0, '距離掉落物過遠時不應拾取');

  // 走到掉落物旁按 R / F 手動拾取
  const drop = G.lootDrops[0];
  G.player.x = drop.x;
  G.player.z = drop.z;
  const picked = G.pickupNearbyLoot();
  assert.ok(picked >= 1, '走到掉落物上應可成功手動拾取');
  assert.ok(G.saveData.gold > goldBefore || G.saveData.materials > 0 || Object.keys(G.saveData.inventory).length > 0, '拾取後獎勵應入帳');
});

test('5. 獨立物資背包可使用與販賣；角色獨立 100 級經驗條與每 20 級突破瓶頸', () => {
  const { G } = loadGameHarness();
  assert.ok(G.ITEM_DEFS, '應定義 ITEM_DEFS 物資表');

  // 測試使用止血草藥回血
  G.saveData.inventory.herb = 2;
  G.player.hp = 100;
  assert.equal(G.useInventoryItem('herb'), true);
  assert.ok(G.player.hp > 100, '使用止血草藥應回復生命值');
  assert.equal(G.saveData.inventory.herb, 1);

  // 測試販賣物資換金幣
  const goldBefore = G.saveData.gold;
  assert.equal(G.sellInventoryItem('herb'), true);
  assert.ok(G.saveData.gold > goldBefore, '販賣物資應獲得金幣');
  assert.equal(G.saveData.inventory.herb, 0);

  // 測試角色 20 級突破瓶頸
  const cid = G.saveData.selectedChar;
  const prog = G.getCharProgress(cid);
  prog.level = 19;
  prog.exp = 0;
  G.addCharExp(cid, 9999);
  assert.equal(prog.level, 20, '到達 20 級應卡住突破瓶頸');

  // 無突破材料時無法突破
  G.saveData.inventory.break_core = 0;
  assert.equal(G.breakthroughCharacter(cid).ok, false, '無突破材料時不可突破');

  // 取得破界突破核與戰士專屬秘境材料並升至世界等級 WL2 後成功突破，上限解除至 40 級
  G.saveData.worldLevel = 2;
  G.saveData.inventory.break_core = 2;
  G.saveData.inventory.mat_warrior = 2;
  const bt = G.breakthroughCharacter(cid);
  assert.equal(bt.ok, true, '持有突破材料與專屬秘境材料時應成功突破');
  assert.equal(prog.cap, 40, '20 級突破後等級上限應提升至 40 級');

  // 渲染檢查
  G.renderBag();
  G.renderUpgrade();
  G.draw();
});
