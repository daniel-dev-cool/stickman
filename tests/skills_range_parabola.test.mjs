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
    value: id === 'accountInput' ? 'SkillTester' : '',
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
      get CHARACTERS() { return CHARACTERS; },
      get WEAPONS() { return WEAPONS; },
      get player() { return player; },
      get saveData() { return saveData; },
      get enemies() { return enemies; },
      set enemies(v) { enemies = v; },
      get projectiles() { return projectiles; },
      set projectiles(v) { projectiles = v; },
      get slashes() { return slashes; },
      get shockwaves() { return shockwaves; },
      get aoeBursts() { return aoeBursts; },
      get skillEffects() { return typeof skillEffects !== 'undefined' ? skillEffects : undefined; },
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
      selectWeapon,
      selectCharacter,
      unlockCharacter,
      triggerSkill,
      triggerUlt,
      update,
      draw,
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox);

  const canvasEl = ensureEl('game');
  const G = sandbox.__GAME__;
  G.loadAccount('SkillTester');
  G.saveData.gold = 99999;
  G.enterZone('wild');
  G.appMode = 'playing';

  const stepFrames = (n) => {
    for (let i = 0; i < n; i++) G.update();
  };

  const tapLeftClick = (x = 750, y = 490) => {
    canvasEl.dispatchEvent('mousedown', { button: 0, clientX: x, clientY: y });
    stepFrames(2);
    sandbox.window.dispatchEvent('mouseup', { button: 0, clientX: x, clientY: y });
  };

  const holdLeftClick = (frames, x = 750, y = 490, release = true) => {
    canvasEl.dispatchEvent('mousedown', { button: 0, clientX: x, clientY: y });
    stepFrames(frames);
    if (release) {
      sandbox.window.dispatchEvent('mouseup', { button: 0, clientX: x, clientY: y });
    }
  };

  const spawnDummy = (x = 650, z = 535, hp = 10000) => {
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
      slowTimer: 0,
      freezeTimer: 0,
      burnTimer: 0,
      burnTick: 0,
      shockTimer: 0,
      shockTick: 0,
      stunTimer: 0,
      walkCycle: 0,
      facing: -1,
      aggro: false,
    };
    G.enemies.push(dummy);
    return dummy;
  };

  return { G, stepFrames, tapLeftClick, holdLeftClick, spawnDummy };
}

test('1. 全部 10 位角色天生 E 技能與 Q 大招皆具備武器聯動動畫 (skillAnim) 與專屬特效 (skillEffects)，渲染不拋錯', () => {
  const { G, stepFrames, spawnDummy } = loadGameHarness();
  assert.ok(Array.isArray(G.skillEffects), '應定義 skillEffects 技能特效陣列');

  for (const cid of Object.keys(G.CHARACTERS)) {
    G.unlockCharacter(cid);
    G.selectCharacter(cid);
    G.enterZone('wild');
    G.appMode = 'playing';
    spawnDummy(680, 535, 10000);

    // 測試天生 E 技能
    G.triggerSkill();
    assert.ok(G.player.skillAnim && G.player.skillAnim.kind === 'E' && G.player.skillAnim.timer > 0, `${cid} 施放 E 技能應觸發武器聯動動畫 skillAnim`);
    assert.ok(G.skillEffects.length > 0 || G.projectiles.length > 0 || G.slashes.length > 0, `${cid} 施放 E 技能應產生專屬特效`);
    for (let f = 0; f < 10; f++) {
      G.draw();
      G.update();
    }

    // 測試天生 Q 大招
    G.player.ult = 100;
    G.player.skCooldown = 0;
    G.triggerUlt();
    assert.ok(G.player.skillAnim && G.player.skillAnim.kind === 'Q' && G.player.skillAnim.timer > 0, `${cid} 施放 Q 大招應觸發武器聯動動畫 skillAnim`);
    assert.ok(G.skillEffects.length > 0, `${cid} 施放 Q 大招應產生專屬大型視覺特效`);
    for (let f = 0; f < 12; f++) {
      G.draw();
      G.update();
    }
    stepFrames(35);
  }
});

test('2. 法器普攻法球受最大攻擊距離 (wp.range) 限制，超過射程自動消散', () => {
  const { G, stepFrames, tapLeftClick } = loadGameHarness();
  G.unlockCharacter('mage');
  G.selectCharacter('mage');
  G.enterZone('wild');
  G.appMode = 'playing';

  const wp = G.WEAPONS[G.saveData.selectedWeapon];
  const startX = G.player.x;
  tapLeftClick(startX + 600, 490);
  assert.equal(G.projectiles.length, 1, '法器普攻應發射法球');
  const orb = G.projectiles[0];
  assert.equal(orb.maxRange, wp.range, '法球應記錄武器最大射程 maxRange');

  let maxDist = 0;
  for (let i = 0; i < 120; i++) {
    if (G.projectiles.length > 0) {
      const p = G.projectiles[0];
      maxDist = Math.max(maxDist, Math.hypot(p.x - startX, p.z - G.player.z));
    }
    stepFrames(1);
  }
  assert.equal(G.projectiles.length, 0, '法球飛出最大射程後應自動消散');
  assert.ok(maxDist <= wp.range + 20, `法球最大飛行距離(${maxDist.toFixed(1)})不應超過武器射程(${wp.range})`);
});

test('3. 法器重擊範圍轟炸準心超出射程時，自動夾在最大射程邊界處施放', () => {
  const { G, holdLeftClick, spawnDummy } = loadGameHarness();
  G.unlockCharacter('mage');
  G.selectCharacter('mage');
  G.enterZone('wild');
  G.appMode = 'playing';

  const wp = G.WEAPONS[G.saveData.selectedWeapon]; // orb: range 480
  const startX = G.player.x;
  const startZ = G.player.z;
  const farEnemy = spawnDummy(startX + wp.range + 450, startZ, 10000);
  const edgeEnemy = spawnDummy(startX + wp.range - 20, startZ, 10000);

  // 滑鼠故意點在距離玩家 950px 遠處（遠超 480px 射程）
  holdLeftClick(24, startX + 950, startZ, true);
  assert.ok(G.aoeBursts.length >= 1, '法器重擊應於邊界生成範圍轟炸');
  const burst = G.aoeBursts[0];
  const distFromPlayer = Math.hypot(burst.x - startX, burst.z - startZ);
  assert.ok(distFromPlayer <= wp.range + 2, `法器重擊落點距離(${distFromPlayer.toFixed(1)})應被限制在最大射程(${wp.range})內`);
  assert.ok(edgeEnemy.hp < 10000, '位於射程邊界的敵人應受到轟炸傷害');
  assert.equal(farEnemy.hp, 10000, '遠超射程的敵人不應被命中');
});

test('4. 弓箭普攻具有明顯拋物線軌跡（先上升後因重力下墜落地），且重擊狙擊箭為更平直更遠的低弧度貫穿', () => {
  const { G, stepFrames, tapLeftClick, holdLeftClick } = loadGameHarness();
  G.unlockCharacter('ranger');
  G.selectCharacter('ranger');
  G.enterZone('wild');
  G.appMode = 'playing';

  // 測試普攻拋物線箭矢
  tapLeftClick(G.player.x + 500, 490);
  assert.equal(G.projectiles.length, 1, '弓箭普攻應射出一支箭');
  const arrow = G.projectiles[0];
  assert.ok(arrow.gravity > 0, '弓箭普攻箭矢應具有重力加速度 gravity');
  assert.ok(arrow.vh > 0, '弓箭普攻箭矢應具有向上拋射初速 vh');

  const launchH = arrow.h;
  let maxH = launchH;
  let sawAscending = false;
  let sawDescending = false;
  let normalDist = 0;
  const startX = G.player.x;

  for (let i = 0; i < 120; i++) {
    if (G.projectiles.length === 0) break;
    const p = G.projectiles[0];
    if (p.vh > 0) sawAscending = true;
    if (p.vh < 0) sawDescending = true;
    if (p.h > maxH) maxH = p.h;
    normalDist = Math.max(normalDist, Math.abs(p.x - startX));
    stepFrames(1);
  }

  assert.equal(sawAscending, true, '弓箭普攻應先向上拋升');
  assert.equal(sawDescending, true, '弓箭普攻應受重力影響向下墜落');
  assert.ok(maxH > launchH + 15, `拋物線最高點(${maxH.toFixed(1)})應明顯高於起射高度(${launchH})`);
  assert.equal(G.projectiles.length, 0, '弓箭普攻落地或超過射程後應消散');

  // 測試長按蓄力重擊狙擊箭：重力更小（更平直）、速度更快、射程更遠
  G.enterZone('wild');
  G.appMode = 'playing';
  holdLeftClick(38, G.player.x + 700, 490, true);
  const sniper = G.projectiles.find((p) => p.shape === 'sniper_beam');
  assert.ok(sniper, '弓箭長按重擊應射出貫穿狙擊箭');
  assert.ok(sniper.gravity > 0 && sniper.gravity < arrow.gravity, '重擊狙擊箭應為更低弧度的微拋物線');
  assert.ok(sniper.maxRange > arrow.maxRange, '重擊蓄力狙擊箭的最大射程應遠於普攻箭');
});
