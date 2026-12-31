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
    value: id === 'accountInput' ? 'TestPlayer' : '',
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

  // Expose internal state helpers at the end of the script inside the same VM scope
  const instrumentedScript = `
    ${scriptMatch[1]}
    globalThis.__GAME__ = {
      get WEAPON_CATEGORIES() { return typeof WEAPON_CATEGORIES !== 'undefined' ? WEAPON_CATEGORIES : undefined; },
      get WEAPON_MODULES() { return typeof WEAPON_MODULES !== 'undefined' ? WEAPON_MODULES : undefined; },
      get WEAPONS() { return WEAPONS; },
      get ZONES() { return ZONES; },
      get player() { return player; },
      get saveData() { return saveData; },
      get enemies() { return enemies; },
      set enemies(v) { enemies = v; },
      get projectiles() { return projectiles; },
      set projectiles(v) { projectiles = v; },
      get slashes() { return slashes; },
      set slashes(v) { slashes = v; },
      get shockwaves() { return shockwaves; },
      set shockwaves(v) { shockwaves = v; },
      get floatingTexts() { return floatingTexts; },
      set floatingTexts(v) { floatingTexts = v; },
      get appMode() { return appMode; },
      set appMode(v) { appMode = v; },
      get mouseWorldX() { return mouseWorldX; },
      set mouseWorldX(v) { mouseWorldX = v; },
      get mouseWorldY() { return mouseWorldY; },
      set mouseWorldY(v) { mouseWorldY = v; },
      get hasMouseMoved() { return hasMouseMoved; },
      set hasMouseMoved(v) { hasMouseMoved = v; },
      enterZone,
      loadAccount,
      update,
      draw,
      renderCraft,
      renderProfile,
      openNpcMenu,
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox);

  const canvasEl = ensureEl('game');
  const G = sandbox.__GAME__;
  G.loadAccount('TestPlayer');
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

  const releaseLeftClick = (x = 700, y = 490) => {
    sandbox.window.dispatchEvent('mouseup', { button: 0, clientX: x, clientY: y });
  };

  const spawnDummy = (x = 610, z = 535, hp = 5000) => {
    const dummy = {
      name: '測試木樁',
      x,
      z,
      h: 0,
      vx: 0,
      vz: 0,
      hp,
      maxHp: hp,
      dmg: 0,
      color: '#eab308',
      scale: 1,
      cd: 9999,
      hurtTimer: 0,
      walkCycle: 0,
      facing: -1,
      aggro: false,
    };
    G.enemies.push(dummy);
    return dummy;
  };

  return { html, G, elements, sandbox, stepFrames, tapLeftClick, holdLeftClick, releaseLeftClick, spawnDummy };
}

test('1. 所有武器分為五大種類，每類至少 2 把，並移除槍械與子彈系統', () => {
  const { html, G } = loadGameHarness();

  assert.ok(G.WEAPON_CATEGORIES, '應定義 WEAPON_CATEGORIES');
  const expectedIds = ['sword', 'claymore', 'polearm', 'catalyst', 'bow', 'scythe', 'throwing'];
  assert.deepEqual(Object.keys(G.WEAPON_CATEGORIES).sort(), [...expectedIds].sort(), '應剛好包含七個武器種類（含獨立鐮刀與投擲物）');

  const counts = { sword: 0, claymore: 0, polearm: 0, catalyst: 0, bow: 0, scythe: 0, throwing: 0 };
  const weapons = Object.values(G.WEAPONS);
  assert.ok(weapons.length >= 11, '總武器數應至少為 11 把（含新增鐮刀／匕首／投擲物）');

  for (const wp of weapons) {
    assert.ok(expectedIds.includes(wp.category), `武器 ${wp.id} 的種類 ${wp.category} 必須屬於五大種類`);
    assert.notEqual(wp.type, 'firearm', '不應再包含槍械類型');
    assert.equal(wp.ammoCost, undefined, '武器不應再有子彈消耗欄位');
    counts[wp.category]++;
  }

  for (const cat of expectedIds) {
    assert.ok(counts[cat] >= 2, `武器種類 ${cat} 至少應有 2 把武器（實際：${counts[cat]}）`);
  }

  assert.equal(G.WEAPONS.revolver, undefined, '應移除左輪手槍');
  assert.equal(G.WEAPONS.rifle, undefined, '應移除重型步槍');
  assert.ok(!html.includes('子彈'), '介面與邏輯不應再殘留子彈系統文案');
});

test('2. 五個種類皆擁有獨立動作模組（1～4 段連擊 + 專屬重擊）', () => {
  const { G } = loadGameHarness();
  assert.ok(G.WEAPON_MODULES, '應定義 WEAPON_MODULES');

  const expectedCats = ['sword', 'claymore', 'polearm', 'catalyst', 'bow'];
  const heavyTypes = new Set();

  for (const cat of expectedCats) {
    const mod = G.WEAPON_MODULES[cat];
    assert.ok(mod, `種類 ${cat} 應有獨立動作模組`);
    assert.equal(mod.combo.length, 4, `種類 ${cat} 應定義 4 段連擊`);
    const poses = new Set(mod.combo.map((c) => c.pose));
    assert.equal(poses.size, 4, `種類 ${cat} 的第 1～4 下連擊應有各自不同的動作姿態`);
    assert.ok(mod.heavy && mod.heavy.type && mod.heavy.name, `種類 ${cat} 應定義專屬重擊`);
    heavyTypes.add(mod.heavy.type);
  }

  assert.equal(heavyTypes.size, 5, '五個武器種類的重擊類型應各自不同');
});

test('3. 輕點左鍵可連續觸發 1→2→3→4→1 段連擊，停頓逾時自動重置', () => {
  const { G, stepFrames, tapLeftClick, spawnDummy } = loadGameHarness();
  const sampleWeapons = ['sword', 'greatsword', 'spear', 'orb', 'bow'];

  for (const wid of sampleWeapons) {
    G.saveData.selectedWeapon = wid;
    G.enterZone('wild');
    G.appMode = 'playing';
    spawnDummy(600, 535);

    const seenSteps = [];
    for (let i = 0; i < 5; i++) {
      tapLeftClick(680, 490);
      seenSteps.push(G.player.lastComboStep);
      // 等待當前招式冷卻完成，但不超過連擊重置視窗
      stepFrames(Math.max(1, G.player.attackCooldown) + 1);
    }
    assert.deepEqual(seenSteps, [1, 2, 3, 4, 1], `${wid} 連點應依序觸發 1→2→3→4→1`);

    // 停頓超過 0.8 秒（60 幀）後應重置回第 1 下
    stepFrames(65);
    tapLeftClick(680, 490);
    assert.equal(G.player.lastComboStep, 1, `${wid} 停頓逾時後應重置回第 1 下`);
  }
});

test('4. 雙手劍重擊為持續轉圈旋風斬（按住持續旋轉造成多段傷害，放開收尾）', () => {
  const { G, stepFrames, holdLeftClick, releaseLeftClick, spawnDummy } = loadGameHarness();
  G.saveData.selectedWeapon = 'greatsword';
  G.enterZone('wild');
  G.appMode = 'playing';
  const dummy = spawnDummy(570, 535, 5000);

  // 長按進入轉圈狀態並持續按住 55 幀
  holdLeftClick(55, 650, 490, false);
  assert.equal(G.player.spinActive, true, '雙手劍長按應進入持續轉圈狀態');
  const hpWhileSpinning = dummy.hp;
  assert.ok(hpWhileSpinning < 5000, '雙手劍轉圈期間應對周遭敵人造成傷害');

  stepFrames(25);
  assert.ok(dummy.hp < hpWhileSpinning, '持續按住轉圈應造成多段傷害');

  // 放開左鍵結束轉圈並觸發收尾一擊
  releaseLeftClick(650, 490);
  stepFrames(2);
  assert.equal(G.player.spinActive, false, '放開左鍵後應結束持續轉圈');
  assert.ok(dummy.hp < hpWhileSpinning, '轉圈結束後敵人應承受累計重擊傷害');
});

test('5. 長槍重擊為長距離高速衝刺突刺（向前位移並穿透路徑敵人）', () => {
  const { G, stepFrames, holdLeftClick, spawnDummy } = loadGameHarness();
  G.saveData.selectedWeapon = 'spear';
  G.enterZone('wild');
  G.appMode = 'playing';
  const startX = G.player.x;
  const enemy1 = spawnDummy(startX + 90, 535, 5000);
  const enemy2 = spawnDummy(startX + 180, 535, 5000);

  holdLeftClick(24, startX + 300, 490, true);
  stepFrames(18);

  assert.ok(G.player.x > startX + 100, `長槍重擊應明顯向前衝刺突進（起點 ${startX}，終點 ${G.player.x}）`);
  assert.ok(enemy1.hp < 5000 && enemy2.hp < 5000, '長槍衝刺突刺應穿透並命中路徑上的多個敵人');
});

test('6. 單手劍重擊為二連拔刀斬＋月牙劍氣波', () => {
  const { G, holdLeftClick, spawnDummy } = loadGameHarness();
  G.saveData.selectedWeapon = 'sword';
  G.enterZone('wild');
  G.appMode = 'playing';
  const dummy = spawnDummy(600, 535, 5000);

  holdLeftClick(24, 720, 490, true);
  assert.ok(dummy.hp < 5000, '單手劍重擊應命中前方敵人');
  assert.ok(G.projectiles.some((p) => p.shape === 'crescent'), '單手劍重擊應發射月牙劍氣波');
  assert.ok(G.slashes.length >= 2, '單手劍重擊應產生二連斬擊軌跡');
});

test('7. 法器重擊為滑鼠準心位置範圍法術轟炸', () => {
  const { G, holdLeftClick, spawnDummy } = loadGameHarness();
  G.saveData.selectedWeapon = 'firestaff';
  G.enterZone('wild');
  G.appMode = 'playing';
  const targetX = 820;
  const targetZ = 520;
  const farEnemy = spawnDummy(targetX, targetZ, 5000);

  holdLeftClick(24, targetX, targetZ, true);
  assert.ok(farEnemy.hp < 5000, '法器重擊應於滑鼠準心處對遠方敵人造成範圍轟炸傷害');
  assert.ok(G.shockwaves.length >= 1, '法器重擊應產生範圍衝擊波／法陣特效');
});

test('8. 弓箭重擊為蓄力精準貫穿狙擊箭', () => {
  const { G, stepFrames, holdLeftClick, spawnDummy } = loadGameHarness();
  G.saveData.selectedWeapon = 'bow';
  G.enterZone('wild');
  G.appMode = 'playing';
  const enemy1 = spawnDummy(680, 535, 5000);
  const enemy2 = spawnDummy(780, 535, 5000);

  holdLeftClick(30, 880, 490, true);
  assert.ok(G.projectiles.some((p) => p.piercing === true), '弓箭重擊應射出可貫穿敵人的狙擊箭');

  stepFrames(35);
  assert.ok(enemy1.hp < 5000 && enemy2.hp < 5000, '弓箭重擊貫穿狙擊箭應同時穿透並傷害前後兩名敵人');
});

test('9. 五大種類全連擊與重擊渲染過程皆不拋錯，UI 正確顯示分類', () => {
  const { G, elements, stepFrames, tapLeftClick, holdLeftClick, spawnDummy } = loadGameHarness();
  const sampleWeapons = ['sword', 'greatsword', 'spear', 'orb', 'bow'];

  for (const wid of sampleWeapons) {
    G.saveData.selectedWeapon = wid;
    G.enterZone('wild');
    G.appMode = 'playing';
    spawnDummy(620, 535, 5000);

    for (let i = 0; i < 4; i++) {
      tapLeftClick(680, 490);
      G.draw();
      stepFrames(Math.max(1, G.player.attackCooldown) + 1);
    }
    holdLeftClick(30, 720, 490, true);
    G.draw();
    stepFrames(10);
    G.draw();
  }

  G.renderCraft();
  G.renderProfile();
  const craftHtml = elements.get('craftGrid').children.map((c) => c.innerHTML).join('\n');
  const profHtml = elements.get('profGrid').children.map((c) => c.innerHTML).join('\n');
  assert.ok(craftHtml.includes('單手劍') && craftHtml.includes('雙手劍') && craftHtml.includes('長槍') && craftHtml.includes('法器') && craftHtml.includes('弓箭'), '工作台應標示五大武器種類');
  assert.ok(profHtml.includes('單手劍') || profHtml.includes('法器'), '背包面板應標示武器種類');
});
