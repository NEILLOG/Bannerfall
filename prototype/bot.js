// 自動玩家：只用來檢查關卡難度，遊戲本身不會載入。
(function (root) {
  const BF = (root.BF = root.BF || {});
  // style：straight 不用關口；funnel 全部導到中路；smart 導流、保護關口並讓兵進駐；field 同 smart 但不進駐；idle 什麼都不做
  BF.Bot = class {
    constructor(sim, style = 'funnel') { Object.assign(this, { sim, style, t: 0 }); }
    step(dt) {
      const s = this.sim;
      if (s.phase === 'reward') s.pick(0);
      if (this.style === 'idle' || (this.t -= dt) > 0) return;
      this.t = 0.5;
      if (this.style === 'funnel') { s.setGate(0, 1); s.setGate(2, -1); }
      const smart = this.style === 'smart' || this.style === 'field';
      if (smart) [1, 0, -1].forEach((d, i) => { const g = s.gates[i]; s.setGate(i, s.phase === 'prep' || g.hp > (g.dir ? 2 : 6) ? d : 0); });
      const cost = { grunt: 1, guard: 2, archer: 1.2, runner: 1.2, ram: 2, catapult: 2, boss: 8 }, need = [0, 0, 0], have = [0, 0, 0];
      const add = (type, lane, x) => { const e = s.cfg.foes[type].straight || s.cfg.foes[type].siege ? [lane] : s.trace(lane, x).ends; e.forEach((l) => (need[l] += cost[type] / e.length)); };
      if (s.phase === 'prep') s.waveInfo().forEach((l, lane) => l.forEach((k) => add(k, lane)));
      else { s.incoming.forEach((q) => add(q.type, q.lane)); s.foes.forEach((u) => add(u.type, u.rung === null ? u.lane : u.to, u.x)); }
      s.army.forEach((u) => have[u.home]++); s.queue.forEach((q) => have[q.lane]++);
      const total = need.reduce((a, b) => a + b, 0);
      s.flags.forEach((f, l) => s.setFlag(l, smart && s.phase === 'prep' && s.gates[0].hp < s.gates[0].max && l === 1 ? 21 : 13));
      if (total > 0) {
        const gap = need.map((n) => n * 0.9), lane = [0, 1, 2].reduce((b, l) => (gap[l] - have[l] > gap[b] - have[b] ? l : b), 0);
        if (gap[lane] > have[lane] || (s.points >= 8 && s.count() < 10)) {
          const n = [...s.army.filter((u) => u.home === lane), ...s.queue.filter((q) => q.lane === lane)], k = (t) => n.filter((u) => u.type === t).length;
          s.deploy(['shield', 'spear', 'bow'].reduce((b, t) => (k(t) < k(b) ? t : b)), lane);
        }
        const spare = [0, 1, 2].find((l) => need[l] === 0 && have[l] > 0);
        if (spare !== undefined && s.phase === 'prep' && gap[lane] > have[lane]) s.transfer(spare, lane);
      }
      s.sites.forEach((k, i) => { if (!s.siteBlock(i) && s.points > 3) s.build(i, i === 2 ? 'spikes' : 'arrow'); });
      if (this.style === 'smart') s.sites.forEach((k, i) => {
        if (!s.cfg.site.types[k.type]?.crew) return;
        const u = s.squad(k.lane).filter((q) => q.type !== 'shield').sort((a, b) => (a.type === 'bow' ? 0 : 1) - (b.type === 'bow' ? 0 : 1))[0];
        if (u && s.squad(k.lane).length > 2) s.station(u, i);
      });
      if (s.points > 6 && this.style !== 'straight') [0, 2].forEach((i) => s.upgradeGate(i, 'iron'));
      if (s.foes.some((u) => u.x < 20)) s.hand.forEach((h, i) => { if (h.state === 'held' ) s.play(i); });
    }
  };
  if (typeof module !== 'undefined') module.exports = BF;
})(globalThis);
