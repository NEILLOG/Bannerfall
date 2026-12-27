// 執行：node --test prototype/
const test = require('node:test');
const assert = require('node:assert/strict');
const BF = require('./config.js');
require('./sim.js');
require('./ai.js');

const real = () => new BF.Sim(BF.CONFIG, 7);
const make = () => { const s = real(); s.rungs.forEach((g) => (g.open = false)); return s; }; // 路口全關，單獨測其他規則
const run = (s, sec, dt = 0.05) => { for (let i = 0; i < Math.round(sec / dt); i++) s.step(dt); };
const put = (s, team, type, lane, x) => Object.assign(s.spawn({ team, type, lane }), { x });
const own = (s, lane, team, type) => Object.assign(s.towers[lane], { owner: team, type, hp: 600, max: 600 });
const hold = (s, team, card) => { s.players[team].hand[0] = { state: 'held', card, t: 0 }; };

test('點數：開局 10，15 秒回 1 點，不超過上限', () => {
  const s = make();
  assert.equal(s.players[0].points, 10);
  assert.ok(s.deploy(0, 'bow', { lane: 0 }));
  assert.equal(s.players[0].points, 9);
  run(s, 14.8); assert.equal(s.players[0].points, 9);
  run(s, 0.4); assert.equal(s.players[0].points, 10);
  run(s, 20); assert.equal(s.players[0].points, 10);
});
test('單兵可佔領中立塔，不消耗兵，之後繼續前進', () => {
  const s = make();
  s.deploy(0, 'shield', { lane: 1 });
  run(s, 28);
  assert.equal(s.towers[1].owner, 0);
  assert.equal(s.units.length, 1);
  assert.ok(s.units[0].x > 21);
});
test('改造花 1 點且立即完成、不能更換，摧毀後變回中立並鎖定', () => {
  const s = make(); own(s, 0, 0, 'basic');
  assert.ok(s.upgrade(0, 0, 'barracks'));
  assert.equal(s.players[0].points, 9);
  assert.equal(s.towers[0].type, 'barracks');
  assert.equal(s.upgrade(0, 0, 'fort'), false);
  s.towers[0].hp = 0; s.step(0.05);
  assert.equal(s.towers[0].owner, null);
  assert.ok(s.towers[0].lock > 9);
});
test('兵營：前線出兵；敵兵靠近時被壓制；被拆則退點', () => {
  const s = make(); own(s, 0, 0, 'barracks');
  assert.ok(s.deploy(0, 'bow', { lane: 0, barracks: true }));
  run(s, 3.2); assert.ok(s.units[0].x > 15 && s.units[0].x < 17);
  s.units = []; put(s, 1, 'shield', 0, 19);
  run(s, 0.1);
  assert.equal(s.deploy(0, 'bow', { lane: 0, barracks: true }), false);
  const r = make(); own(r, 0, 0, 'barracks');
  r.deploy(0, 'bow', { lane: 0, barracks: true });
  r.towers[0].hp = 0; run(r, 0.1);
  assert.equal(r.players[0].points, 10);
});
test('手牌：持續型佔格到結束，之後 10 秒補牌；同名不能疊加', () => {
  const s = make(); hold(s, 0, 'wall');
  s.players[0].hand[1] = { state: 'held', card: 'wall', t: 0 };
  assert.ok(s.play(0, 0));
  assert.equal(s.play(0, 1), false);
  run(s, 19.8); assert.equal(s.players[0].hand[0].state, 'active');
  run(s, 0.4); assert.equal(s.players[0].hand[0].state, 'empty');
  run(s, 10); assert.equal(s.players[0].hand[0].state, 'held');
});
test('牌庫輪迴後仍是同樣 12 張', () => {
  const s = make(), p = s.players[0];
  for (let i = 0; i < 60; i++) { for (let k = 0; k < 4; k++) s.drop(0, k); run(s, 10.2, 0.1); }
  const all = [...p.deck, ...p.discard, ...p.hand.filter((h) => h.card).map((h) => h.card)];
  assert.equal(all.length, 12);
  assert.equal(all.filter((c) => c === 'wall').length, 2);
});
test('相剋：盾勝弩、盾勝刺客、弩正面勝刺客', () => {
  for (const [a, b] of [['shield', 'bow'], ['shield', 'assassin'], ['bow', 'assassin']]) for (const side of [0, 1]) {
    const s = make(); // 中路，離塔夠遠，不受佔塔影響
    put(s, side, a, 1, side ? 14 : 6); put(s, 1 - side, b, 1, side ? 6 : 14);
    for (let i = 0; i < 2000 && s.units.length > 1; i++) s.step(0.05);
    assert.equal(s.units[0]?.type, a, `${a} vs ${b}`);
  }
});
test('森林刺客隱形繞背，一擊擊倒弩手', () => {
  const s = make();
  const a = put(s, 0, 'assassin', 2, 5); put(s, 1, 'bow', 2, 14);
  s.updateStealth(a, 0); assert.ok(a.stealth);
  run(s, 8);
  assert.equal(s.units.filter((u) => u.team === 1).length, 0);
  assert.equal(a.hp, 80);
});
test('刺客得手後立刻重新隱形；沒擊倒則現形', () => {
  for (const [type, stealth] of [['bow', true], ['shield', false]]) {
    const s = make(), a = put(s, 0, 'assassin', 2, 9), e = put(s, 1, type, 2, 10);
    a.x = 11; e.facing = -1;
    s.step(0.05); s.updateStealth(a, 0);
    assert.equal(a.stealth, stealth, type);
  }
});
test('刺客不停下來拆敵塔，單座基本塔攔不住滿血刺客', () => {
  const s = make(); own(s, 2, 1, 'basic');
  const a = put(s, 0, 'assassin', 2, 15); run(s, 10);
  assert.ok(a.hp > 0 && a.hp < 80);
  assert.equal(s.towers[2].hp, 600);
  assert.ok(a.x > 27);
});
test('電腦進攻時連續出兵，兩種難度都一樣', () => {
  for (const level of ['easy', 'normal']) {
    const s = new BF.Sim(BF.CONFIG, 3), ai = new BF.AI(s, 1, level, 4), log = [], deploy = s.deploy.bind(s);
    s.towers.forEach((t) => Object.assign(t, { owner: 1, type: 'fort', hp: 900, max: 900 }));
    s.deploy = (...a) => { const ok = deploy(...a); if (ok) log.push(s.time); return ok; };
    for (let i = 0; i < 400; i++) { ai.step(0.05); s.step(0.05); }
    assert.ok(log.length >= 4, level);
    assert.ok(log[3] - log[0] < 3, level);
  }
});
test('爬梯：三種兵遇到開著的路口都會轉彎，終點符合設計', () => {
  for (const type of ['shield', 'bow', 'assassin']) for (const team of [0, 1]) {
    for (const [lane, end] of team ? [[0, 1], [1, 2], [2, 0]] : [[0, 2], [1, 0], [2, 1]]) {
      const s = real(); s.drawbridge = 1e9; s.towers.forEach((t) => Object.assign(t, { owner: team, type: 'barracks', hp: 600, max: 600 }));
      s.castles.forEach((c) => (c.cd = 1e9));
      assert.equal(s.spawnRoute(team, { lane }).lane, end);
      const u = put(s, team, type, lane, team ? 39 : 1); run(s, 60);
      assert.equal(u.lane, end, `${type} ${team} ${lane}`);
      assert.equal(u.y, BF.CONFIG.map.laneY[end]);
    }
  }
});
test('預測路線與實際走法一致（所有路口組合、雙方）', () => {
  for (let m = 0; m < 16; m++) for (const team of [0, 1]) for (const lane of [0, 1, 2]) {
    const s = real(); s.drawbridge = 1e9; s.rungs.forEach((g, i) => (g.open = !!(m & (1 << i))));
    s.towers.forEach((t) => Object.assign(t, { owner: team, type: 'barracks', hp: 600, max: 600 })); s.castles.forEach((c) => (c.cd = 1e9));
    const r = s.spawnRoute(team, { lane }), u = put(s, team, 'shield', lane, team ? 39 : 1);
    assert.equal(s.trace(r.lane, team ? 0 : 40, team ? 1 : -1).lane, lane); // 可逆
    run(s, 65, 0.1); assert.equal(u.lane, r.lane);
  }
});
test('路標：只有塔主能切換，冷卻 10 秒；塔失守後維持現狀', () => {
  const s = real(); assert.equal(s.flip(0, 0), false);
  own(s, 0, 0, 'basic'); assert.equal(s.flip(1, 0), false);
  assert.ok(s.flip(0, 0)); assert.equal(s.rungs[0].open, false); assert.equal(s.flip(0, 0), false);
  assert.equal(s.flip(0, 2), false); // 吊橋不能手動切
  s.towers[0].hp = 0; run(s, 10.1); assert.equal(s.rungs[0].open, false);
  own(s, 0, 1, 'basic'); assert.ok(s.flip(1, 0));
});
test('吊橋每 45 秒一起切換；走在小路上的兵會走完', () => {
  const s = real(); run(s, 44.9); assert.equal(s.rungs[2].open, false);
  run(s, 0.2); assert.ok(s.rungs[2].open && s.rungs[3].open);
  const t = real(), u = put(t, 0, 'shield', 0, 11.9); run(t, 1); assert.equal(u.lane, 'r0');
  t.rungs[0].open = false; run(t, 4); assert.equal(u.lane, 1);
});
test('敵我在小路上相遇會開打', () => {
  const s = real(), a = put(s, 0, 'shield', 0, 11.9), b = put(s, 1, 'shield', 1, 12.1); run(s, 6);
  assert.equal(a.lane, 'r0'); assert.equal(b.lane, 'r0');
  assert.ok(a.hp < 200 && b.hp < 200);
});
test('刺客離開森林後保持隱形，出手才現形', () => {
  const s = real(), a = put(s, 0, 'assassin', 2, 27.5); own(s, 2, 0, 'basic'); run(s, 5);
  assert.equal(a.lane, 1); assert.ok(a.stealth);
});
test('上路塔靠藍方、下路塔靠紅方，距離對稱；改造秒數可調', () => {
  const s = make();
  assert.equal(s.towers[0].x, 40 - s.towers[2].x);
  const cfg = JSON.parse(JSON.stringify(BF.CONFIG)); cfg.tower.upgradeCost = 0; cfg.tower.upgradeTime = 8;
  const t = new BF.Sim(cfg, 1); own(t, 1, 0, 'basic');
  assert.ok(t.upgrade(0, 1, 'fort')); assert.equal(t.players[0].points, 10); assert.equal(t.towers[1].type, 'basic');
  run(t, 8.2); assert.equal(t.towers[1].type, 'fort'); assert.equal(t.towers[1].max, 900);
});
test('滾石：橋上敵兵受傷並受阻，我方不受影響', () => {
  const s = make(); hold(s, 0, 'boulder');
  const e = put(s, 1, 'shield', 1, 22); s.towers[1].owner = 1; s.towers[1].type = 'barracks'; s.towers[1].hp = 600;
  s.play(0, 0); assert.equal(e.hp, 140);
  run(s, 4.5); assert.equal(e.x, 22);
  run(s, 2); assert.ok(e.x < 22);
});
test('驟死：無人行動時平手，且不晚於 11:40', () => {
  const s = make(); run(s, 701, 0.1);
  assert.equal(s.winner, 'draw');
});
test('主堡歸零立即結束', () => {
  const s = make(); s.castles[1].hp = 5; put(s, 0, 'bow', 0, 36); run(s, 1);
  assert.equal(s.winner, 0);
});
test('電腦互打：狀態合法且都能結束', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const s = new BF.Sim(BF.CONFIG, seed), ais = [new BF.AI(s, 0, 'normal', seed), new BF.AI(s, 1, 'normal', seed + 999)];
    while (!s.over) {
      ais.forEach((a) => a.step(0.05)); s.step(0.05); s.events = [];
      for (const p of s.players) assert.ok(p.points >= 0 && p.points <= 10);
      assert.ok(s.time < 701);
    }
  }
});
