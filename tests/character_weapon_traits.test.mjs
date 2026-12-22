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
    value: id === 'accountInput' ? 'TestHero' : '',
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
      get CHARACTERS() { return typeof CHARACTERS !== 'undefined' ? CHARACTERS : undefined; },
      get WEAPON_CATEGORIES() { return WEAPON_CATEGORIES; },
      get WEAPON_MODULES() { return WEAPON_MODULES; },
      get WEAPONS() { return WEAPONS; },
      get ZONES() { return ZONES; },
      get player() { return player; },
      get saveData() { return saveData; },
      get enemies() { return enemies; },
      set enemies(v) { enemies = v; },
      get hostages() { return hostages; },
      get projectiles() { return projectiles; },
      get slashes() { return slashes; },
      get appMode() { return appMode; },
      set appMode(v) { appMode = v; },
      enterZone,
      loadAccount,
      selectWeapon,
      selectCharacter: typeof selectCharacter !== 'undefined' ? selectCharacter : undefined,
      unlockCharacter: typeof unlockCharacter !== 'undefined' ? unlockCharacter : undefined,
      switchCategoryByHotkey,
      tryInteractR,
      update,
      draw,
      renderProfile,
      renderCraft,
      openNpcMenu,
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox);

  const canvasEl = ensureEl('game');
  const G = sandbox.__GAME__;
  G.loadAccount('TestHero');
  G.enterZone('wild');
  G.appMode = 'playing';

  const stepFrames = (n) => {
    for (let i = 0; i < n; i++) G.update();
  };

  const tapLeftClick = (x = 700, y = 490) => {
    canvasEl.dispatchEvent('mousedown', { button: 0, clientX: x, clientY: y });
    stepFrames(2);
    sandbox.window.dispatchEvent('mouseup', { button: 0, clientX: x, clientY: y });
  };

  const holdLeftClick = (frames, x = 700, y = 490, release = true) => {
    canvasEl.dispatchEvent('mousedown', { button: 0, clientX: x, clientY: y });
    stepFrames(frames);
    if (release) {
      sandbox.window.dispatchEvent('mouseup', { button: 0, clientX: x, clientY: y });
    }
  };

  const spawnDummy = (x = 600, z = 535, hp = 5000, dmg = 10) => {
    const dummy = {
      name: '測試木樁',
      x,
      z,
      h: 0,
      vx: 0,
      vz: 0,
      hp,
      maxHp: hp,
      dmg,
      color: '#eab308',
      scale: 1,
      cd: 10,
      hurtTimer: 0,
      slowTimer: 0,
      freezeTimer: 0,
      burnTimer: 0,
      burnTick: 0,
      shockTimer: 0,
      shockTick: 0,
      walkCycle: 0,
      facing: -1,
      aggro: true,
    };
    G.enemies.push(dummy);
    return dummy;
  };

  return { G, elements, sandbox, stepFrames, tapLeftClick, holdLeftClick, spawnDummy };
}

test('1. 定義 10 位專精角色，五大武器種類各 2 位，含戰士與雷神格鬥師', () => {
  const { G } = loadGameHarness();
  assert.ok(G.CHARACTERS, '應定義 CHARACTERS 角色表');

  const chars = Object.values(G.CHARACTERS);
  assert.equal(chars.length, 10, '應剛好有 10 位角色');

  const counts = { sword: 0, claymore: 0, polearm: 0, catalyst: 0, bow: 0 };
  for (const ch of chars) {
    assert.ok(ch.weaponCategory in counts, `角色 ${ch.id} 的適應武器類別必須為五大種類之一`);
    assert.ok(ch.name && ch.skillName && ch.ultName, `角色 ${ch.id} 應有名稱與專屬 E/Q 技能`);
    counts[ch.weaponCategory]++;
  }
  for (const [cat, cnt] of Object.entries(counts)) {
    assert.equal(cnt, 2, `武器種類 ${cat} 應對應剛好 2 位角色`);
  }

  assert.equal(G.CHARACTERS.warrior.weaponCategory, 'sword', '戰士應適應單手劍');
  assert.equal(G.CHARACTERS.thundergod.weaponCategory, 'claymore', '雷神格鬥師應適應雙手劍');
});

test('2. 初始僅解鎖戰士，可透過野外解救人質或商店解鎖其餘角色並用 1~5 熱切', () => {
  const { G } = loadGameHarness();
  assert.deepEqual([...G.saveData.unlockedChars], ['warrior'], '新帳號初始應僅解鎖戰士');
  assert.equal(G.saveData.selectedChar, 'warrior', '初始選中角色應為戰士');

  // 尚未解鎖雙手劍角色時，按 2 切雙手劍類別不會切換過去
  G.switchCategoryByHotkey('claymore');
  assert.equal(G.saveData.selectedChar, 'warrior', '未解鎖雙手劍角色時不應切換');

  // 模擬解救低級野外人質（元素法師）
  const mageHostage = G.hostages.find((h) => h.id === 'mage');
  assert.ok(mageHostage, '低級野外應有被困的元素法師人質');
  G.player.x = mageHostage.x;
  G.player.z = mageHostage.z;
  G.tryInteractR();
  assert.ok(G.saveData.unlockedChars.includes('mage'), '解救人質後應免費解鎖元素法師');

  // 透過金幣解鎖雷神格鬥師
  assert.ok(typeof G.unlockCharacter === 'function', '應提供 unlockCharacter 解鎖函式');
  const unlocked = G.unlockCharacter('thundergod');
  assert.equal(unlocked, true, '足夠金幣時應成功解鎖雷神格鬥師');
  assert.ok(G.saveData.unlockedChars.includes('thundergod'), '已解鎖列表應包含雷神格鬥師');

  // 按 2 切換至雙手劍角色（雷神格鬥師），並自動帶出雙手劍類武器
  G.switchCategoryByHotkey('claymore');
  assert.equal(G.saveData.selectedChar, 'thundergod', '按 2 應切換為雷神格鬥師');
  assert.equal(G.WEAPONS[G.saveData.selectedWeapon].category, 'claymore', '切換角色後應自動裝備其適應類別武器');
});

test('3. 每位角色嚴格只能裝備自身適應類別的武器，拒絕裝備異類武器', () => {
  const { G } = loadGameHarness();
  // 戰士（單手劍）嘗試裝備雙手劍與長槍應被拒絕
  G.saveData.ownedWeapons.push('greatsword', 'spear', 'dualblade', 'hammer');
  assert.equal(G.saveData.selectedChar, 'warrior');

  const resBad1 = G.selectWeapon('greatsword');
  assert.equal(resBad1, false, '戰士不應能裝備巨型大劍（雙手劍）');
  assert.equal(G.WEAPONS[G.saveData.selectedWeapon].category, 'sword', '戰士裝備失敗後仍維持單手劍');

  const resBad2 = G.selectWeapon('spear');
  assert.equal(resBad2, false, '戰士不應能裝備亮銀長槍（長槍）');

  const resGood = G.selectWeapon('dualblade');
  assert.equal(resGood, true, '戰士應能裝備雙刃影刀（同屬單手劍）');
  assert.equal(G.saveData.selectedWeapon, 'dualblade');

  // 解鎖並切換雷神格鬥師（雙手劍）
  G.unlockCharacter('thundergod');
  G.selectCharacter('thundergod');
  assert.equal(G.selectWeapon('hammer'), true, '雷神格鬥師應能裝備雷霆戰鎚（雙手劍）');
  assert.equal(G.selectWeapon('sword'), false, '雷神格鬥師不應能裝備鐵劍（單手劍）');
});

test('4. 武器特性：寒冰法杖冰封凍結敵人（無法移動與攻擊）', () => {
  const { G, stepFrames, tapLeftClick, spawnDummy } = loadGameHarness();
  G.unlockCharacter('mage');
  G.selectCharacter('mage');
  G.saveData.ownedWeapons.push('froststaff');
  assert.equal(G.selectWeapon('froststaff'), true);

  const enemy = spawnDummy(630, 535, 5000, 20);
  tapLeftClick(630, 490);
  stepFrames(15);

  assert.ok(enemy.freezeTimer > 0, '寒冰法杖命中應對怪物施加冰封凍結狀態');
  const frozenX = enemy.x;
  const frozenZ = enemy.z;
  const hpBefore = G.player.hp;
  stepFrames(25);
  assert.equal(enemy.x, frozenX, '怪物在冰封期間不可移動（X 不變）');
  assert.equal(enemy.z, frozenZ, '怪物在冰封期間不可移動（Z 不變）');
  assert.equal(G.player.hp, hpBefore, '怪物在冰封期間不可攻擊玩家');
});

test('5. 武器特性：火焰法杖與赤炎龍槍對敵人附加燃燒持續扣血（DOT）', () => {
  const { G, stepFrames, tapLeftClick, spawnDummy } = loadGameHarness();
  // 測試赤炎龍槍燃燒
  G.unlockCharacter('dragonknight');
  G.selectCharacter('dragonknight');
  G.saveData.ownedWeapons.push('dragonlance');
  assert.equal(G.selectWeapon('dragonlance'), true);

  const enemy = spawnDummy(600, 535, 5000, 0);
  tapLeftClick(650, 490);
  assert.ok(enemy.burnTimer > 0, '赤炎龍槍命中應施加燃燒狀態');
  const hpAfterHit = enemy.hp;
  stepFrames(50);
  assert.ok(enemy.hp < hpAfterHit, '燃燒狀態應在後續幀數持續扣除敵人血量');

  // 測試火焰法杖燃燒
  G.enemies = [];
  G.unlockCharacter('pyromancer');
  G.selectCharacter('pyromancer');
  G.saveData.ownedWeapons.push('firestaff');
  assert.equal(G.selectWeapon('firestaff'), true);
  const enemy2 = spawnDummy(640, 535, 5000, 0);
  tapLeftClick(640, 490);
  stepFrames(15);
  assert.ok(enemy2.burnTimer > 0, '火焰法杖命中應施加燃燒狀態');
});

test('6. 武器特性：雷霆戰鎚對敵人附加感電麻痺與額外雷擊傷害', () => {
  const { G, stepFrames, tapLeftClick, spawnDummy } = loadGameHarness();
  G.unlockCharacter('thundergod');
  G.selectCharacter('thundergod');
  G.saveData.ownedWeapons.push('hammer');
  assert.equal(G.selectWeapon('hammer'), true);

  const enemy = spawnDummy(595, 535, 5000, 0);
  tapLeftClick(640, 490);
  assert.ok(enemy.shockTimer > 0, '雷霆戰鎚命中應施加感電狀態');
  const hpAfterHit = enemy.hp;
  stepFrames(45);
  assert.ok(enemy.hp < hpAfterHit, '感電狀態應觸發後續雷擊傷害');
});

test('7. 長槍類全新雙手舞槍花＋躍起跳刺動作模組與全角色渲染無錯誤', () => {
  const { G, stepFrames, tapLeftClick, holdLeftClick, spawnDummy } = loadGameHarness();
  const poleCombo = G.WEAPON_MODULES.polearm.combo;
  assert.equal(poleCombo[1].pose, 'polearm_flourish', '長槍第 2 下應為雙手舞槍花旋轉');
  assert.equal(poleCombo[2].pose, 'polearm_leap_thrust', '長槍第 3 下應為躍起俯衝跳刺');

  G.unlockCharacter('dragonknight');
  G.selectCharacter('dragonknight');
  G.saveData.ownedWeapons.push('spear');
  assert.equal(G.selectWeapon('spear'), true);
  spawnDummy(610, 535, 5000, 0);

  // 第 1 下：雙手直刺
  tapLeftClick(680, 490);
  assert.equal(G.player.currentPose, 'polearm_thrust_1');
  G.draw();
  stepFrames(G.player.attackCooldown + 1);

  // 第 2 下：雙手舞槍花
  tapLeftClick(680, 490);
  assert.equal(G.player.currentPose, 'polearm_flourish');
  G.draw();
  stepFrames(G.player.attackCooldown + 1);

  // 第 3 下：躍起跳刺（角色離地跳起）
  tapLeftClick(680, 490);
  assert.equal(G.player.currentPose, 'polearm_leap_thrust');
  assert.ok(G.player.vh > 0 || G.player.h > 0, '長槍第 3 下躍起跳刺應讓角色騰空');
  G.draw();
  stepFrames(G.player.attackCooldown + 1);

  // 第 4 下 + 重擊
  tapLeftClick(680, 490);
  G.draw();
  stepFrames(G.player.attackCooldown + 1);
  holdLeftClick(24, 780, 490, true);
  G.draw();

  // 逐一測試全部 10 位角色渲染不拋錯
  for (const cid of Object.keys(G.CHARACTERS)) {
    G.saveData.gold = 9999;
    if (!G.saveData.unlockedChars.includes(cid)) G.unlockCharacter(cid);
    G.selectCharacter(cid);
    G.draw();
  }
});
