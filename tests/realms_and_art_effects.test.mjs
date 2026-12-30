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
    value: id === 'accountInput' ? 'RealmTester' : '',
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
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
    dispatchEvent(type, event = {}) {
      for (const fn of listeners[type] || []) fn(event);
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 1360, height: 680 };
    },
    getContext() {
      return createMockCtx();
    },
  };
}

function createMockCtx() {
  const noop = () => {};
  const gradient = { addColorStop: noop };
  return new Proxy(
    {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      shadowColor: '',
      shadowBlur: 0,
      font: '',
      textAlign: 'left',
      createLinearGradient: () => gradient,
      createRadialGradient: () => gradient,
      measureText: (t) => ({ width: String(t).length * 8 }),
      setLineDash: noop,
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return noop;
      },
    }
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

  const documentMock = {
    getElementById: (id) => ensureEl(id),
    createElement: (tag) => createMockElement('', tag),
    querySelectorAll: () => [],
  };

  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Array,
    Object,
    String,
    Number,
    Set,
    Map,
    document: documentMock,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    window: {
      addEventListener(type, fn) {
        (windowListeners[type] ||= []).push(fn);
      },
      dispatchEvent(type, event = {}) {
        for (const fn of windowListeners[type] || []) fn(event);
      },
    },
    requestAnimationFrame: () => 0,
  };

  const instrumentedScript = `
    ${scriptMatch[1]}
    globalThis.__GAME__ = {
      get ZONES() { return ZONES; },
      get REALM_IDS() { return typeof REALM_IDS !== 'undefined' ? REALM_IDS : undefined; },
      get WEAPONS() { return WEAPONS; },
      get ART_EFFECTS() { return typeof ART_EFFECTS !== 'undefined' ? ART_EFFECTS : undefined; },
      get activeRealmPortal() { return typeof activeRealmPortal !== 'undefined' ? activeRealmPortal : undefined; },
      get currentZoneId() { return currentZoneId; },
      get saveData() { return saveData; },
      get player() { return player; },
      get enemies() { return enemies; },
      set enemies(v) { enemies = v; },
      get projectiles() { return projectiles; },
      get slashes() { return slashes; },
      get aoeBursts() { return aoeBursts; },
      get skillEffects() { return skillEffects; },
      get appMode() { return appMode; },
      set appMode(v) { appMode = v; },
      enterZone,
      loadAccount,
      unlockCharacter,
      selectCharacter,
      selectWeapon,
      tryInteractR,
      handleKill,
      pickupNearbyLoot,
      completeLearnMartialArt,
      update,
      draw,
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox);

  const canvasEl = ensureEl('game');
  const G = sandbox.__GAME__;
  G.loadAccount('RealmTester');
  G.saveData.gold = 99999;

  const stepFrames = (n) => {
    for (let i = 0; i < n; i++) G.update();
  };

  const holdLeftClick = (frames, x = 750, y = 490, release = true) => {
    canvasEl.dispatchEvent('mousedown', { button: 0, clientX: x, clientY: y });
    stepFrames(frames);
    if (release) {
      sandbox.window.dispatchEvent('mouseup', { button: 0, clientX: x, clientY: y });
    }
  };

  const spawnDummy = (x = 640, z = 535, hp = 10000) => {
    const dummy = {
      name: '測試木樁', x, z, h: 0, vx: 0, vz: 0, hp, maxHp: hp, dmg: 0, color: '#eab308', scale: 1, cd: 9999,
      hurtTimer: 0, slowTimer: 0, freezeTimer: 0, burnTimer: 0, burnTick: 0, shockTimer: 0, shockTick: 0, stunTimer: 0,
      walkCycle: 0, facing: -1, aggro: false
    };
    G.enemies.push(dummy);
    return dummy;
  };

  return { G, stepFrames, holdLeftClick, spawnDummy };
}

test('1. 定義 3 座高難度秘境（Boss 強於鬥獸場冠軍），且除主城外每個地圖隨機刷新秘境傳送門', () => {
  const { G } = loadGameHarness();
  assert.ok(Array.isArray(G.REALM_IDS) && G.REALM_IDS.length >= 5, '應定義至少 5 座對齊主線的高難度秘境');

  // 取得鬥獸場冠軍強度基準
  G.enterZone('arena');
  const champ = G.enemies.find((e) => e.name === '鬥獸場冠軍');
  assert.ok(champ, '鬥獸場應有鬥獸場冠軍');

  // 主城不應刷新秘境傳送門
  G.enterZone('village');
  assert.equal(G.activeRealmPortal, null, '主城不應刷新隨機秘境傳送門');

  // 非主城地圖皆會隨機刷新秘境傳送門
  for (const zid of ['wild', 'wild_mid', 'arena']) {
    G.enterZone(zid);
    assert.ok(G.activeRealmPortal, `${zid} 地圖應隨機刷新秘境傳送門`);
    assert.ok(G.REALM_IDS.includes(G.activeRealmPortal.target), '傳送門目標必須是 3 座秘境之一');
  }

  // 逐一進入 3 座秘境檢查 Boss 強度與必掉聖/神級覺醒石
  for (const rid of G.REALM_IDS) {
    G.enterZone(rid);
    const boss = G.enemies.find((e) => e.isRealmBoss);
    assert.ok(boss, `秘境 ${rid} 應有專屬秘境 Boss`);
    assert.ok(boss.hp > champ.hp && boss.dmg > champ.dmg, `秘境 Boss(${boss.name}) 應明顯強於鬥獸場冠軍`);

    const beforeHigh = (G.saveData.awakeningStones.saint || 0) + (G.saveData.awakeningStones.god || 0);
    G.handleKill(boss);
    G.player.x = boss.x; G.player.z = boss.z;
    G.pickupNearbyLoot();
    const afterHigh = (G.saveData.awakeningStones.saint || 0) + (G.saveData.awakeningStones.god || 0);
    assert.ok(afterHigh > beforeHigh, `擊殺秘境 Boss(${boss.name}) 應必定掉落聖級或神級覺醒石`);
  }
});

test('2. 進入秘境需要消耗 1 把秘境鑰匙，無鑰匙時無法開啟', () => {
  const { G } = loadGameHarness();
  G.enterZone('wild');
  G.appMode = 'playing';
  const portal = G.activeRealmPortal;
  assert.ok(portal, '野外應刷新隨機秘境傳送門');

  // 無鑰匙時嘗試互動進入 → 失敗
  G.saveData.realmKeys = 0;
  G.player.x = portal.x;
  G.player.z = portal.z;
  G.tryInteractR();
  assert.equal(G.currentZoneId, 'wild', '無秘境鑰匙時不應能進入秘境');

  // 獲得 1 把鑰匙後 → 成功進入並扣除鑰匙
  G.saveData.realmKeys = 1;
  G.tryInteractR();
  assert.ok(G.REALM_IDS.includes(G.currentZoneId), '有秘境鑰匙時應成功進入秘境');
  assert.equal(G.saveData.realmKeys, 0, '進入秘境應消耗 1 把秘境鑰匙');
});

test('3. 全部 11 把武器 × 5 本秘籍（共 55 個武技）皆定義獨立特色效果 (ART_EFFECTS)', () => {
  const { G } = loadGameHarness();
  assert.ok(G.ART_EFFECTS, '應定義 ART_EFFECTS 對照表');

  let totalArts = 0;
  for (const wp of Object.values(G.WEAPONS)) {
    for (const artName of wp.arts) {
      totalArts++;
      const eff = G.ART_EFFECTS[artName];
      assert.ok(eff && eff.kind && eff.desc, `武技「${artName}」必須定義獨立的 kind 與 desc 特色效果`);
    }
  }
  assert.ok(totalArts >= 55, '武技總數應至少 55 個（含新增武器武技，目前共 ' + totalArts + ' 個）');
});

test('4. 特色動作實測：迴馬槍（瞬間來回雙向突刺）與追風箭（自動追蹤鎖敵）與全 55 武技渲染無錯誤', () => {
  // 測迴馬槍：來回突刺命中前後兩側敵人，並產生雙向軌跡
  const spearGame = loadGameHarness();
  spearGame.G.unlockCharacter('dragonknight');
  spearGame.G.selectCharacter('dragonknight');
  spearGame.G.enterZone('wild');
  spearGame.G.appMode = 'playing';
  spearGame.G.completeLearnMartialArt('迴馬槍');
  const startX = spearGame.G.player.x;
  const front = spearGame.spawnDummy(startX + 120, 535, 10000);
  const back = spearGame.spawnDummy(startX - 110, 535, 10000);
  spearGame.holdLeftClick(24, startX + 220, 490, true);
  assert.ok(spearGame.G.slashes.length >= 2, '迴馬槍應產生去程與回程兩道突刺軌跡');
  spearGame.stepFrames(6);
  assert.ok(front.hp < 10000 && back.hp < 10000, '迴馬槍應瞬間來回雙向突刺，命中前後敵人');

  // 測追風箭：射出 homing 箭矢
  const bowGame = loadGameHarness();
  bowGame.G.unlockCharacter('ranger');
  bowGame.G.selectCharacter('ranger');
  bowGame.G.enterZone('wild');
  bowGame.G.appMode = 'playing';
  bowGame.G.completeLearnMartialArt('追風箭');
  bowGame.spawnDummy(760, 490, 10000);
  bowGame.holdLeftClick(26, 760, 620, true); // 故意瞄準偏下
  assert.ok(bowGame.G.projectiles.some((p) => p.homing === true), '追風箭應發射具自動追蹤能力的箭矢');

  // 逐一觸發全部 55 個武技確認皆可執行且渲染不拋錯
  const allGame = loadGameHarness();
  const catToHero = { sword: 'warrior', claymore: 'thundergod', polearm: 'dragonknight', catalyst: 'mage', bow: 'ranger' };
  for (const wp of Object.values(allGame.G.WEAPONS)) {
    const cid = catToHero[wp.category];
    allGame.G.unlockCharacter(cid);
    allGame.G.selectCharacter(cid);
    if (!allGame.G.saveData.ownedWeapons.includes(wp.id)) allGame.G.saveData.ownedWeapons.push(wp.id);
    allGame.G.selectWeapon(wp.id);

    for (const artName of wp.arts) {
      allGame.G.enterZone('wild');
      allGame.G.appMode = 'playing';
      allGame.G.completeLearnMartialArt(artName);
      allGame.spawnDummy(620, 535, 10000);
      allGame.holdLeftClick(26, 760, 510, true);
      allGame.G.draw();
      allGame.stepFrames(6);
      allGame.G.draw();
    }
  }
});
