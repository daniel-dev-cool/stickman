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
    value: id === 'accountInput' ? 'ArtTester' : '',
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
      get CHARACTERS() { return CHARACTERS; },
      get WEAPON_CATEGORIES() { return WEAPON_CATEGORIES; },
      get WEAPON_MODULES() { return WEAPON_MODULES; },
      get WEAPONS() { return WEAPONS; },
      get player() { return player; },
      get saveData() { return saveData; },
      get enemies() { return enemies; },
      set enemies(v) { enemies = v; },
      get projectiles() { return projectiles; },
      set projectiles(v) { projectiles = v; },
      get slashes() { return slashes; },
      get aoeBursts() { return aoeBursts; },
      get appMode() { return appMode; },
      set appMode(v) { appMode = v; },
      get learnTimer() { return learnTimer; },
      set learnTimer(v) { learnTimer = v; },
      get learnArtName() { return learnArtName; },
      set learnArtName(v) { learnArtName = v; },
      getActiveMartialArt: typeof getActiveMartialArt !== 'undefined' ? getActiveMartialArt : undefined,
      startLearnMartialArt: typeof startLearnMartialArt !== 'undefined' ? startLearnMartialArt : undefined,
      completeLearnMartialArt: typeof completeLearnMartialArt !== 'undefined' ? completeLearnMartialArt : undefined,
      forgetMartialArt: typeof forgetMartialArt !== 'undefined' ? forgetMartialArt : undefined,
      getLearnedArtForCategory: typeof getLearnedArtForCategory !== 'undefined' ? getLearnedArtForCategory : undefined,
      enterZone,
      loadAccount,
      selectWeapon,
      selectCharacter,
      unlockCharacter,
      update,
      draw,
      renderProfile,
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox);

  const canvasEl = ensureEl('game');
  const G = sandbox.__GAME__;
  G.loadAccount('ArtTester');
  G.saveData.gold = 9999;
  G.enterZone('wild');
  G.appMode = 'playing';

  const stepFrames = (n) => {
    for (let i = 0; i < n; i++) G.update();
  };

  const holdLeftClick = (frames, x = 700, y = 490, release = true) => {
    canvasEl.dispatchEvent('mousedown', { button: 0, clientX: x, clientY: y });
    stepFrames(frames);
    if (release) {
      sandbox.window.dispatchEvent('mouseup', { button: 0, clientX: x, clientY: y });
    }
  };

  const spawnDummy = (x = 600, z = 535, hp = 10000) => {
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

  return { G, elements, sandbox, stepFrames, holdLeftClick, spawnDummy };
}

test('1. getActiveMartialArt 正確解析已學武技的武器種類、階級與倍率，並限制同類武器才生效', () => {
  const { G } = loadGameHarness();
  assert.equal(typeof G.getActiveMartialArt, 'function', '應定義 getActiveMartialArt 查詢函式');
  assert.equal(G.getActiveMartialArt(), null, '未學習武技時應回傳 null');

  // 學習鐵劍第 5 階武技「劍氣縱橫」（單手劍類）
  G.saveData.learnedArt = '劍氣縱橫';
  const activeSword = G.getActiveMartialArt();
  assert.ok(activeSword, '裝備單手劍時應啟用單手劍武技');
  assert.equal(activeSword.name, '劍氣縱橫');
  assert.equal(activeSword.tier, 5, '第 5 個武技應為第 5 階');
  assert.equal(activeSword.category, 'sword');
  assert.ok(activeSword.dmgMult > 1.5, '第 5 階武技應具備顯著傷害倍率加成');

  // 切換至同類另一把武器（雙刃影刀，同屬單手劍）仍可生效
  G.saveData.ownedWeapons.push('dualblade');
  G.selectWeapon('dualblade');
  assert.ok(G.getActiveMartialArt(), '同武器種類（單手劍）應可套用該武技');

  // 切換至不同武器種類角色（龍槍武者：長槍），不應套用單手劍武技
  G.unlockCharacter('dragonknight');
  G.selectCharacter('dragonknight');
  assert.equal(G.getActiveMartialArt(), null, '切換至長槍角色時不應套用單手劍武技');
});

test('2. 學習武技後，五大武器種類長按重擊皆替換為武技名稱並大幅提升傷害與特效規模', () => {
  const setups = [
    { cid: 'warrior',      wid: 'sword',      art: '劍氣縱橫', targetX: 600, targetY: 490, hold: 24, extraSteps: 5,  checkFx: (G) => G.projectiles.filter((p) => p.shape === 'crescent').length >= 3 },
    { cid: 'thundergod',   wid: 'greatsword', art: '天崩地裂', targetX: 575, targetY: 490, hold: 40, extraSteps: 4,  checkFx: (G) => G.slashes.some((s) => s.style === 'spin_ring' && s.radius > G.WEAPONS.greatsword.range + 60) },
    { cid: 'dragonknight', wid: 'spear',      art: '穿雲槍法', targetX: 760, targetY: 490, hold: 24, extraSteps: 18, checkFx: (G) => G.player.x > 660 },
    { cid: 'mage',         wid: 'orb',        art: '奧術洪流', targetX: 780, targetY: 520, hold: 24, extraSteps: 2,  checkFx: (G) => G.aoeBursts.some((b) => b.radius > 160) },
    { cid: 'ranger',       wid: 'bow',        art: '萬箭齊發', targetX: 760, targetY: 490, hold: 30, extraSteps: 30, checkFx: (G) => G.projectiles.length >= 3 },
  ];

  for (const s of setups) {
    // 基準：未學武技的重擊傷害
    const base = loadGameHarness();
    if (!base.G.saveData.unlockedChars.includes(s.cid)) base.G.unlockCharacter(s.cid);
    base.G.selectCharacter(s.cid);
    base.G.enterZone('wild');
    base.G.appMode = 'playing';
    const baseDummy = base.spawnDummy(s.cid === 'mage' ? s.targetX : 600, s.cid === 'mage' ? s.targetY : 535, 10000);
    base.holdLeftClick(s.hold, s.targetX, s.targetY, true);
    base.stepFrames(s.extraSteps);
    const baseDmg = 10000 - baseDummy.hp;
    assert.ok(baseDmg > 0, `${s.wid} 基準重擊應造成傷害`);

    // 學會第 5 階武技後的重擊
    const upgraded = loadGameHarness();
    if (!upgraded.G.saveData.unlockedChars.includes(s.cid)) upgraded.G.unlockCharacter(s.cid);
    upgraded.G.selectCharacter(s.cid);
    upgraded.G.saveData.learnedArt = s.art;
    upgraded.G.enterZone('wild');
    upgraded.G.appMode = 'playing';
    const upDummy = upgraded.spawnDummy(s.cid === 'mage' ? s.targetX : 600, s.cid === 'mage' ? s.targetY : 535, 10000);
    upgraded.holdLeftClick(s.hold, s.targetX, s.targetY, true);
    assert.ok(upgraded.G.player.lastActionLabel.includes(s.art), `${s.wid} 學會「${s.art}」後重擊動作名稱應替換為武技名稱（實際：${upgraded.G.player.lastActionLabel}）`);
    assert.ok(s.checkFx(upgraded.G), `${s.wid} 高階武技「${s.art}」應具備強化特效規模`);
    upgraded.stepFrames(s.extraSteps);
    const upDmg = 10000 - upDummy.hp;
    assert.ok(upDmg > baseDmg, `${s.wid} 武技「${s.art}」重擊傷害(${upDmg})應高於預設重擊(${baseDmg})`);
  }
});

test('3. 高階武技傷害高於低階武技，且遺忘武技後恢復預設重擊', () => {
  // 第 1 階武技：基礎劍法
  const t1 = loadGameHarness();
  t1.G.saveData.learnedArt = '基礎劍法';
  const d1 = t1.spawnDummy(600, 535, 10000);
  t1.holdLeftClick(24, 720, 490, true);
  t1.stepFrames(4);
  const dmgTier1 = 10000 - d1.hp;

  // 第 5 階武技：劍氣縱橫
  const t5 = loadGameHarness();
  t5.G.saveData.learnedArt = '劍氣縱橫';
  const d5 = t5.spawnDummy(600, 535, 10000);
  t5.holdLeftClick(24, 720, 490, true);
  t5.stepFrames(4);
  const dmgTier5 = 10000 - d5.hp;

  assert.ok(dmgTier5 > dmgTier1, `第 5 階武技傷害(${dmgTier5})應高於第 1 階(${dmgTier1})`);

  // 遺忘武技後恢復原本重擊
  t5.G.saveData.learnedArt = null;
  t5.G.enterZone('wild');
  t5.G.appMode = 'playing';
  t5.spawnDummy(600, 535, 10000);
  t5.holdLeftClick(24, 720, 490, true);
  assert.equal(t5.G.player.lastActionLabel, '重擊·二連拔刀月牙斬', '遺忘武技後長按重擊應恢復原本的預設重擊');
});

test('4. 完成 3 秒研習流程後自動以武技替換重擊，且切換至不相符類武器維持原重擊', () => {
  const { G, stepFrames, holdLeftClick, spawnDummy } = loadGameHarness();
  G.learnTimer = 180;
  G.learnArtName = '月牙波';
  stepFrames(180);
  assert.equal(G.saveData.learnedArt, '月牙波', '完成 3 秒研習後應學會「月牙波」');

  // 戰士（單手劍）長按重擊觸發武技「月牙波」
  spawnDummy(600, 535, 10000);
  holdLeftClick(24, 720, 490, true);
  assert.ok(G.player.lastActionLabel.includes('月牙波'), '研習完成後單手劍重擊應替換為「月牙波」');
  G.draw();

  // 切換至長槍角色：重擊維持長槍預設重擊，不應誤觸單手劍武技
  G.unlockCharacter('dragonknight');
  G.selectCharacter('dragonknight');
  stepFrames(25);
  holdLeftClick(24, 760, 490, true);
  assert.equal(G.player.lastActionLabel, '重擊·雙手螺旋衝刺突刺', '切換至長槍角色時重擊應維持長槍預設重擊');
  G.draw();
});

test('5. 同類武技互斥，但不同武器種類（如弓箭與法器）武技互不衝突、可同時共存與獨立遺忘', () => {
  const { G, stepFrames, holdLeftClick, spawnDummy } = loadGameHarness();

  // 先學法器武技「奧術洪流」
  const learnCat = G.startLearnMartialArt('奧術洪流');
  assert.equal(learnCat.ok, true, '尚未學習法器武技時應可開始研習');
  stepFrames(180);
  assert.equal(G.getLearnedArtForCategory('catalyst'), '奧術洪流');

  // 嘗試再學另一個法器武技（同類互斥）→ 應被拒絕
  const conflictCat = G.startLearnMartialArt('火球術');
  assert.equal(conflictCat.ok, false, '同為法器類的武技必須互斥，未遺忘前不可再學');

  // 不需遺忘法器武技，直接學習弓箭武技「萬箭齊發」（不同類不衝突）→ 應允許並共存！
  const learnBow = G.startLearnMartialArt('萬箭齊發');
  assert.equal(learnBow.ok, true, '弓箭與法器屬於不同武器種類，應互不衝突可直接學習');
  stepFrames(180);
  assert.equal(G.getLearnedArtForCategory('catalyst'), '奧術洪流', '學會弓箭武技後法器武技應依然保留');
  assert.equal(G.getLearnedArtForCategory('bow'), '萬箭齊發', '弓箭武技應同時生效');

  // 切換法師測試長按重擊 → 施放「奧術洪流」
  G.unlockCharacter('mage');
  G.selectCharacter('mage');
  spawnDummy(780, 520, 10000);
  holdLeftClick(24, 780, 520, true);
  assert.ok(G.player.lastActionLabel.includes('奧術洪流'), '切至法師應施放法器武技「奧術洪流」');

  // 切換遊俠測試長按重擊 → 施放「萬箭齊發」
  G.unlockCharacter('ranger');
  G.selectCharacter('ranger');
  stepFrames(30);
  holdLeftClick(30, 780, 490, true);
  assert.ok(G.player.lastActionLabel.includes('萬箭齊發'), '切至遊俠應施放弓箭武技「萬箭齊發」');

  // 遺忘弓箭武技 → 僅恢復弓箭預設重擊，不影響法器武技
  assert.equal(G.forgetMartialArt('bow'), true);
  assert.equal(G.getLearnedArtForCategory('bow'), null, '遺忘後弓箭武技應清空');
  assert.equal(G.getLearnedArtForCategory('catalyst'), '奧術洪流', '遺忘弓箭武技不應影響法器武技');

  stepFrames(30);
  holdLeftClick(30, 780, 490, true);
  assert.equal(G.player.lastActionLabel, '重擊·蓄力貫穿狙擊箭', '遺忘弓箭武技後應恢復弓箭預設重擊');
});
