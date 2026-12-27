// 簡單電腦對手：只用和玩家相同的指令，也看不到隱形刺客、對方點數與手牌。
(function (root) {
  const BF = (root.BF = root.BF || {});
  class AI {
    constructor(sim, team, level = 'normal', seed = 1) {
      Object.assign(this, { sim, team, level, rand: BF.rng(seed), wait: 1, plan: null, goal: 6 });
    }
    step(dt) {
      this.wait -= dt;
      if (this.wait > 0 || this.sim.over) return;
      this.wait = this.level === 'easy' ? 2.2 : 0.6;
      this.cards();
      if (this.level !== 'easy') this.signs();
      this.act();
      if (this.plan) this.wait = 0.6; // 出一波時不停頓，簡單難度也一樣
    }
    pick(a) { return a[Math.floor(this.rand() * a.length)]; }
    // 這個位置所在的路線，反推回我方是哪個主堡出口。爬梯路線可逆，所以從該出口出兵就會迎面遇上
    exitOf(o, mine) {
      const back = -this.sim.dir(this.team);
      const onRung = o.rung !== null && o.rung !== undefined;
      return this.sim.trace(onRung ? (mine ? o.from : o.to) : o.lane, o.x, back, { skip: onRung ? o.rung : null }).lane;
    }
    send(type, exit, home = false) {
      const s = this.sim, me = this.team;
      if (type === 'assassin') { // 刺客要走得到森林才能隱形
        const viaForest = [exit, 2, 1, 0].find((l) => s.spawnRoute(me, { lane: l }).pts.some((p) => p.lane === 2));
        return s.deploy(me, type, { lane: viaForest ?? exit });
      }
      const camp = home ? null : s.towers.find((t) => s.canSpawn(me, { lane: t.lane, barracks: true }) && this.exitOf(t, true) === exit);
      return s.deploy(me, type, camp ? { lane: camp.lane, barracks: true } : { lane: exit });
    }
    // 撥路標：讓更多敵兵經過我方塔、讓我方少經過敵方塔，才值得切換
    signs() {
      const s = this.sim, me = this.team;
      const score = (flip) => s.units.reduce((sum, u) => {
        if (u.rung !== null || (u.team !== me && u.stealth)) return sum;
        const hit = s.trace(u.lane, u.x, s.dir(u.team), { flip }).towers.filter((l) => s.towers[l].owner === 1 - u.team && s.towers[l].type !== 'barracks').length;
        return sum + (u.team === me ? -hit : hit);
      }, 0);
      for (const g of s.rungs) if (s.canFlip(me, g.id) && score(g.id) - score(null) >= 2) { s.flip(me, g.id); return; }
    }
    act() {
      const s = this.sim, me = this.team, p = s.players[me];
      const own = s.units.filter((u) => u.team === me).map((u) => this.exitOf(u, true))
        .concat(s.queue.filter((q) => q.team === me).map((q) => (q.barracks ? this.exitOf(s.towers[q.lane], true) : q.lane)));
      const seen = s.units.filter((u) => u.team !== me && !u.stealth).map((u) => ({ u, exit: this.exitOf(u, false) }));
      const mine = (l) => own.filter((e) => e === l).length;
      const foes = (l) => seen.filter((f) => f.exit === l).map((f) => f.u);
      if (p.points < 1) return;

      // 1. 進攻波一旦開始就連續出完
      if (this.plan) {
        if (!this.plan.list.length) { this.plan = null; this.goal = 4 + Math.floor(this.rand() * 4); }
        else { if (this.send(this.plan.list[0], this.plan.lane, this.plan.home)) this.plan.list.shift(); return; }
      }
      // 2. 防守：主堡火力能擋下零星敵兵，超過才出手；敵兵還沒到門口就先存點，再一次補足
      const threat = [0, 1, 2]
        .map((l) => ({ l, near: foes(l).filter((u) => Math.abs(u.x - s.castles[me].x) < 28) }))
        .map((t) => ({ ...t, need: t.near.length - 1 - mine(t.l), close: t.near.some((u) => Math.abs(u.x - s.castles[me].x) < 8) }))
        .sort((x, y) => y.need - x.need)[0];
      if (threat.need > 0) {
        const size = threat.need + 1, bows = threat.near.filter((u) => u.type === 'bow').length;
        if (p.points < Math.min(size, 4) && !threat.close) return;
        const list = Array.from({ length: Math.min(size, p.points) }, (_, i) => (i % 2 === 0 || bows * 2 > threat.near.length ? 'shield' : 'bow'));
        this.plan = { lane: threat.l, list, home: true };
        return;
      }
      // 3. 搶中立塔
      const free = s.towers.filter((t) => t.owner === null && t.lock < 8).map((t) => this.exitOf(t, true)).filter((e) => mine(e) === 0 && foes(e).length === 0);
      if (free.length) { this.send(this.pick(['shield', 'bow']), this.pick(free)); return; }
      // 4. 改造
      const base = s.towers.filter((t) => t.owner === me && t.type === 'basic' && !t.upgrade);
      if (base.length && p.points > s.cfg.tower.upgradeCost) {
        const hasCamp = s.towers.some((t) => t.owner === me && (t.type === 'barracks' || t.upgrade?.to === 'barracks'));
        s.upgrade(me, this.pick(base).lane, !hasCamp && this.rand() < 0.65 ? 'barracks' : 'fort');
        return;
      }
      // 5. 存點後集中一路，連續出一波
      if (p.points >= this.goal) {
        const camps = s.towers.filter((t) => s.canSpawn(me, { lane: t.lane, barracks: true })).map((t) => this.exitOf(t, true));
        const lane = camps.length && this.rand() < 0.6 ? this.pick(camps) : Math.floor(this.rand() * 3);
        const bows = s.units.filter((u) => u.team !== me && u.type === 'bow').length;
        const list = ['shield', 'shield', 'bow', 'bow', 'shield', 'bow', 'bow'].slice(0, this.goal);
        if (bows >= 2) list[list.length - 1] = 'assassin';
        this.plan = { lane, list };
      }
    }
    cards() {
      const s = this.sim, me = this.team, hand = s.players[me].hand;
      const mine = s.units.filter((u) => u.team === me), n = (t) => mine.filter((u) => u.type === t).length;
      const fighting = mine.some((u) => s.units.some((e) => e.team !== me && !e.stealth && e.lane === u.lane && Math.abs(e.x - u.x) < 6));
      const [a, b] = s.cfg.map.bridge;
      const use = {
        wall: () => fighting && n('shield') >= 2,
        volley: () => fighting && n('bow') >= 2,
        march: () => mine.length >= 4,
        medic: () => mine.filter((u) => u.hp < u.max * 0.6).length >= 2,
        night: () => n('assassin') >= 1,
        repair: () => s.towers.some((t) => t.owner === me && t.hp < t.max * 0.8),
        muster: () => !!this.plan && this.plan.list.length >= 3,
        boulder: () => s.units.filter((u) => u.team !== me && !u.stealth && u.lane === 1 && u.x >= a && u.x <= b).length >= 2,
      };
      for (let i = 0; i < hand.length; i++) {
        if (hand[i].state !== 'held') continue;
        if (use[hand[i].card]() && s.play(me, i)) return;
        if (this.level !== 'easy' && hand[i].t > 60) { s.drop(me, i); return; }
      }
    }
  }
  BF.AI = AI;
  if (typeof module !== 'undefined') module.exports = BF;
})(globalThis);
