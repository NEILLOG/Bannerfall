// 執行：node --test prototype/sim.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const BF = require('./config.js');
require('./sim.js');

const make = () => { const s = new BF.Sim(BF.CONFIG, 7); s.timer = 1e6; s.queue = []; return s; }; // 不會自動開波
const run = (s, sec) => { for (let i = 0; i < Math.round(sec / 0.05); i++) s.step(0.05); };
const ally = (s, type, lane, x) => s.unit(0, type, lane, x, BF.CONFIG.units[type].hp);
const foe = (s, type, lane, x) => Object.assign(s.spawnFoe(type, lane), { x });
const hold = (s, card) => { s.hand[0] = { state: 'held', card, t: 0 }; };
const open = (s, id, dir) => { s.gates[id].dir = dir; };

test('點數：開局 10，15 秒回 1 點，不超過上限', () => {
  const s = make(); assert.ok(s.deploy('bow', 0)); assert.equal(s.points, 9);
  run(s, 14.8); assert.equal(s.points, 9); run(s, 0.4); assert.equal(s.points, 10); run(s, 20); assert.equal(s.points, 10);
});
test('場上最多 12 隻兵', () => {
  const s = make(); for (let i = 0; i < 15; i++) { s.points = 10; s.deploy('shield', 1); }
  assert.equal(s.count(), 12); run(s, 10); assert.equal(s.army.length, 12);
});
test('兵走到旗位停下，不會衝到地圖另一端', () => {
  const s = make(); s.setFlag(1, 21); s.deploy('shield', 1); run(s, 60);
  assert.ok(Math.abs(s.army[0].x - 21) < 2);
  s.setFlag(1, 4); run(s, 30); assert.ok(Math.abs(s.army[0].x - 4) < 2);
});
test('關口不會讓我方的兵轉彎', () => {
  const s = make(); open(s, 0, 1); s.setFlag(0, 30); s.deploy('shield', 0); run(s, 40);
  assert.equal(s.army[0].lane, 0);
});
test('調兵：沿小路走到另一路的旗位', () => {
  const s = make(); ally(s, 'shield', 0, 13); assert.equal(s.transfer(0, 2), 1); run(s, 60);
  assert.equal(s.army[0].lane, 2); assert.ok(Math.abs(s.army[0].x - 13) < 2);
});
test('撤退：旗子往後移，交戰中的兵會脫離', () => {
  const s = make(); s.setFlag(1, 4); ally(s, 'shield', 1, 30); foe(s, 'guard', 1, 31); run(s, 3);
  assert.ok(s.army[0].x < 27);
});
test('預測路線等於實際路線（12 種關口組合）', () => {
  for (let n = 0; n < 12; n++) for (let lane = 0; lane < 3; lane++) {
    const s = make(); [n % 2, [0, -1, 1][Math.floor(n / 2) % 3], n < 6 ? 0 : -1].forEach((d, i) => open(s, i, d));
    const want = s.trace(lane).ends; const u = foe(s, 'grunt', lane, 40);
    s.cfg = { ...s.cfg, castle: { ...s.cfg.castle, range: 0 } }; run(s, 55);
    assert.equal(want.length, 1); assert.equal(u.lane, want[0], `組合 ${n} 路 ${lane}`);
  }
});
test('轉彎才磨損，直走不磨損', () => {
  const s = make(); open(s, 0, 1); foe(s, 'grunt', 1, 27); run(s, 3); assert.equal(s.gates[0].hp, 12);
  foe(s, 'grunt', 0, 27); run(s, 3); assert.equal(s.gates[0].hp, 11);
});
test('關口衝破後變直線，不能切換', () => {
  const s = make(); open(s, 0, 1); s.gates[0].hp = 1; foe(s, 'grunt', 0, 27); run(s, 2);
  assert.ok(s.gates[0].broken); assert.equal(s.trace(0).ends[0], 0); assert.equal(s.setGate(0, -1), false);
});
test('修關口：要有兵、沒有敵人，修到一半恢復', () => {
  const s = make(); const g = s.gates[1]; g.hp = 0; g.broken = true;
  run(s, 5); assert.equal(g.hp, 0);
  ally(s, 'shield', 1, 13); const e = foe(s, 'ram', 1, 22); assert.equal(s.mending(g), false); e.hp = 0;
  run(s, 16); assert.equal(g.broken, false);
});
test('敵方刺客不理關口；攻城槌會把關口拆掉', () => {
  const s = make(); open(s, 0, 1); const k = foe(s, 'runner', 0, 27); run(s, 3);
  assert.equal(k.lane, 0); assert.equal(s.gates[0].hp, 12); k.hp = 0;
  const r = foe(s, 'ram', 0, 27); run(s, 10); assert.ok(s.gates[0].broken); assert.equal(r.lane, 0);
});
test('分流閘：兩個只轉一個，路線顯示兩個終點', () => {
  const s = make(); open(s, 0, 1); assert.ok(s.upgradeGate(0, 'split')); assert.equal(s.trace(0).ends.join(), '0,1');
  const a = foe(s, 'grunt', 0, 27), b = foe(s, 'grunt', 0, 28.5); run(s, 9);
  assert.equal([a.lane, b.lane].sort().join(), '0,1'); assert.equal(s.gates[0].hp, 11);
});
test('機關閘傷害轉彎的敵人；鐵閘耐久加倍；改造後不能換', () => {
  const s = make(); open(s, 0, 1); s.upgradeGate(0, 'trap'); const e = foe(s, 'grunt', 0, 27); run(s, 2); assert.equal(e.hp, 40);
  assert.equal(s.upgradeGate(0, 'iron'), false); s.upgradeGate(1, 'iron'); assert.equal(s.gates[1].hp, 24); assert.equal(s.points, 8);
});
test('據點：要先駐兵清場，蓋了不能換，被拆後可重蓋', () => {
  const s = make(); assert.equal(s.build(1, 'arrow'), false); ally(s, 'shield', 1, 13);
  const e = foe(s, 'ram', 1, 18); assert.equal(s.build(1, 'arrow'), false); e.hp = 0; run(s, 0.1);
  assert.ok(s.build(1, 'arrow')); assert.equal(s.build(1, 'drum'), false);
  s.sites[1].hp = 0; run(s, 0.1); assert.equal(s.sites[1].type, null); assert.ok(s.build(1, 'drum'));
});
test('出兵點：可選主堡或哨站；敵人貼近時哨站不能出兵', () => {
  const s = make(); assert.equal(s.deploy('bow', 0, 0), false); Object.assign(s.sites[0], { type: 'post', hp: 350, max: 350 });
  s.setFlag(0, 21); s.deploy('bow', 0, 0); run(s, 0.6); assert.ok(s.army[0].x > 18);
  s.deploy('bow', 0); run(s, 0.6); assert.ok(s.army[1].x < 3);
  foe(s, 'ram', 0, 22); assert.equal(s.deploy('bow', 0, 0), false);
});
test('關口只能切到有路的方向；中路可上可下', () => {
  const s = make(); assert.equal(s.setGate(0, -1), false); assert.ok(s.setGate(0, 1)); assert.ok(s.setGate(1, -1)); run(s, 3.1); assert.ok(s.setGate(1, 1));
});
test('兵種：盾牌正面減傷；刺客背刺弓手並重新隱形', () => {
  const s = make(); const sh = ally(s, 'shield', 1, 13), ar = foe(s, 'archer', 1, 17);
  s.strike(ar, sh); s.resolve(); assert.ok(Math.abs(sh.hp - (200 - 12 * 0.4)) < 1e-6);
  const t = make(); const a = ally(t, 'assassin', 1, 13); foe(t, 'archer', 1, 19); run(t, 5);
  assert.equal(t.foes.length, 0); assert.ok(a.stealth);
});
test('長槍兵：隔著盾兵攻擊，對敵方刺客和首領傷害加倍', () => {
  const s = make(); s.timer = 1e6; ally(s, 'shield', 1, 13.5); const p = ally(s, 'spear', 1, 12.6), e = foe(s, 'grunt', 1, 15);
  assert.equal(s.target(p), e); s.strike(p, e); s.resolve(); assert.equal(e.hp, 54);
  const k = foe(s, 'runner', 1, 15); p.cd = 0; s.strike(p, k); s.resolve(); assert.equal(k.hp, 60 - 32);
});
test('刺客只能用手牌召喚，會去敵人最多的一路', () => {
  const s = make(); assert.equal(s.deploy('assassin', 1), false); assert.equal(s.points, 10);
  foe(s, 'grunt', 2, 38); foe(s, 'grunt', 2, 39); foe(s, 'grunt', 0, 38); hold(s, 'squad'); assert.ok(s.play(0));
  assert.equal(s.army.map((u) => u.type + u.lane).join(), 'assassin2,assassin2');
  const t = make(); open(t, 0, 1); t.wave = 1; hold(t, 'squad'); t.play(0); assert.equal(t.army[0].lane, 1); // 備戰時看下一波路線
});
test('手牌：持續牌佔格到結束才棄，之後 10 秒補牌', () => {
  const s = make(); hold(s, 'wall'); assert.ok(s.play(0)); run(s, 19); assert.equal(s.hand[0].state, 'active');
  run(s, 1.2); assert.equal(s.hand[0].state, 'empty'); run(s, 10.1); assert.equal(s.hand[0].state, 'held');
});
test('關口牌：修復、埋伏、封閉', () => {
  const s = make(); s.gates[0].hp = 0; s.gates[0].broken = true; hold(s, 'mend'); s.play(0); assert.equal(s.gates[0].broken, false);
  open(s, 0, 1); hold(s, 'ambush'); s.play(0); const a = foe(s, 'grunt', 0, 27); run(s, 2); assert.equal(a.hp, 30); a.hp = 0;
  hold(s, 'seal'); s.play(0); const e = foe(s, 'grunt', 0, 27); run(s, 6); assert.ok(e.x > 26); run(s, 4); assert.ok(e.rung !== null || e.lane === 1);
});
test('波次：清完一波選牌，選的牌下一張抽到；守完 10 波獲勝', () => {
  const s = new BF.Sim(BF.CONFIG, 3);
  for (let w = 0; w < 10; w++) {
    s.startWave(); s.step(0.05); assert.equal(s.phase, 'fight');
    for (let i = 0; i < 400 && s.phase === 'fight' && !s.over; i++) { s.foes.forEach((u) => (u.hp = 0)); s.step(0.05); }
    if (w < 9) { assert.equal(s.phase, 'reward'); const c = s.offers[1]; s.pick(1); assert.equal(s.deck[s.deck.length - 1], c); }
  }
  assert.ok(s.over && s.won);
});
test('主堡歸零就落敗', () => {
  const s = make(); s.castle.hp = 5; foe(s, 'ram', 1, 1); run(s, 1); assert.ok(s.over); assert.equal(s.won, false);
});
