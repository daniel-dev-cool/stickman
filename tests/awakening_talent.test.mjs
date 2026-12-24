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
    value: id === 'accountInput' ? 'TalentTester' : '',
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
      get TALENT_TIERS() { return typeof TALENT_TIERS !== 'undefined' ? TALENT_TIERS : undefined; },
      get TALENT_POOL() { return typeof TALENT_POOL !== 'undefined' ? TALENT_POOL : undefined; },
      get AWAKENING_STONES() { return typeof AWAKENING_STONES !== 'undefined' ? AWAKENING_STONES : undefined; },
      get saveData() { return saveData; },
      get player() { return player; },
      get currentZoneId() { return currentZoneId; },
      getActiveTalent: typeof getActiveTalent !== 'undefined' ? getActiveTalent : undefined,
      attemptAwakenTalent: typeof attemptAwakenTalent !== 'undefined' ? attemptAwakenTalent : undefined,
      rollAwakeningStoneDrop: typeof rollAwakeningStoneDrop !== 'undefined' ? rollAwakeningStoneDrop : undefined,
      getMaxHp,
      getDefense,
      getSpeed,
      getBaseMult,
      getCurrentWeapon,
      handleKill,
      pickupNearbyLoot,
      enterZone,
      loadAccount,
      renderProfile,
      renderTalent: typeof renderTalent !== 'undefined' ? renderTalent : undefined,
      openNpcMenu,
      draw,
    };
  `;

  vm.createContext(sandbox);
  vm.runInContext(instrumentedScript, sandbox);

  const G = sandbox.__GAME__;
  G.loadAccount('TalentTester');
  G.enterZone('wild');

  return { G, elements };
}

test('1. 定義普通／精英／聖／神四種品階的天賦與覺醒石，進場隨機發放隱藏天賦且覺醒前不可見', () => {
  const { G, elements } = loadGameHarness();

  assert.ok(G.TALENT_TIERS, '應定義 TALENT_TIERS');
  assert.deepEqual(Object.keys(G.TALENT_TIERS), ['common', 'elite', 'saint', 'god', 'ultra_god'], '應包含 普通/精英/聖/神/超神級 五種品階');
  assert.ok(G.TALENT_POOL && G.TALENT_POOL.length >= 4, '應定義包含四種品階的天賦池');
  assert.deepEqual(Object.keys(G.AWAKENING_STONES), ['common', 'elite', 'saint', 'god'], '應定義四種品階覺醒石');

  // 新帳號已發放 1 個隱藏天賦，且尚未覺醒
  assert.ok(G.saveData.hiddenTalentId, '新帳號進入遊戲應隨機發放一個隱藏天賦');
  assert.equal(G.saveData.talentAwakened, false, '初始狀態天賦必須尚未覺醒');
  assert.equal(G.getActiveTalent(), null, '尚未覺醒時 getActiveTalent 應回傳 null（無加成）');

  const assignedTalent = G.TALENT_POOL.find((t) => t.id === G.saveData.hiddenTalentId);
  assert.ok(assignedTalent, 'hiddenTalentId 必須對應到天賦池中的有效天賦');

  // 檢查介面渲染：覺醒前不可洩漏真實天賦名稱與品階
  G.renderTalent();
  const talentHtml = elements.get('talentStatusBox').innerHTML;
  assert.ok(talentHtml.includes('尚未覺醒') || talentHtml.includes('???'), '天賦介面在覺醒前應顯示尚未覺醒／???');
  assert.ok(!talentHtml.includes(assignedTalent.name), `覺醒前不可洩漏隱藏天賦名稱「${assignedTalent.name}」`);

  G.renderProfile();
  const profHtml = elements.get('profStatus').innerHTML;
  assert.ok(!profHtml.includes(assignedTalent.name), '背包狀態列在覺醒前不可洩漏隱藏天賦名稱');
});

test('2. 任何覺醒石皆可嘗試覺醒：品階低於天賦則失敗並消耗石頭（且不洩漏品階）；等於或高於則成功啟用並加成面板', () => {
  const { G } = loadGameHarness();

  // 指定玩家持有「聖」級天賦進行確定性測試
  const saintTalent = G.TALENT_POOL.find((t) => t.tier === 'saint');
  assert.ok(saintTalent, '天賦池應包含聖級天賦');
  G.saveData.hiddenTalentId = saintTalent.id;
  G.saveData.talentAwakened = false;
  G.saveData.awakeningStones = { common: 1, elite: 1, saint: 1, god: 0 };

  const baseHp = G.getMaxHp();
  const baseDef = G.getDefense();
  const baseMult = G.getBaseMult(G.getCurrentWeapon());

  // 嘗試用「普通」覺醒石 → 應失敗並消耗，且訊息不可洩漏「聖」品階與天賦名稱
  const failCommon = G.attemptAwakenTalent('common');
  assert.equal(failCommon.ok, false, '普通覺醒石嘗試覺醒聖級天賦應失敗');
  assert.equal(failCommon.consumed, true, '失敗時應消耗該顆覺醒石');
  assert.equal(G.saveData.awakeningStones.common, 0, '普通覺醒石數量應減 1');
  assert.equal(G.saveData.talentAwakened, false, '失敗後天賦仍為未覺醒');
  assert.ok(!failCommon.message.includes('聖') && !failCommon.message.includes(saintTalent.name), '失敗訊息不可洩漏隱藏天賦的品階或名稱');

  // 嘗試用「精英」覺醒石 → 依然失敗並消耗
  const failElite = G.attemptAwakenTalent('elite');
  assert.equal(failElite.ok, false, '精英覺醒石嘗試覺醒聖級天賦應失敗');
  assert.equal(G.saveData.awakeningStones.elite, 0, '精英覺醒石數量應減 1');
  assert.equal(G.saveData.talentAwakened, false);

  // 嘗試用「聖」覺醒石 → 成功！
  const okSaint = G.attemptAwakenTalent('saint');
  assert.equal(okSaint.ok, true, '同品階聖級覺醒石應成功覺醒聖級天賦');
  assert.equal(G.saveData.awakeningStones.saint, 0, '聖級覺醒石數量應減 1');
  assert.equal(G.saveData.talentAwakened, true, '成功後 talentAwakened 應為 true');
  assert.equal(G.getActiveTalent().id, saintTalent.id, '應啟用該隱藏天賦');

  // 確認至少一項面板屬性已提升
  const boosted = G.getMaxHp() > baseHp || G.getDefense() > baseDef || G.getBaseMult(G.getCurrentWeapon()) > baseMult;
  assert.equal(boosted, true, '天賦覺醒後應提供永久面板或戰鬥屬性加成');

  // 測試高階石頭（神）也能覺醒低階天賦（普通）
  const commonTalent = G.TALENT_POOL.find((t) => t.tier === 'common');
  G.saveData.hiddenTalentId = commonTalent.id;
  G.saveData.talentAwakened = false;
  G.saveData.awakeningStones.god = 1;
  const okGod = G.attemptAwakenTalent('god');
  assert.equal(okGod.ok, true, '神級覺醒石應能成功覺醒普通級天賦');
  assert.equal(G.saveData.awakeningStones.god, 0);
});

test('3. 覺醒石不可於任何 NPC 商店以金幣購買，僅能由野外怪物與鬥獸場 Boss 掉落', () => {
  const { G, elements } = loadGameHarness();

  // 檢查鐵匠、煉丹師商店皆無販售覺醒石
  G.openNpcMenu({ id: 'blacksmith', name: '鐵匠', icon: '🔨' });
  const smithHtml = elements.get('npcGrid').children.map((c) => c.innerHTML).join('\n');
  assert.ok(!smithHtml.includes('覺醒石'), '鐵匠商店不應販售覺醒石');

  G.openNpcMenu({ id: 'alchemist', name: '煉丹師', icon: '🔮' });
  const alchHtml = elements.get('npcGrid').children.map((c) => c.innerHTML).join('\n');
  assert.ok(!alchHtml.includes('覺醒石'), '煉丹師商店不應販售覺醒石');

  // 測試掉落邏輯：在野外／中級荒原／鬥獸場皆可掉落覺醒石
  const origRandom = Math.random;
  try {
    // 模擬必定掉落普通/精英/聖/神覺醒石
    let call = 0;
    Math.random = () => {
      call++;
      return call % 2 === 1 ? 0.01 : 0.99; // 第 1 次決定觸發掉落(極低值=必掉)，第 2 次決定品階(高值=高階)
    };
    G.enterZone('wild');
    call = 0;
    const dropWild = G.rollAwakeningStoneDrop({ name: '森林史萊姆' });
    assert.ok(dropWild && Object.keys(G.AWAKENING_STONES).includes(dropWild), '低級野外擊殺怪物應可掉落覺醒石');

    call = 0;
    G.enterZone('arena');
    const beforeTotal = Object.values(G.saveData.awakeningStones).reduce((a, b) => a + b, 0);
    G.handleKill({ name: '鬥獸場冠軍', x: 700, z: 535, isBoss: true });
    G.player.x = 700; G.player.z = 535;
    G.pickupNearbyLoot();
    const afterTotal = Object.values(G.saveData.awakeningStones).reduce((a, b) => a + b, 0);
    assert.ok(afterTotal > beforeTotal, '擊殺鬥獸場 Boss 應掉落並可手動拾取覺醒石');
  } finally {
    Math.random = origRandom;
  }

  // 確保主介面與天賦介面渲染不拋錯
  G.renderTalent();
  G.draw();
});
