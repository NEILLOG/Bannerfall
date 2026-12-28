// 純規則模擬：不碰畫面。team 0 = 我方（守左邊主堡），1 = 敵軍（從右邊進場）。
(function (root) {
  const BF = (root.BF = root.BF || {});
  const HIGH = 0, MID = 1;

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
    constructor(cfg = BF.CONFIG, seed = Date.now(), level = 'normal') {
      Object.assign(this, { cfg, rand: rng(seed), foeMult: cfg.level[level], time: 0, over: false, won: false, units: [], nextId: 1, queue: [], events: [], hits: [], shells: [] });
      this.castle = { x: 0, hp: cfg.castle.hp, max: cfg.castle.hp, cd: 0 };
      this.gates = cfg.map.gates.map((g, id) => ({ ...g, id, dir: 0, type: null, hp: cfg.gate.hp, max: cfg.gate.hp, broken: false, cd: 0, turn: false }));
      this.sites = cfg.map.sites.map((s, id) => ({ ...s, id, type: null, hp: 0, max: 0, cd: 0, hold: 0 }));
      this.flags = [0, 0, 0].map(() => cfg.map.flag); // 每路集結旗的 x 座標
      this.paths = this.gates.flatMap((g) => g.dirs.filter((d) => d).map((d) => ({ x: g.x, lanes: [g.lane, g.lane + d].sort() }))); // 連接兩路的小路
      this.wave = 0; // 目前（或下一波）的索引
      this.phase = 'prep'; // prep 備戰 / fight 交戰 / reward 選牌
      this.timer = cfg.wave.first;
      this.incoming = [];
      this.offers = [];
      this.points = cfg.points.start; this.regen = 0;
      const deck = [];
      for (const [id, c] of Object.entries(cfg.cards)) for (let i = 0; i < c.count; i++) deck.push(id);
      this.deck = this.shuffle(deck); this.discard = [];
      this.hand = Array.from({ length: cfg.hand.size }, () => ({ state: 'held', card: this.deck.pop(), t: 0 }));
      this.stats = { units: { shield: 0, spear: 0, bow: 0, assassin: 0 }, lost: 0, kills: 0, turned: 0, broken: 0, flips: 0, built: 0, razed: 0, crewed: 0, moves: 0, cards: 0, capped: 0 };
    }
    shuffle(a) {
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
      return a;
    }
    emit(type, data) { this.events.push({ type, ...data }); }
    active(card) { return this.hand.some((s) => s.state === 'active' && s.card === card); }
    get foes() { return this.units.filter((u) => u.team === 1); }
    get army() { return this.units.filter((u) => u.team === 0); }
    spec(u) { return u.team ? this.cfg.foes[u.type] : this.cfg.units[u.type]; }

    // ---- 敵軍路線 ----
    turns(g, lane) { return g.dir !== 0 && !g.broken && lane === g.lane; }
    // 敵人從 lane 進場後會走的路；分流閘會分岔，所以回傳線段與所有終點
    trace(lane, x = this.cfg.map.length) {
      const segs = [], ends = new Set();
      const go = (cur, at) => {
        const g = this.gates.filter((k) => k.x < at && this.turns(k, cur)).sort((a, b) => b.x - a.x)[0];
        if (!g) { segs.push([at, cur, 0, cur]); ends.add(cur); return; }
        const to = cur + g.dir;
        segs.push([at, cur, g.x, cur], [g.x, cur, g.x, to]);
        go(to, g.x);
        if (g.type === 'split') go(cur, g.x);
      };
      go(lane, x);
      return { segs, ends: [...ends].sort() };
    }
    waveInfo(i = this.wave) {
      const byCode = Object.fromEntries(Object.entries(this.cfg.foes).map(([k, f]) => [f.code, k]));
      return (this.cfg.waves[i] || ['', '', '']).map((s) => [...s].map((c) => byCode[c]));
    }

    // ---- 玩家指令 ----
    count() { return this.army.length + this.queue.length; }
    // 旗下的兵（不含進駐中的，也不含召喚來的刺客）；onFlag 含排隊中的新兵
    squad(lane) { return this.army.filter((u) => u.home === lane && u.post === null && u.type !== 'assassin'); }
    onFlag(lane) { return this.squad(lane).length + this.queue.filter((q) => q.lane === lane).length; }
    room(lane) { return Math.max(0, this.cfg.army.flagCap - this.onFlag(lane)); }
    crew(id, type = null) { return this.army.filter((u) => u.post === id && (!type || u.type === type)); } // 含正在走過去的
    manned(id, type = null) { return this.crew(id, type).filter((u) => u.inside); }
    // 回傳不能進駐的原因；可以時回傳 null
    crewBlock(u, id) {
      const s = this.sites[id], t = s.type && this.cfg.site.types[s.type];
      if (!t) return '這裡還沒有建築';
      if (!t.crew) return `${t.name}不能進駐`;
      if (!t.crew[u.type]) return '刺客不能進駐';
      if (u.post !== id && this.crew(id).length >= this.cfg.site.slots) return `${t.name}已滿`;
      return null;
    }
    station(u, id) {
      if (this.over || this.crewBlock(u, id)) return false;
      if (u.post === id) return true;
      Object.assign(u, { post: id, home: this.sites[id].lane, inside: false }); this.stats.crewed++;
      return true;
    }
    recall(u, lane) { // 讓一隻兵回到某一路的旗下
      if (this.over) return false;
      if (u.post === null && u.home === lane) return true;
      if (u.type !== 'assassin' && !this.room(lane)) return false;
      Object.assign(u, { post: null, home: lane, inside: false });
      return true;
    }
    // site：從哪個哨站出兵；不給就是主堡
    deploy(type, lane, site = null) {
      if (this.cfg.units[type].special) return false;
      if (this.over || this.phase === 'reward' || this.points < 1 || (site !== null && !this.postReady(site)) || this.count() >= this.cfg.army.cap || !this.room(lane)) return false;
      this.points--; this.stats.units[type]++;
      const last = this.queue.filter((q) => q.lane === lane).reduce((m, q) => Math.max(m, q.t), 0);
      this.queue.push({ type, lane, site, t: last + this.cfg.army.gap });
      return true;
    }
    setFlag(lane, x) {
      const [a, b] = this.cfg.map.flagRange, v = Math.min(b, Math.max(a, x));
      if (this.flags[lane] !== v) { this.flags[lane] = v; this.stats.moves++; }
    }
    transfer(from, to) { // 把旗下的兵調到另一路，沿小路走過去；目的地滿了就只調得下的數量
      if (from === to) return 0;
      const scouts = this.army.filter((u) => u.home === from && u.type === 'assassin');
      const list = [...this.squad(from).slice(0, this.room(to)), ...scouts];
      list.forEach((u) => (u.home = to));
      return list.length;
    }
    setGate(id, dir) {
      const g = this.gates[id];
      if (this.over || g.broken || g.cd > 0 || g.dir === dir || !g.dirs.includes(dir)) return false;
      g.dir = dir; g.cd = this.cfg.gate.cooldown; this.stats.flips++;
      return true;
    }
    upgradeGate(id, type) {
      const g = this.gates[id], c = this.cfg.gate;
      if (this.over || g.type || g.broken || this.points < c.cost) return false;
      this.points -= c.cost; g.type = type; this.stats.built++;
      if (type === 'iron') { g.max *= c.types.iron.mult; g.hp *= c.types.iron.mult; }
      return true;
    }
    threat(lanes, x, r) { return this.units.some((u) => u.team === 1 && lanes.includes(u.lane) && Math.abs(u.x - x) <= r); }
    guarded(lanes, x, r) { return this.units.some((u) => u.team === 0 && lanes.includes(u.lane) && Math.abs(u.x - x) <= r); }
    // 回傳不能蓋的原因；可以蓋時回傳 null
    siteBlock(id) {
      const s = this.sites[id], c = this.cfg.site;
      if (s.type) return '已經有建築';
      if (this.threat([s.lane], s.x, c.danger)) return '附近有敵人';
      if (!this.guarded([s.lane], s.x, c.reach)) return '要先派兵駐紮到這裡';
      if (this.points < c.cost) return '點數不足';
      return null;
    }
    build(id, type) {
      if (this.over || this.siteBlock(id)) return false;
      this.points -= this.cfg.site.cost; this.stats.built++;
      const hp = this.cfg.site.types[type].hp;
      Object.assign(this.sites[id], { type, hp, max: hp, cd: 0, hold: 0 });
      return true;
    }
    canPlay(i) { const s = this.hand[i]; return !this.over && this.phase !== 'reward' && s?.state === 'held' && !this.active(s.card); }
    play(i) {
      if (!this.canPlay(i)) return false;
      const id = this.hand[i].card, c = this.cfg.cards[id];
      this.stats.cards++; this.emit('card', { card: id });
      if (id === 'medic') this.army.forEach((u) => (u.hp = Math.min(u.max, u.hp + u.max * c.heal)));
      if (id === 'muster') this.points = Math.min(this.cfg.points.max, this.points + c.points);
      if (id === 'squad') { // 召喚不受兵力上限限制
        const lane = this.busiest(); this.stats.units.assassin += c.units;
        for (let k = 0; k < c.units; k++) this.unit(0, 'assassin', lane, 0.5 + k * 0.6, this.cfg.units.assassin.hp);
        this.emit('squad', { lane });
      }
      if (id === 'boulder') this.foes.forEach((u) => { if (u.lane === MID && u.x >= c.zone[0] && u.x <= c.zone[1]) u.hp -= c.dmg; });
      if (id === 'fire') this.foes.forEach((u) => { if (u.x <= c.reach) u.hp -= c.dmg; });
      if (id === 'mend') this.gates.forEach((g) => this.mendGate(g, g.max * c.part));
      if (c.dur) this.hand[i] = { state: 'active', card: id, t: c.dur }; else this.toDiscard(i);
      return true;
    }
    drop(i) { if (this.over || this.hand[i]?.state !== 'held') return false; this.toDiscard(i); return true; }
    toDiscard(i) { this.discard.push(this.hand[i].card); this.hand[i] = { state: 'empty', t: this.cfg.hand.draw }; }
    // 敵人最多的一路：先看場上，場上沒敵人就看下一波會走到哪裡
    busiest() {
      const n = [0, 0, 0], foes = this.foes;
      if (foes.length) foes.forEach((u) => n[u.rung === null ? u.lane : u.to]++);
      else if (this.incoming.length) this.incoming.forEach((q) => this.trace(q.lane).ends.forEach((l) => n[l]++));
      else this.waveInfo().forEach((list, lane) => this.trace(lane).ends.forEach((l) => (n[l] += list.length)));
      return n.indexOf(Math.max(...n));
    }
    startWave() { if (this.phase === 'prep') this.timer = 0; }
    pick(i) { // 選牌加入卡池，會是下一張抽到的牌；i 不存在就是不拿
      if (this.phase !== 'reward') return false;
      if (this.offers[i]) this.deck.push(this.offers[i]);
      this.offers = []; this.phase = 'prep'; this.timer = this.cfg.wave.prep;
      return true;
    }

    // ---- 每一步 ----
    step(dt) {
      if (this.over || this.phase === 'reward') return;
      this.time += dt;
      this.stepEconomy(dt); this.stepWave(dt); this.stepQueue(dt);
      for (const g of this.gates) this.stepGate(g, dt);
      for (const u of this.units) if (u.hp > 0) (u.team ? this.stepFoe(u, dt) : this.stepSoldier(u, dt));
      for (const s of this.sites) if (s.type) this.stepSite(s, dt);
      this.stepShells(dt);
      this.stepCastle(dt);
      this.resolve();
      if (this.castle.hp <= 0) { this.castle.hp = 0; this.over = true; return; }
      if (this.phase === 'fight' && !this.incoming.length && !this.foes.length) this.endWave();
    }
    stepEconomy(dt) {
      const p = this.cfg.points;
      if (this.points >= p.max) { this.regen = 0; this.stats.capped += dt; }
      else if ((this.regen += dt / p.regen) >= 1) { this.regen -= 1; this.points++; }
      this.hand.forEach((s, i) => {
        if (s.state === 'held') return;
        if ((s.t -= dt) > 0) return;
        if (s.state === 'active') return this.toDiscard(i);
        if (!this.deck.length) { this.deck = this.shuffle(this.discard); this.discard = []; }
        if (this.deck.length) this.hand[i] = { state: 'held', card: this.deck.pop(), t: 0 };
      });
    }
    stepWave(dt) {
      if (this.phase === 'prep' && (this.timer -= dt) <= 0) {
        this.phase = 'fight';
        this.waveInfo().forEach((list, lane) => list.forEach((type, i) => this.incoming.push({ type, lane, t: i * this.cfg.wave.gap })));
        this.emit('wave', { n: this.wave + 1 });
      }
      this.incoming = this.incoming.filter((q) => { if ((q.t -= dt) > 0) return true; this.spawnFoe(q.type, q.lane); return false; });
    }
    endWave() {
      this.wave++;
      this.points = Math.min(this.cfg.points.max, this.points + this.cfg.points.waveBonus);
      if (this.wave >= this.cfg.waves.length) { this.over = this.won = true; return; }
      this.phase = 'reward';
      this.offers = this.shuffle(Object.keys(this.cfg.cards)).slice(0, 3);
    }
    unit(team, type, lane, x, hp) {
      const u = { id: this.nextId++, team, type, lane, home: lane, x, y: this.cfg.map.laneY[lane], hp, max: hp, cd: 0, facing: team ? -1 : 1, rung: null, to: null, post: null, inside: false, spiked: new Set(), reveal: 0, stealth: !team && type === 'assassin', stabbed: new Set() };
      this.units.push(u);
      return u;
    }
    spawnFoe(type, lane) { return this.unit(1, type, lane, this.cfg.map.length, this.cfg.foes[type].hp * this.foeMult); }
    postReady(id) { const s = this.sites[id]; return s?.type === 'post' && !this.threat([s.lane], s.x, 4); } // 敵人貼近時不能出兵
    spawnPoint(site) { return site !== null && this.postReady(site) ? this.sites[site].x : 0.5; } // 哨站出事時改從主堡出發
    stepQueue(dt) {
      this.queue = this.queue.filter((q) => { if ((q.t -= dt) > 0) return true; this.unit(0, q.type, q.lane, this.spawnPoint(q.site), this.cfg.units[q.type].hp); return false; });
    }

    // ---- 關口 ----
    wearGate(g, n) {
      if (g.broken || this.active('masonry')) return;
      g.hp -= n;
      if (g.hp > 0) return;
      g.hp = 0; g.broken = true; this.stats.broken++; this.emit('broken', { name: g.name });
    }
    mendGate(g, n) {
      g.hp = Math.min(g.max, g.hp + n);
      if (g.broken && g.hp >= g.max / 2) { g.broken = false; this.emit('mended', { name: g.name }); }
    }
    mending(g) { // 關口所在的路和小路通往的路，都算在附近
      const c = this.cfg.gate, lanes = g.dirs.map((d) => g.lane + d);
      return g.hp < g.max && this.guarded(lanes, g.x, c.reach) && !this.units.some((u) => u.team === 1 && (lanes.includes(u.lane) || u.rung === g.x) && Math.abs(u.x - g.x) <= c.danger);
    }
    stepGate(g, dt) {
      g.cd = Math.max(0, g.cd - dt);
      if (this.mending(g)) this.mendGate(g, this.cfg.gate.repair * dt);
    }

    // ---- 戰鬥 ----
    pos(o) { return o.rung === null || o.rung === undefined ? o.x : o.y; }
    dist(a, b) { return a.lane === b.lane ? Math.abs(this.pos(a) - this.pos(b)) : Math.hypot(a.x - b.x, a.y - b.y); }
    nearest(list, o) { return list.reduce((b, e) => (!b || this.dist(e, o) < this.dist(b, o) ? e : b), null); }
    enemies(u) { return this.units.filter((e) => e.team !== u.team && e.hp > 0 && !e.stealth && !e.inside); }
    // 遠程可以打小路上的敵人；高地還能側射中路
    canHit(u, e) {
      const c = this.spec(u);
      if (this.dist(u, e) > c.range) return false;
      return e.lane === u.lane || (!!c.ranged && (e.rung !== null || (u.lane === HIGH && e.lane === MID)));
    }
    target(u) {
      const list = this.enemies(u).filter((e) => this.canHit(u, e)), same = list.filter((e) => e.lane === u.lane);
      return this.nearest(same.length ? same : list, u);
    }
    near(kind, u) { return this.sites.find((s) => s.type === kind && s.lane === u.lane && Math.abs(s.x - u.x) <= this.cfg.site.types[kind].range); }
    power(u) {
      if (u.team) return this.foeMult;
      return this.active('fury') ? this.cfg.cards.fury.mult : 1;
    }
    face(u, e) { if (e.lane === u.lane && this.dist(u, e) > 0) u.facing = Math.sign(this.pos(e) - this.pos(u)); }
    strike(u, e) {
      this.face(u, e);
      if (u.cd > 0) return;
      const c = this.spec(u);
      let dmg = c.dmg;
      if (c.bonus?.includes(e.type)) dmg *= c.mult;
      if (!u.team && u.type === 'assassin') {
        if ((this.pos(u) - this.pos(e)) * e.facing < 0 && !u.stabbed.has(e.id)) { dmg = c.backstab; this.emit('stab', { x: e.x, y: e.y }); }
        u.stabbed.add(e.id); u.reveal = c.reveal; u.stealth = false;
      }
      if (u.team) u.cd = 1; else this.reload(u);
      this.hurt(e, dmg * this.power(u), c.ranged ? u : null, u);
      if (c.ranged) this.emit('shot', { team: u.team, x: u.x, y: u.y, tx: e.x, ty: e.y });
    }
    // from：遠程來源；同一條路的正面才會被盾牌擋下
    hurt(e, dmg, from, by = null) {
      const block = this.spec(e).frontBlock;
      if (block && from && from.lane === e.lane && (this.pos(from) - this.pos(e)) * e.facing >= 0) dmg *= 1 - block;
      if (!e.team && e.type === 'shield' && this.active('wall')) dmg *= this.cfg.cards.wall.mult;
      this.hits.push({ e, dmg, by });
    }

    stepSoldier(u, dt) {
      const c = this.spec(u), A = this.cfg.army;
      u.cd = Math.max(0, u.cd - dt);
      u.reveal = Math.max(0, u.reveal - dt);
      if (u.type === 'assassin') u.stealth = u.reveal <= 0;
      if (u.x <= 6) u.hp = Math.min(u.max, u.hp + A.homeHeal * dt);
      const step = c.speed * dt * (this.active('march') ? this.cfg.cards.march.mult : 1);

      if (u.rung !== null) return this.walkRung(u, step);
      if (u.home !== u.lane) return this.changeLane(u, step); // 調路或撤退時不戀戰
      if (u.post !== null) {
        const s = this.sites[u.post];
        if (u.inside) return this.fightInside(u, s);
        this.walk(u, s.x, step);
        if (u.x === s.x) { u.inside = true; this.emit('crewed', { site: s.id, unit: u.type }); }
        return;
      }
      const flag = this.flags[u.lane];
      const slot = Math.max(0.5, flag + { shield: 0.5, spear: -0.4, assassin: -0.4, bow: -1.4 }[u.type] - (u.id % 3) * 0.4);
      if (u.x - flag > A.leash + 1.5 && u.type !== 'assassin') return this.walk(u, slot, step);

      if (u.type === 'assassin') {
        const list = this.enemies(u).filter((e) => e.lane === u.lane && Math.abs(e.x - flag) <= c.hunt);
        const prey = this.nearest(list.filter((e) => this.spec(e).ranged || this.spec(e).siege || this.spec(e).lob), u) || this.nearest(list, u);
        if (!prey) return this.walk(u, slot, step);
        const behind = prey.x - prey.facing;
        if (u.stealth ? Math.abs(u.x - behind) < 0.3 : this.dist(u, prey) <= c.range) return this.strike(u, prey);
        return this.walk(u, u.stealth ? behind : prey.x, step);
      }
      const t = this.target(u);
      if (t) return this.strike(u, t);
      const chase = this.nearest(this.enemies(u).filter((e) => e.lane === u.lane && Math.abs(e.x - flag) <= A.leash), u);
      this.walk(u, chase ? chase.x : slot, step);
    }
    reload(u, sec = 1) { u.cd = sec / (u.type === 'bow' && this.active('volley') ? this.cfg.cards.volley.mult : 1); }
    // 進駐中的兵：同一種兵在不同建築裡有不同打法（盾兵的效果寫在 hitSite、taunt 與 stepFoe）
    fightInside(u, s) {
      if (u.cd > 0 || u.type === 'shield') return;
      const c = this.spec(u), t = this.cfg.site.types[s.type], foes = this.enemies(u), power = this.power(u);
      if (s.type === 'arrow' && u.type === 'spear') {
        const list = foes.filter((e) => e.lane === s.lane && Math.abs(e.x - s.x) <= t.spear.range);
        if (!list.length) return;
        const dir = Math.sign(this.nearest(list, u).x - s.x) || 1, line = list.filter((e) => (e.x - s.x) * dir >= 0);
        line.forEach((e) => this.hurt(e, t.spear.dmg * (c.bonus.includes(e.type) ? c.mult : 1) * power, null, u));
        this.reload(u, t.spear.cd); this.emit('javelin', { x: s.x, y: u.y, tx: s.x + dir * t.spear.range, ty: u.y });
      } else if (s.type === 'arrow') {
        const e = this.nearest(foes.filter((k) => Math.hypot(k.x - s.x, k.y - u.y) <= t.bow.range), u);
        if (e) this.shotFrom(u, e, c.dmg * power);
      } else if (u.type === 'bow') {
        const e = this.target(u);
        if (e) this.shotFrom(u, e, c.dmg * power * (this.near('spikes', e) ? t.bow : 1));
      }
    }
    shotFrom(u, e, dmg) { this.reload(u); this.hurt(e, dmg, u, u); this.emit('shot', { team: 0, x: u.x, y: u.y - 1, tx: e.x, ty: e.y }); }
    walk(u, x, step) {
      const d = x - u.x;
      if (Math.abs(d) <= step) { u.x = x; if (!u.team) u.facing = 1; return; }
      u.facing = Math.sign(d); u.x += u.facing * step;
    }
    changeLane(u, step) {
      const next = u.lane + Math.sign(u.home - u.lane);
      const g = this.paths.filter((k) => k.lanes.includes(u.lane) && k.lanes.includes(next)).sort((a, b) => Math.abs(a.x - u.x) - Math.abs(b.x - u.x))[0];
      if (Math.abs(g.x - u.x) > step) return this.walk(u, g.x, step);
      this.enterRung(u, g, next);
    }
    enterRung(u, g, to) { Object.assign(u, { x: g.x, rung: g.x, to, lane: `r${g.x}:${Math.min(u.lane, to)}`, facing: Math.sign(this.cfg.map.laneY[to] - u.y) }); }
    walkRung(u, step) {
      const y = this.cfg.map.laneY[u.to], d = y - u.y;
      if (Math.abs(d) > step) { u.facing = Math.sign(d); u.y += u.facing * step; return; }
      Object.assign(u, { y, lane: u.to, rung: null, to: null, facing: u.team ? -1 : 1 });
    }

    stepFoe(u, dt) {
      const c = this.spec(u);
      u.cd = Math.max(0, u.cd - dt);
      if (c.lob && this.lob(u, c)) return;
      const bait = !c.straight && !c.siege && !c.lob && u.rung === null && this.sites.find((s) => s.type === 'arrow' && s.lane === u.lane && u.x >= s.x - 0.5 && u.x - s.x <= c.range && this.manned(s.id, 'shield').length);
      if (bait) return this.smash(u, () => this.hitSite(bait, c.dmg), bait.x); // 盾兵守的箭塔會吸引攻擊
      const t = c.siege || c.lob ? null : this.target(u);
      if (t) return this.strike(u, t);
      const step = c.speed * dt * this.slow(u);
      u.facing = -1;
      if (u.rung !== null) return this.walkRung(u, step);

      const site = c.siege && this.sites.find((s) => s.type && s.lane === u.lane && u.x >= s.x - 0.5 && u.x - s.x <= c.range);
      if (site) return this.smash(u, () => this.hitSite(site, c.dmg), site.x); // 只有攻城槌會主動拆建築
      if (u.x <= c.range) return this.smash(u, () => { this.castle.hp -= c.dmg; }, 0);

      const spikes = this.sites.find((s) => s.type === 'spikes' && s.lane === u.lane && u.x > s.x && u.x - step <= s.x);
      if (spikes && this.bump(u, spikes)) return;
      const g = this.gates.find((k) => k.lane === u.lane && u.x > k.x && u.x - step <= k.x);
      if (g) {
        if (this.active('seal')) return;
        if (!c.straight && this.turns(g, u.lane)) {
          if (c.siege) return this.smash(u, () => this.wearGate(g, c.gateDmg), g.x); // 攻城槌不轉彎，直接拆
          g.turn = !g.turn;
          if (g.type !== 'split' || g.turn) {
            if (g.type === 'trap') this.hits.push({ e: u, dmg: this.cfg.gate.types.trap.dmg, by: null });
            this.stats.turned++;
            if (this.active('ambush')) this.hits.push({ e: u, dmg: this.cfg.cards.ambush.dmg, by: null });
            this.enterRung(u, g, u.lane + g.dir);
            this.wearGate(g, c.wear);
            return;
          }
        }
      }
      u.x -= step;
    }
    slow(u) {
      const s = u.rung === null && this.near('spikes', u), c = this.cfg.site.types.spikes;
      return !s ? 1 : this.manned(s.id).length ? c.manned : c.slow;
    }
    bump(u, s) { // 敵人撞上拒馬；回傳 true 代表被擋住
      const c = this.cfg.site.types.spikes, spears = this.manned(s.id, 'spear').length, shields = this.manned(s.id, 'shield').length;
      if (!u.spiked.has(s.id)) {
        u.spiked.add(s.id);
        if (spears) { this.hits.push({ e: u, dmg: c.spear * spears, by: null }); this.emit('spiked', { x: u.x, y: u.y }); }
      }
      if (s.hold <= 0 && s.cd <= 0 && shields) { s.hold = c.hold * shields; s.cd = s.hold + c.recharge; }
      return s.hold > 0;
    }
    hitSite(s, dmg) {
      if (this.active('masonry')) return;
      s.hp -= dmg * (s.type === 'arrow' ? this.cfg.site.types.arrow.guard ** this.manned(s.id, 'shield').length : 1);
    }
    // 投石車：瞄準射程內最密集的地方；建築算 2 個目標。裝填時繼續逼近，避免停在打不到的地方對峙。回傳 false 代表繼續前進
    lob(u, c) {
      if (u.rung !== null) return false;
      const near = (x) => Math.abs(u.x - x) <= c.range;
      const men = this.enemies(u).filter((e) => e.lane === u.lane && near(e.x));
      const spots = [...men.map((e) => ({ x: e.x, n: men.filter((k) => Math.abs(k.x - e.x) <= c.radius).length })), ...this.sites.filter((s) => s.type && s.lane === u.lane && near(s.x)).map((s) => ({ x: s.x, n: 2 }))];
      if (!spots.length) return false;
      if (u.cd > 0) return spots.some((s) => Math.abs(u.x - s.x) <= c.creep);
      const best = spots.reduce((b, s) => (s.n > b.n ? s : b));
      u.cd = c.cd; this.shells.push({ x: best.x, fx: u.x, lane: u.lane, t: c.flight, max: c.flight, r: c.radius, dmg: c.dmg });
      return true;
    }
    stepShells(dt) {
      this.shells = this.shells.filter((k) => {
        if ((k.t -= dt) > 0) return true;
        this.army.forEach((u) => { if (!u.inside && u.lane === k.lane && Math.abs(u.x - k.x) <= k.r) this.hurt(u, k.dmg * this.foeMult, null); });
        this.sites.forEach((s) => { if (s.type && s.lane === k.lane && Math.abs(s.x - k.x) <= k.r) this.hitSite(s, k.dmg * this.foeMult); });
        this.emit('boom', { x: k.x, y: this.cfg.map.laneY[k.lane], r: k.r });
        return false;
      });
    }
    smash(u, hit, x) {
      if (u.cd > 0) return;
      u.cd = this.spec(u).cd || 1; hit();
      if (this.spec(u).ranged) this.emit('shot', { team: 1, x: u.x, y: u.y, tx: x, ty: u.y });
    }
    stepSite(s, dt) {
      if (s.hp <= 0) { this.emit('razed', { name: this.cfg.site.types[s.type].name, lane: s.lane }); this.stats.razed++; this.crew(s.id).forEach((u) => Object.assign(u, { post: null, inside: false })); Object.assign(s, { type: null, hp: 0, max: 0, cd: 0, hold: 0 }); return; }
      s.hold = Math.max(0, s.hold - dt);
      if (s.type === 'spikes') s.cd = Math.max(0, s.cd - dt);
      if (s.type !== 'arrow') return;
      s.cd = Math.max(0, s.cd - dt);
      const c = this.cfg.site.types.arrow;
      this.shoot(s, c, this.foes.filter((u) => u.lane === s.lane && Math.abs(u.x - s.x) <= c.range), s.lane, this.cfg.map.laneY[s.lane] - 1);
    }
    stepCastle(dt) {
      const k = this.castle, c = this.cfg.castle;
      k.cd = Math.max(0, k.cd - dt);
      this.shoot(k, c, this.foes.filter((u) => u.x <= c.range), null, 0);
    }
    shoot(o, c, list, lane, y) {
      if (o.cd > 0 || !list.length) return;
      const e = list.reduce((b, u) => (Math.abs(u.x - o.x) < Math.abs(b.x - o.x) ? u : b));
      o.cd = 1;
      this.hurt(e, c.dmg, { x: o.x, lane: lane ?? e.lane, rung: null });
      this.emit('shot', { team: 0, x: o.x, y, tx: e.x, ty: e.y });
    }
    // 同一步的傷害一起結算，避免先手優勢
    resolve() {
      for (const h of this.hits) {
        const alive = h.e.hp > 0;
        h.e.hp -= h.dmg;
        if (alive && h.e.hp <= 0 && h.by && !h.by.team && h.by.type === 'assassin') h.by.reveal = 0; // 得手後立刻隱形
      }
      this.hits = [];
      for (const u of this.units) if (u.hp <= 0) { this.stats[u.team ? 'kills' : 'lost']++; this.emit('death', { x: u.x, y: u.y, team: u.team }); }
      this.units = this.units.filter((u) => u.hp > 0);
    }
  }
  BF.Sim = Sim;
  BF.rng = rng;
  if (typeof module !== 'undefined') module.exports = BF;
})(globalThis);
