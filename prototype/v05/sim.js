// 純規則模擬：不碰畫面，可在瀏覽器或 Node 執行。隊伍 0 = 藍（左），1 = 紅（右）。
(function (root) {
  const BF = (root.BF = root.BF || {});
  const HIGH = 0, MID = 1, FOREST = 2;

  function rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class Sim {
    constructor(cfg = BF.CONFIG, seed = Date.now()) {
      this.cfg = cfg;
      this.rand = rng(seed);
      this.time = 0;
      this.over = false;
      this.winner = null; // 0 / 1 / 'draw'
      this.units = [];
      this.nextId = 1;
      this.queue = [];
      this.events = []; // 給畫面顯示用，由畫面取走
      this.hits = [];
      this.block = [0, 0]; // 該隊在石橋被滾石擋住的剩餘時間
      this.castles = [0, 1].map((team) => ({ team, x: team ? cfg.map.length : 0, hp: cfg.castle.hp, max: cfg.castle.hp, cd: 0 }));
      this.towers = [0, 1, 2].map((lane) => ({
        lane, x: cfg.map.towerX[lane], owner: null, type: 'neutral', hp: 0, max: 0, cd: 0, oilCd: 0,
        lock: 0, cap: 0, capTeam: null, claim: [null, null], upgrade: null,
      }));
      this.rungs = cfg.map.rungs.map((g, id) => ({ ...g, id, cd: 0 }));
      this.drawbridge = cfg.map.drawbridgeEvery; // 距離下次吊橋切換的秒數
      this.players = [0, 1].map(() => {
        const deck = [];
        for (const [id, c] of Object.entries(cfg.cards)) for (let i = 0; i < c.count; i++) deck.push(id);
        const p = {
          points: cfg.points.start, regen: 0, gap: 0, deck: this.shuffle(deck), discard: [], hand: [],
          stats: { home: 0, barracks: 0, fort: 0, camp: 0, captured: 0, flips: 0, cards: 0, dropped: 0, held: 0, capped: 0, units: { shield: 0, bow: 0, assassin: 0 } },
        };
        for (let i = 0; i < cfg.hand.size; i++) p.hand.push({ state: 'held', card: p.deck.pop(), t: 0 });
        return p;
      });
    }

    shuffle(a) {
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(this.rand() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    }
    emit(type, data) { this.events.push({ type, time: this.time, ...data }); }
    dir(team) { return team ? -1 : 1; }
    progress(u) { return u.team ? this.cfg.map.length - u.x : u.x; }
    active(team, card) { return this.players[team].hand.some((s) => s.state === 'active' && s.card === card); }
    regenTime() { return this.time >= this.cfg.time.late ? this.cfg.points.regenLate : this.cfg.points.regen; }

    // ---- 路線 ----
    // 沿著 lane 上的座標：主路看 x，小路看 y
    pos(o) { return typeof o.lane === 'string' ? o.y : o.x; }
    dist(a, b) { return Math.abs(this.pos(a) - this.pos(b)); } // 只用於同一條路上的兩者
    // 從 (lane, x) 往 d 方向走，依目前路口推算路線。swap：假設吊橋已切換；flip：假設某路標已切換
    trace(lane, x, d, { swap = false, flip = null, skip = null } = {}) {
      const pts = [{ x, lane }], towers = [];
      let cur = lane, at = x;
      const pass = (to) => { for (const t of this.towers) if (t.lane === cur && (t.x - at) * d > 0 && (to - t.x) * d > 0) towers.push(t.lane); };
      for (const g of this.rungs.filter((k) => (k.x - x) * d > 0).sort((a, b) => (a.x - b.x) * d)) {
        const open = g.open !== ((swap && g.kind === 'drawbridge') || flip === g.id);
        if (!open || g.id === skip || !g.lanes.includes(cur)) continue;
        pass(g.x);
        pts.push({ x: g.x, lane: cur });
        cur = g.lanes[0] === cur ? g.lanes[1] : g.lanes[0];
        at = g.x;
        pts.push({ x: g.x, lane: cur });
      }
      const end = d > 0 ? this.cfg.map.length : 0;
      pass(end);
      pts.push({ x: end, lane: cur });
      return { lane: cur, pts, towers };
    }
    spawnRoute(team, spawn, opts) {
      const d = this.dir(team);
      return this.trace(spawn.lane, spawn.barracks ? this.towers[spawn.lane].x + d : team ? this.cfg.map.length : 0, d, opts);
    }
    canFlip(team, id) {
      const g = this.rungs[id];
      return !this.over && g?.kind === 'sign' && g.cd <= 0 && this.towers[g.tower].owner === team;
    }
    flip(team, id) {
      if (!this.canFlip(team, id)) return false;
      const g = this.rungs[id];
      g.open = !g.open;
      g.cd = this.cfg.map.signCooldown;
      this.players[team].stats.flips++;
      this.emit('flip', { team, name: g.name, open: g.open });
      return true;
    }
    stepRungs(dt) {
      for (const g of this.rungs) g.cd = Math.max(0, g.cd - dt);
      this.drawbridge -= dt;
      if (this.drawbridge > 0) return;
      this.drawbridge += this.cfg.map.drawbridgeEvery;
      for (const g of this.rungs) if (g.kind === 'drawbridge') g.open = !g.open;
      this.emit('drawbridge', { open: this.rungs.some((g) => g.kind === 'drawbridge' && g.open) });
    }

    // ---- 玩家指令（真人與電腦共用）----
    suppressed(team, lane) {
      const t = this.towers[lane];
      return this.units.some((u) => u.team !== team && !u.stealth && u.lane === lane && Math.abs(u.x - t.x) <= this.cfg.deploy.suppress);
    }
    canSpawn(team, spawn) {
      if (!spawn.barracks) return true;
      const t = this.towers[spawn.lane];
      return t.owner === team && t.type === 'barracks' && !this.suppressed(team, spawn.lane);
    }
    deploy(team, type, spawn) {
      const p = this.players[team];
      if (this.over || p.points < 1 || p.gap > 0 || !this.canSpawn(team, spawn)) return false;
      p.points -= 1;
      p.gap = this.cfg.deploy.gap;
      p.stats[spawn.barracks ? 'barracks' : 'home']++;
      p.stats.units[type]++;
      this.queue.push({ team, type, lane: spawn.lane, barracks: !!spawn.barracks, t: spawn.barracks ? this.cfg.deploy.barracks : this.cfg.deploy.home });
      return true;
    }
    upgrade(team, lane, to) {
      const t = this.towers[lane], p = this.players[team], c = this.cfg.tower;
      if (this.over || t.owner !== team || t.type !== 'basic' || t.upgrade || p.points < c.upgradeCost) return false;
      p.points -= c.upgradeCost;
      p.stats[to === 'fort' ? 'fort' : 'camp']++;
      if (c.upgradeTime > 0) t.upgrade = { to, t: c.upgradeTime };
      else this.finishUpgrade(t, to);
      return true;
    }
    finishUpgrade(t, to) {
      const hp = this.cfg.tower.hp[to];
      t.hp += hp - t.max;
      t.max = hp;
      t.type = to;
      t.upgrade = null;
      this.emit('built', { team: t.owner, lane: t.lane, to });
    }
    canPlay(team, i) {
      const s = this.players[team].hand[i];
      return !this.over && !!s && s.state === 'held' && !this.active(team, s.card);
    }
    play(team, i) {
      if (!this.canPlay(team, i)) return false;
      const p = this.players[team], s = p.hand[i], c = this.cfg.cards[s.card];
      p.stats.cards++;
      p.stats.held += s.t;
      this.emit('card', { team, card: s.card });
      if (s.card === 'medic') for (const u of this.units) if (u.team === team) u.hp = Math.min(u.max, u.hp + u.max * c.heal);
      if (s.card === 'boulder') {
        const [a, b] = this.cfg.map.bridge;
        this.block[1 - team] = c.block;
        for (const u of this.units) if (u.team !== team && u.lane === MID && u.x >= a && u.x <= b) u.hp -= c.dmg;
        this.emit('boulder', { team });
      }
      if (c.dur) p.hand[i] = { state: 'active', card: s.card, t: c.dur };
      else this.toDiscard(p, i);
      return true;
    }
    drop(team, i) {
      const p = this.players[team];
      if (this.over || p.hand[i]?.state !== 'held') return false;
      p.stats.dropped++;
      this.toDiscard(p, i);
      return true;
    }
    toDiscard(p, i) {
      p.discard.push(p.hand[i].card);
      p.hand[i] = { state: 'empty', t: this.cfg.hand.draw };
    }

    // ---- 每一步 ----
    step(dt) {
      if (this.over) return;
      this.time += dt;
      this.players.forEach((p) => this.stepPlayer(p, dt));
      this.stepRungs(dt);
      this.stepQueue(dt);
      this.block = this.block.map((b) => Math.max(0, b - dt));
      for (const u of this.units) this.updateStealth(u, dt);
      for (const u of this.units) if (u.hp > 0) this.stepUnit(u, dt);
      for (const t of this.towers) this.stepTower(t, dt);
      for (const c of this.castles) this.stepCastle(c, dt);
      this.resolve();
      if (this.time >= this.cfg.time.sudden) for (const c of this.castles) c.hp -= c.max * this.cfg.time.suddenDrain * dt;
      const dead = this.castles.map((c) => c.hp <= 0);
      if (dead[0] || dead[1]) {
        this.over = true;
        this.winner = dead[0] && dead[1] ? 'draw' : dead[0] ? 1 : 0;
        this.castles.forEach((c) => (c.hp = Math.max(0, c.hp)));
      }
    }
    stepPlayer(p, dt) {
      p.gap = Math.max(0, p.gap - dt);
      if (p.points >= this.cfg.points.max) { p.regen = 0; p.stats.capped += dt; }
      else {
        p.regen += dt / this.regenTime();
        if (p.regen >= 1) { p.regen -= 1; p.points++; }
      }
      p.hand.forEach((s, i) => {
        if (s.state === 'held') { s.t += dt; return; }
        s.t -= dt;
        if (s.t > 0) return;
        if (s.state === 'active') this.toDiscard(p, i);
        else {
          if (!p.deck.length) { p.deck = this.shuffle(p.discard); p.discard = []; }
          if (p.deck.length) p.hand[i] = { state: 'held', card: p.deck.pop(), t: 0 };
        }
      });
    }
    stepQueue(dt) {
      this.queue = this.queue.filter((q) => {
        if (q.barracks) {
          const t = this.towers[q.lane];
          if (t.owner !== q.team || t.type !== 'barracks') { // 兵營被拆：退回點數
            this.players[q.team].points = Math.min(this.cfg.points.max, this.players[q.team].points + 1);
            return false;
          }
          if (this.suppressed(q.team, q.lane)) return true;
          if (this.active(q.team, 'muster')) q.t = 0;
        }
        q.t -= dt;
        if (q.t > 0) return true;
        this.spawn(q);
        return false;
      });
    }
    spawn({ team, type, lane, barracks }) {
      const d = this.dir(team), c = this.cfg.units[type];
      const max = c.hp * (this.active(team, 'muster') ? this.cfg.cards.muster.mult : 1);
      const u = {
        id: this.nextId++, team, type, lane, x: barracks ? this.towers[lane].x + d : (team ? this.cfg.map.length - 1 : 1),
        y: this.cfg.map.laneY[lane], hp: max, max, cd: 0, facing: d, reveal: 0, stealth: false, rung: null, from: null, to: null, lastRung: null, wild: false, cover: false, stabbed: new Set(),
      };
      this.units.push(u);
      this.updateStealth(u, 0);
      return u;
    }

    updateStealth(u, dt) {
      if (u.type !== 'assassin') return;
      u.reveal = Math.max(0, u.reveal - dt);
      if (u.lane === FOREST && u.reveal <= 0) u.wild = u.cover = true; // 離開森林後，隱形維持到第一次出手
      const t = this.towers[u.lane]; // 走在小路上時沒有塔
      const seen = !!t && t.owner === 1 - u.team && Math.abs(t.x - u.x) <= this.cfg.tower.detect;
      u.stealth = u.reveal <= 0 && !seen && (u.cover || this.active(u.team, 'night'));
    }
    foes(u) { return this.units.filter((e) => e.team !== u.team && e.hp > 0 && !e.stealth); }
    nearest(list, o) { const k = (e) => Math.hypot(e.x - o.x, o.y === undefined ? 0 : e.y - o.y); return list.reduce((b, e) => (!b || k(e) < k(b) ? e : b), null); }

    pickTarget(u) {
      const range = this.cfg.units[u.type].range, foes = this.foes(u);
      const near = foes.filter((e) => e.lane === u.lane && this.dist(e, u) <= range);
      if (u.type === 'assassin') return this.nearest(near.filter((e) => e.type === 'bow'), u) || this.nearest(near, u);
      if (near.length) return this.nearest(near, u);
      if (u.type === 'bow' && u.lane === HIGH) { // 高地側射中路
        return this.nearest(foes.filter((e) => e.lane === MID && Math.hypot(e.x - u.x, e.y - u.y) <= range), u);
      }
      return null;
    }
    prey(u) {
      const near = this.foes(u).filter((e) => e.lane === u.lane && this.dist(e, u) <= this.cfg.units.assassin.hunt);
      return this.nearest(near.filter((e) => e.type === 'bow'), u) || this.nearest(near, u);
    }

    stepUnit(u, dt) {
      const c = this.cfg.units[u.type], d = this.dir(u.team), L = this.cfg.map;
      u.cd = Math.max(0, u.cd - dt);
      const step = c.speed * dt * (this.active(u.team, 'march') ? this.cfg.cards.march.mult : 1);

      const heading = u.rung === null ? d : Math.sign(L.laneY[u.to] - L.laneY[u.from]);
      if (u.type === 'assassin' && (u.stealth || u.wild)) {
        const prey = this.prey(u);
        if (prey) {
          const behind = this.pos(prey) - prey.facing, near = this.dist(u, prey) <= c.range;
          const ready = u.stealth && u.rung === null ? Math.abs(u.x - behind) < 0.3 : near;
          if (ready) this.attackUnit(u, prey);
          else this.move(u, Math.sign((u.stealth ? behind : this.pos(prey)) - this.pos(u)), step);
          return;
        }
      }
      const target = this.pickTarget(u);
      if (target) return this.attackUnit(u, target);

      if (u.rung === null) {
        const t = this.towers[u.lane], other = 1 - u.team;
        const passed = (u.x - t.x) * d > 1;
        if (!passed && t.owner === other && u.type !== 'assassin' && Math.abs(t.x - u.x) <= c.range) return this.attackBuilding(u, t, 'tower');
        if (!passed && t.owner === null && Math.abs(t.x - u.x) <= 1) {
          const claimer = this.units.find((e) => e.id === t.claim[u.team] && e.hp > 0 && e.lane === u.lane && Math.abs(e.x - t.x) <= 1);
          if (!claimer) t.claim[u.team] = u.id;
          if (t.claim[u.team] === u.id) return; // 一隻留下佔領，其餘繼續前進
        }
        const castle = this.castles[other];
        if (Math.abs(castle.x - u.x) <= c.range) return this.attackBuilding(u, castle, 'castle');
      }
      // 弩手跟在同一條路的盾兵後面
      if (u.type === 'bow' && this.units.some((a) => {
        const lead = (this.pos(a) - this.pos(u)) * heading;
        return a.team === u.team && a.type === 'shield' && a.hp > 0 && a.lane === u.lane && lead > 0 && lead < 1.5;
      })) return;
      this.move(u, heading, step);
    }
    move(u, dir, step) {
      const L = this.cfg.map, d = this.dir(u.team);
      u.facing = dir || u.facing;
      if (u.rung !== null) { // 走在小路上：一定走完，不受路口關閉影響
        const a = L.laneY[u.from], b = L.laneY[u.to];
        u.y = Math.min(Math.max(a, b), Math.max(Math.min(a, b), u.y + dir * step));
        if (u.y === b) Object.assign(u, { lane: u.to, rung: null, facing: d });
        return;
      }
      const next = Math.min(L.length, Math.max(0, u.x + dir * step));
      const [a, b] = L.bridge;
      if (u.lane === MID && this.block[u.team] > 0 && next >= a && next <= b) return;
      if (dir === d) { // 前進時遇到開著的路口就轉彎；同一條小路不會走第二次
        const g = this.rungs.find((k) => k.open && k.id !== u.lastRung && k.lanes.includes(u.lane) && (k.x - u.x) * d > 0 && (next - k.x) * d >= 0);
        if (g) {
          const to = g.lanes[0] === u.lane ? g.lanes[1] : g.lanes[0];
          Object.assign(u, { x: g.x, from: u.lane, to, rung: g.id, lastRung: g.id, lane: `r${g.id}`, facing: Math.sign(L.laneY[to] - L.laneY[u.lane]) });
          return;
        }
      }
      u.x = next;
    }
    cooldown(u) { return u.type === 'bow' && this.active(u.team, 'volley') ? 1 / this.cfg.cards.volley.mult : 1; }
    attackUnit(u, e) {
      if (e.lane === u.lane && this.dist(e, u) > 0) u.facing = Math.sign(this.pos(e) - this.pos(u));
      if (u.cd > 0) return;
      const c = this.cfg.units[u.type];
      let dmg = c.dmg;
      if (u.type === 'assassin') {
        if ((this.pos(u) - this.pos(e)) * e.facing < 0 && !u.stabbed.has(e.id)) { dmg = c.backstab; this.emit('stab', { x: e.x, y: e.y }); }
        u.stabbed.add(e.id);
        u.reveal = c.reveal;
        u.cover = false;
      }
      u.cd = this.cooldown(u);
      this.hitUnit(e, dmg, c.ranged ? u : null, u);
      if (c.ranged) this.emit('shot', { team: u.team, x: u.x, y: u.y, tx: e.x, ty: e.y });
    }
    attackBuilding(u, b, kind) {
      if (b.x !== u.x) u.facing = Math.sign(b.x - u.x);
      if (u.cd > 0) return;
      const c = this.cfg.units[u.type];
      u.cd = this.cooldown(u);
      if (u.type === 'assassin') u.reveal = c.reveal;
      this.hits.push({ kind, target: b, dmg: c.dmg });
      if (c.ranged) this.emit('shot', { team: u.team, x: u.x, y: u.y, tx: b.x, ty: u.y });
    }
    // ranged：遠程來源（有 x、lane）；同路正面才會被盾牌擋下
    hitUnit(e, dmg, ranged, by = null) {
      if (e.type === 'shield') {
        if (ranged && ranged.lane === e.lane && (this.pos(ranged) - this.pos(e)) * e.facing >= 0) dmg *= 1 - this.cfg.units.shield.frontBlock;
        if (this.active(e.team, 'wall')) dmg *= this.cfg.cards.wall.mult;
      }
      this.hits.push({ kind: 'unit', target: e, dmg, by });
    }

    stepTower(t, dt) {
      const c = this.cfg.tower;
      t.lock = Math.max(0, t.lock - dt);
      if (t.owner === null) return this.stepCapture(t, dt);
      if (t.upgrade) {
        t.upgrade.t -= dt;
        if (t.upgrade.t <= 0) this.finishUpgrade(t, t.upgrade.to);
        return;
      }
      if (t.type === 'barracks') return;
      t.cd = Math.max(0, t.cd - dt);
      t.oilCd = Math.max(0, t.oilCd - dt);
      const near = this.units.filter((u) => u.team !== t.owner && u.hp > 0 && !u.stealth && u.lane === t.lane && Math.abs(u.x - t.x) <= c.range);
      if (t.cd <= 0 && near.length) {
        const e = this.nearest(near, t);
        t.cd = 1;
        this.hitUnit(e, c.dmg, t);
        this.emit('shot', { team: t.owner, x: t.x, y: this.cfg.map.laneY[t.lane] - 1, tx: e.x, ty: e.y });
      }
      const oiled = near.filter((u) => Math.abs(u.x - t.x) <= c.oil.radius);
      if (t.type === 'fort' && t.oilCd <= 0 && oiled.length) {
        t.oilCd = c.oil.every;
        oiled.forEach((u) => this.hitUnit(u, c.oil.dmg, null));
        this.emit('oil', { lane: t.lane, x: t.x });
      }
    }
    stepCapture(t, dt) {
      const c = this.cfg.tower;
      const at = (team) => this.units.find((u) => u.id === t.claim[team] && u.hp > 0 && u.lane === t.lane && Math.abs(u.x - t.x) <= 1);
      const who = [at(0), at(1)];
      if (!who[0] && !who[1]) { t.cap = 0; t.capTeam = null; return; }
      if (t.lock > 0 || (who[0] && who[1])) return;
      const team = who[0] ? 0 : 1;
      if (t.capTeam !== team) { t.capTeam = team; t.cap = 0; }
      if (this.units.some((u) => u.team !== team && u.hp > 0 && !u.stealth && u.lane === t.lane && Math.abs(u.x - t.x) <= c.contest)) return;
      t.cap += dt;
      if (t.cap < c.capture) return;
      Object.assign(t, { owner: team, type: 'basic', hp: c.hp.basic, max: c.hp.basic, cap: 0, capTeam: null, claim: [null, null], cd: 0, oilCd: 0 });
      this.players[team].stats.captured++;
      this.emit('capture', { team, lane: t.lane });
    }
    stepCastle(c, dt) {
      c.cd = Math.max(0, c.cd - dt);
      if (c.cd > 0) return;
      const e = this.nearest(this.units.filter((u) => u.team !== c.team && u.hp > 0 && !u.stealth && Math.abs(u.x - c.x) <= this.cfg.castle.range), c);
      if (!e) return;
      c.cd = 1;
      this.hitUnit(e, this.cfg.castle.dmg, { x: c.x, lane: e.lane });
      this.emit('shot', { team: c.team, x: c.x, y: 0, tx: e.x, ty: e.y });
    }
    // 同一步的傷害一起結算，避免先手優勢
    resolve() {
      for (const h of this.hits) {
        const mult = h.kind === 'tower' && h.target.owner !== null && this.active(h.target.owner, 'repair') ? this.cfg.cards.repair.mult : 1;
        const alive = h.target.hp > 0;
        h.target.hp -= h.dmg * mult;
        if (alive && h.target.hp <= 0 && h.by?.type === 'assassin') { h.by.reveal = 0; h.by.cover = h.by.wild; } // 得手後立刻重新隱形
      }
      this.hits = [];
      for (const u of this.units) if (u.hp <= 0) this.emit('death', { x: u.x, y: u.y, team: u.team });
      this.units = this.units.filter((u) => u.hp > 0);
      for (const t of this.towers) {
        if (t.owner === null || t.hp > 0) continue;
        this.emit('fall', { team: t.owner, lane: t.lane });
        Object.assign(t, { owner: null, type: 'neutral', hp: 0, max: 0, upgrade: null, lock: this.cfg.tower.lock, cap: 0, capTeam: null, claim: [null, null] });
      }
    }
  }
  BF.Sim = Sim;
  BF.rng = rng;
  if (typeof module !== 'undefined') module.exports = BF;
})(globalThis);
