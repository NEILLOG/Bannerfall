// 畫面與操作。規則都在 sim.js，這裡只讀狀態並送出指令。
(() => {
  const BF = globalThis.BF, $ = (id) => document.getElementById(id);
  const DT = 0.05, ICON = { shield: '■', bow: '▲', assassin: '◆' }, TYPES = Object.keys(ICON);
  const TOWER = { neutral: '中立塔', basic: '防禦塔', fort: '強化塔', barracks: '兵營' };
  const COLOR = ['#6fb1ec', '#ee7d6b'], NEUTRAL = '#b8b6a6';
  const TUNE = [
    ['points.start', '開局點數'], ['points.regen', '回 1 點秒數（正常）'], ['points.regenLate', '回 1 點秒數（決戰）'],
    ['time.late', '決戰開始秒數'], ['time.sudden', '驟死開始秒數'], ['castle.hp', '主堡生命'],
    ['deploy.barracks', '兵營出兵等待秒數'], ['deploy.suppress', '兵營壓制距離'],
    ['map.towerX.0', '上路塔位置（0–40，小的靠我方）'], ['map.towerX.2', '下路塔位置（0–40，小的靠我方）'],
    ['map.drawbridgeEvery', '吊橋切換間隔秒數'], ['map.signCooldown', '路標冷卻秒數'],
    ['tower.upgradeCost', '改造花費點數'], ['tower.upgradeTime', '改造秒數'],
    ['tower.hp.basic', '防禦塔生命'], ['tower.hp.fort', '強化塔生命'], ['tower.hp.barracks', '兵營生命'], ['tower.dmg', '塔每秒傷害'],
    ['units.shield.hp', '塔盾兵生命'], ['units.bow.dmg', '弩手傷害'], ['units.assassin.backstab', '刺客背刺傷害'], ['hand.draw', '補牌秒數'],
  ];
  const get = (o, p) => p.split('.').reduce((a, k) => a[k], o);
  const put = (o, p, v) => { const k = p.split('.'), last = k.pop(); k.reduce((a, x) => a[x], o)[last] = v; };
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const set = (e, k, v) => { if (e[k] !== v) e[k] = v; };

  let tuned = {};
  try { tuned = JSON.parse(localStorage.getItem('bf-tune')) || {}; } catch { /* 無法儲存時用預設值 */ }
  let sim = null, ai = null, spawn = { lane: 1 }, running = false, paused = false, speed = 1, acc = 0, last = 0, fx = [];

  const live = () => running && !paused; // 暫停時可換出兵點，但不能下指令

  // ---- 建立控制項 ----
  const lanes = BF.LANES.map((name, lane) => {
    const row = el('div', 'lane'), home = el('button'), mid = el('div', 'mid');
    home.title = name;
    home.onclick = () => (spawn = { lane });
    const camp = el('button'), fort = el('button', '', '強化塔'), barr = el('button', '', '兵營'), info = el('span');
    camp.onclick = () => (spawn = { lane, barracks: true });
    fort.onclick = () => live() && sim.upgrade(0, lane, 'fort'); barr.onclick = () => live() && sim.upgrade(0, lane, 'barracks');
    mid.append(camp, fort, barr, info); row.append(home, mid); $('lanes').append(row);
    return { home, camp, fort, barr, info };
  });
  const signs = BF.CONFIG.map.rungs.flatMap((g, id) => {
    if (g.kind !== 'sign') return [];
    const b = el('button'); b.onclick = () => live() && sim.flip(0, id); $('signs').append(b); return [{ b, id }];
  });
  const units = TYPES.map((type) => {
    const b = el('button'); b.append(el('em', '', ICON[type]), BF.CONFIG.units[type].name);
    b.onclick = () => order(type); $('units').append(b); return b;
  });
  const cards = [0, 1, 2, 3].map((i) => {
    const box = el('div', 'card'), use = el('button', 'use'), drop = el('button', 'drop', '棄牌');
    const fill = el('span', 'fill'), name = el('b'), text = el('small'), foot = el('small');
    use.append(fill, name, text, foot); box.append(use, drop); $('hand').append(box);
    use.onclick = () => live() && sim.play(0, i); drop.onclick = () => live() && sim.drop(0, i);
    return { box, use, drop, fill, name, text, foot };
  });
  const inputs = TUNE.map(([path, label]) => {
    const l = el('label', '', label), n = el('input'); n.type = 'number'; n.min = 0; n.step = 'any'; n.value = tuned[path] ?? get(BF.CONFIG, path);
    l.append(n); $('tune').append(l); return { path, n };
  });
  const order = (type) => { if (live()) sim.deploy(0, type, spawn); };

  // ---- 對局流程 ----
  function begin() {
    const cfg = JSON.parse(JSON.stringify(BF.CONFIG));
    tuned = {};
    for (const { path, n } of inputs) {
      const v = Number(n.value), def = get(BF.CONFIG, path);
      if (n.value === '' || !Number.isFinite(v) || v < 0 || (v === 0 && /hp|regen|Every/.test(path))) { n.value = def; continue; }
      const val = path === 'points.start' ? Math.min(cfg.points.max, Math.floor(v)) : path === 'tower.upgradeCost' ? Math.min(10, Math.floor(v)) : /towerX/.test(path) ? Math.min(32, Math.max(8, v)) : v;
      n.value = val; put(cfg, path, val); if (val !== def) tuned[path] = val;
    }
    try { localStorage.setItem('bf-tune', JSON.stringify(tuned)); } catch { /* 略過 */ }
    const seed = Date.now();
    sim = new BF.Sim(cfg, seed); ai = new BF.AI(sim, 1, $('level').value, seed + 1);
    spawn = { lane: 1 }; fx = []; acc = 0; paused = false; running = true;
    $('pips').replaceChildren(...Array.from({ length: cfg.points.max }, () => el('i')));
    $('log').replaceChildren(); $('start').close(); $('end').close(); $('resume').hidden = false;
  }
  function openMenu() { paused = true; $('start').showModal(); }
  function finish() {
    running = false;
    $('result').textContent = sim.winner === 'draw' ? '平手' : sim.winner === 0 ? '勝利！拆掉敵方主堡' : '落敗，我方主堡被拆';
    $('length').textContent = `對局時間 ${mmss(sim.time)}`;
    const rows = [
      ['主堡出兵', (s) => s.home], ['兵營出兵', (s) => s.barracks],
      ['塔盾兵／弩手／刺客', (s) => TYPES.map((t) => s.units[t]).join('／')],
      ['佔塔次數', (s) => s.captured], ['撥路標次數', (s) => s.flips], ['改造強化塔／兵營', (s) => `${s.fort}／${s.camp}`],
      ['打牌／棄牌', (s) => `${s.cards}／${s.dropped}`],
      ['平均留牌秒數', (s) => (s.cards ? Math.round(s.held / s.cards) : 0)], ['點數滿格浪費秒數', (s) => Math.round(s.capped)],
    ];
    const tr = (tag, vals) => { const r = el('tr'); r.append(...vals.map((v) => { const c = el(tag); c.textContent = v; return c; })); return r; };
    $('stats').replaceChildren(tr('th', ['', '我方', '電腦']), ...rows.map(([n, f]) => tr('td', [n, ...sim.players.map((p) => f(p.stats))])));
    $('resume').hidden = true;
    $('end').showModal();
  }

  $('go').onclick = begin; $('again').onclick = begin;
  $('tomenu').onclick = () => { $('end').close(); $('start').showModal(); };
  $('resume').onclick = () => { $('start').close(); paused = false; };
  $('reset').onclick = () => inputs.forEach(({ path, n }) => (n.value = get(BF.CONFIG, path)));
  $('menu').onclick = openMenu;
  $('pause').onclick = () => { if (running) paused = !paused; };
  $('speed').onclick = () => { speed = speed === 1 ? 2 : speed === 2 ? 0.5 : 1; $('speed').textContent = `${speed}×`; };
  $('start').addEventListener('cancel', (e) => { if (!running) e.preventDefault(); else paused = false; });
  $('end').addEventListener('cancel', (e) => e.preventDefault());
  document.addEventListener('keydown', (e) => {
    if (!running || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    const i = (codes) => codes.indexOf(e.code);
    let n;
    if (e.code === 'Space') paused = !paused;
    else if ((n = i(['Digit1', 'Digit2', 'Digit3'])) >= 0) order(TYPES[n]);
    else if ((n = i(['KeyQ', 'KeyW', 'KeyE'])) >= 0) spawn = { lane: n };
    else if ((n = i(['KeyA', 'KeyS', 'KeyD'])) >= 0) { if (!lanes[n].camp.hidden) spawn = { lane: n, barracks: true }; }
    else if ((n = i(['KeyR', 'KeyF'])) >= 0) { if (!paused) sim.flip(0, signs[n].id); }
    else if ((n = i(['KeyZ', 'KeyX', 'KeyC', 'KeyV'])) >= 0) { if (!paused) e.shiftKey ? sim.drop(0, n) : sim.play(0, n); }
    else return;
    e.preventDefault();
  });

  // ---- 介面更新 ----
  function hud() {
    const p = sim.players[0], c = sim.cfg;
    sim.castles.forEach((k, i) => { set($('hp' + i), 'textContent', String(Math.ceil(k.hp))); $('bar' + i).style.width = `${(k.hp / k.max) * 100}%`; });
    set($('time'), 'textContent', mmss(sim.time));
    const late = sim.time >= c.time.late, sudden = sim.time >= c.time.sudden;
    set($('phase'), 'textContent', paused ? '已暫停' : sudden ? '驟死：主堡扣血中' : late ? '決戰：回點加快' : `${mmss(Math.max(0, c.time.late - sim.time))} 後決戰`);
    set($('pause'), 'textContent', paused ? '繼續' : '暫停');
    set($('pts'), 'textContent', `${p.points}`);
    [...$('pips').children].forEach((x, i) => set(x, 'className', i < p.points ? 'on' : ''));
    set($('regen'), 'textContent', p.points >= c.points.max ? '點數已滿，不會再回復' : `${Math.ceil((1 - p.regen) * sim.regenTime())} 秒後 +1`);

    // 選中的兵營被拆掉時，改回同一路的主堡
    if (spawn.barracks && !(sim.towers[spawn.lane].owner === 0 && sim.towers[spawn.lane].type === 'barracks')) spawn = { lane: spawn.lane };
    lanes.forEach((L, lane) => {
      const t = sim.towers[lane], mine = t.owner === 0, choose = mine && t.type === 'basic' && !t.upgrade, camp = mine && t.type === 'barracks';
      const waiting = sim.queue.filter((q) => q.team === 0 && q.lane === lane && q.barracks).length;
      set(L.home, 'textContent', `${BF.LANES[lane].slice(0, 2)} → 敵${BF.LANES[sim.spawnRoute(0, { lane }).lane].slice(0, 2)}`);
      set(L.home, 'className', !spawn.barracks && spawn.lane === lane ? 'sel' : '');
      set(L.camp, 'hidden', !camp); set(L.fort, 'hidden', !choose); set(L.barr, 'hidden', !choose); set(L.info, 'hidden', camp || choose);
      set(L.camp, 'className', spawn.barracks && spawn.lane === lane ? 'sel' : '');
      set(L.camp, 'textContent', sim.suppressed(0, lane) ? '兵營被壓制，無法出兵' : `前線兵營 → 敵${BF.LANES[sim.spawnRoute(0, { lane, barracks: true }).lane].slice(0, 2)}${waiting ? `（${waiting} 隻準備中）` : ''}`);
      const price = c.tower.upgradeCost ? `${c.tower.upgradeCost} 點` : `${c.tower.upgradeTime} 秒`;
      set(L.fort, 'textContent', `強化塔 ${price}`); set(L.barr, 'textContent', `兵營 ${price}`);
      L.fort.disabled = L.barr.disabled = paused || p.points < c.tower.upgradeCost;
      set(L.info, 'textContent', t.upgrade && mine ? `改造成${TOWER[t.upgrade.to]}：${Math.ceil(t.upgrade.t)} 秒`
        : mine ? '我方強化塔' : t.owner === 1 ? `敵方${TOWER[t.type]}`
        : t.lock > 0 ? `中立塔，${Math.ceil(t.lock)} 秒後可佔領` : t.capTeam !== null ? `${t.capTeam ? '敵方' : '我方'}佔領中` : '中立塔，派兵佔領');
    });
    signs.forEach(({ b, id }) => {
      const g = sim.rungs[id], own = sim.towers[g.tower].owner === 0, now = g.open ? '轉彎' : '直走';
      set(b, 'textContent', `${g.name}：${now}${!own ? `（需${BF.LANES[g.tower].slice(0, 2)}塔）` : g.cd > 0 ? `（冷卻 ${Math.ceil(g.cd)} 秒）` : `，切換成${g.open ? '直走' : '轉彎'}`}`);
      b.disabled = paused || !sim.canFlip(0, id);
    });
    const down = sim.rungs.some((g) => g.kind === 'drawbridge' && g.open), soon = sim.drawbridge <= c.map.drawbridgeWarn;
    set($('bridges'), 'textContent', `吊橋${down ? '已放下（會轉彎）' : '已收起（直走）'}，${Math.ceil(sim.drawbridge)} 秒後${down ? '收起' : '放下'}`);
    set($('bridges'), 'className', soon ? 'soon' : '');
    units.forEach((b) => (b.disabled = paused || p.points < 1 || !sim.canSpawn(0, spawn)));
    cards.forEach((C, i) => {
      const s = p.hand[i], d = s.card && c.cards[s.card];
      set(C.box, 'className', `card ${s.state}`);
      set(C.name, 'textContent', d ? d.name : '補牌中'); set(C.text, 'textContent', d ? d.text : `${Math.ceil(s.t)} 秒`);
      set(C.foot, 'textContent', !d ? '' : s.state === 'active' ? `剩 ${Math.ceil(s.t)} 秒` : d.dur ? `${d.kind}・持續 ${d.dur} 秒` : `${d.kind}・立即`);
      C.fill.style.height = s.state === 'active' ? `${(s.t / d.dur) * 100}%` : '0';
      C.use.disabled = paused || !sim.canPlay(0, i); C.drop.disabled = paused || s.state !== 'held';
    });
  }
  function say(text) {
    const d = el('div', '', text); $('log').append(d);
    while ($('log').children.length > 3) $('log').firstChild.remove();
    setTimeout(() => d.remove(), 3200);
  }
  function drain() {
    const who = (t) => (t ? '敵方' : '我方');
    for (const e of sim.events) {
      const lane = e.lane !== undefined && BF.LANES[e.lane].slice(0, 2);
      if (e.type === 'capture') say(`${who(e.team)}佔領${lane}塔`);
      else if (e.type === 'fall') say(`${who(e.team)}失去${lane}塔`);
      else if (e.type === 'built') say(`${who(e.team)}${lane}${TOWER[e.to]}完工`);
      else if (e.type === 'card') say(`${who(e.team)}使用「${sim.cfg.cards[e.card].name}」`);
      else if (e.type === 'flip') say(`${who(e.team)}把${e.name}切成${e.open ? '轉彎' : '直走'}`);
      else if (e.type === 'drawbridge') say(`吊橋${e.open ? '放下，走到會轉彎' : '收起，改為直走'}`);
      else fx.push({ ...e, age: 0 });
    }
    sim.events = [];
  }

  // ---- 戰場繪製 ----
  const cv = $('field'), g = cv.getContext('2d');
  let W = 0, H = 0;
  const X = (x) => { const m = Math.max(30, W * 0.05); return m + (x / 40) * (W - m * 2); };
  const Y = (y) => H * (y < 0 ? 0.52 + y * 0.0775 : 0.52 + y * 0.062);
  function resize() {
    const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height; cv.width = Math.round(W * d); cv.height = Math.round(H * d); g.setTransform(d, 0, 0, d, 0, 0);
  }
  addEventListener('resize', resize);
  cv.onclick = (e) => {
    if (!sim) return;
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const lane = [0, 1, 2].reduce((b, l) => (Math.abs(Y(BF.CONFIG.map.laneY[l]) - y) < Math.abs(Y(BF.CONFIG.map.laneY[b]) - y) ? l : b), 0);
    const sign = sim.rungs.find((g) => g.kind === 'sign' && Math.abs(X(g.x) - x) < 24 && Math.abs(Y((rungY(g, 0) + rungY(g, 1)) / 2) - y) < 30);
    if (sign) { if (live()) sim.flip(0, sign.id); return; }
    const t = sim.towers[lane];
    if (Math.abs(X(t.x) - x) < 40 && t.owner === 0 && t.type === 'barracks') spawn = { lane, barracks: true };
    else if (x < X(10)) spawn = { lane };
  };
  const rungY = (g, i) => BF.CONFIG.map.laneY[g.lanes[i]];
  const line = (x1, y1, x2, y2, w, c) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
  const bar = (x, y, w, v, c) => { g.fillStyle = '#151914'; g.fillRect(x - w / 2, y, w, 4); g.fillStyle = c; g.fillRect(x - w / 2, y, w * Math.max(0, v), 4); };
  const label = (t, x, y, c = '#f1efe2', size = 13) => { g.font = `${size}px "PingFang TC","Noto Sans TC",sans-serif`; g.textAlign = 'center'; g.fillStyle = c; g.fillText(t, x, y); };

  function draw() {
    const ly = BF.CONFIG.map.laneY, u = Math.min(1.3, Math.max(0.7, W / 1100));
    g.fillStyle = '#58683f'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#747160'; g.fillRect(0, 0, W, Y(-2.1)); g.fillStyle = '#4c4a3f'; g.fillRect(0, Y(-2.1), W, 7);
    g.fillStyle = '#374d34'; g.fillRect(0, Y(2.7), W, H);
    g.fillStyle = '#4b8596'; g.fillRect(X(18.6), Y(-2.1) + 7, X(21.4) - X(18.6), H);
    g.fillStyle = '#2c402b';
    for (let i = 0; i < 34; i++) { g.beginPath(); g.arc(X((i * 7.3) % 41), i % 2 ? Y(3.3) : Y(6.9), (9 + (i % 4) * 3) * u, 0, 7); g.fill(); }
    ly.forEach((y, l) => line(X(0), Y(y), X(40), Y(y), 30 * u, ['#979079', '#a58f68', '#6f6a49'][l]));
    // 小路：路標是土路，吊橋是木板；關閉時只剩淡虛線
    for (const k of sim ? sim.rungs : BF.CONFIG.map.rungs) {
      const x = X(k.x), y1 = Y(rungY(k, 0)) + 14 * u, y2 = Y(rungY(k, 1)) - 14 * u;
      if (k.open) {
        line(x, y1, x, y2, 20 * u, k.kind === 'sign' ? '#a58f68' : '#6b4a2f');
        if (k.kind === 'drawbridge') for (let y = y1 + 4; y < y2; y += 9 * u) line(x - 9 * u, y, x + 9 * u, y, 2, '#c39a66');
      } else { g.setLineDash([4, 8]); line(x, y1, x, y2, 2, '#d8d2b4'); g.setLineDash([]); }
    }
    g.fillStyle = '#b9b3a2'; g.fillRect(X(17), Y(0) - 20 * u, X(23) - X(17), 40 * u);
    if (sim) [0, 1].forEach((t) => { if (sim.block[t] > 0) { g.fillStyle = '#4b463c'; for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(X(17.5 + i), Y(0) + (i % 2 ? 9 : -9) * u, 8 * u, 0, 7); g.fill(); } label(`${t ? '敵' : '我'}方受阻`, X(20), Y(0) + 40 * u); } });
    if (!sim) return;

    // 目前出兵點的路線；吊橋快切換時，加畫切換後的走法
    const path = (r, color, w, dash) => {
      g.strokeStyle = color; g.lineWidth = w; g.lineJoin = 'round'; g.setLineDash(dash); g.beginPath();
      r.pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](X(p.x), Y(ly[p.lane]) + 10 * u)); g.stroke(); g.setLineDash([]);
      const e = r.pts[r.pts.length - 1], ex = X(e.x), ey = Y(ly[e.lane]) + 10 * u;
      g.fillStyle = color; g.beginPath(); g.moveTo(ex, ey); g.lineTo(ex - 13, ey - 8); g.lineTo(ex - 13, ey + 8); g.fill();
    };
    const soon = sim.drawbridge <= sim.cfg.map.drawbridgeWarn;
    if (soon) path(sim.spawnRoute(0, spawn, { swap: true }), '#f1efe2a0', 2, [3, 6]);
    path(sim.spawnRoute(0, spawn), '#e8bf5a', 3, []);
    g.strokeStyle = '#e8bf5a'; g.lineWidth = 3; g.beginPath();
    g.arc(X(spawn.barracks ? sim.towers[spawn.lane].x : 1), Y(ly[spawn.lane]), 24 * u, 0, 7); g.stroke();

    for (const k of sim.rungs) { // 路口標記：路標顯示誰在控制，吊橋顯示倒數
      const x = X(k.x), y = Y((rungY(k, 0) + rungY(k, 1)) / 2), own = k.kind === 'sign' ? sim.towers[k.tower].owner : null;
      const text = k.kind === 'sign' ? `${k.open ? '轉彎' : '直走'}${k.cd > 0 ? ` ${Math.ceil(k.cd)}` : ''}` : `${Math.ceil(sim.drawbridge)}`;
      const w = (k.kind === 'sign' ? (k.cd > 0 ? 58 : 42) : 28) * Math.max(0.8, u);
      g.fillStyle = k.kind === 'sign' ? (own === null ? NEUTRAL : COLOR[own]) : soon ? '#e8bf5a' : '#151914c0';
      g.fillRect(x - w / 2, y - 11, w, 22);
      label(text, x, y + 5, k.kind === 'sign' || soon ? '#20251f' : '#f1efe2', 14 * Math.max(0.8, u));
    }

    sim.castles.forEach((c, i) => {
      g.fillStyle = COLOR[i]; const w = 26 * u, x = X(c.x) + (i ? 6 : -w - 6);
      g.fillRect(x, Y(-4) - 24 * u, w, Y(5) - Y(-4) + 48 * u);
    });
    sim.towers.forEach((t) => {
      const x = X(t.x), y = Y(ly[t.lane]) - 27 * u, c = t.owner === null ? NEUTRAL : COLOR[t.owner], s = 17 * u;
      g.fillStyle = c; g.strokeStyle = '#20251f'; g.lineWidth = 2;
      g.beginPath();
      if (t.type === 'barracks') { g.moveTo(x - s, y + s); g.lineTo(x - s, y - s * 0.3); g.lineTo(x, y - s * 1.2); g.lineTo(x + s, y - s * 0.3); g.lineTo(x + s, y + s); }
      else { const w = t.type === 'fort' ? s : s * 0.72; g.rect(x - w, y - s, w * 2, s * 2); }
      g.closePath(); g.fill(); g.stroke();
      label(t.type === 'barracks' ? '營' : t.type === 'fort' ? '強' : t.owner === null ? '－' : '塔', x, y + 6 * u, '#20251f', 14 * u);
      if (t.owner !== null) bar(x, y - s - 9, 40 * u, t.hp / t.max, c);
      if (t.upgrade) bar(x, y + s + 3, 40 * u, 1 - t.upgrade.t / sim.cfg.tower.upgradeTime, '#e8bf5a');
      else if (t.capTeam !== null) bar(x, y + s + 3, 40 * u, t.cap / sim.cfg.tower.capture, COLOR[t.capTeam]);
      else if (t.lock > 0) label(`${Math.ceil(t.lock)}`, x, y - s - 5);
    });

    for (const n of sim.units) {
      const hidden = n.stealth, off = ((n.id * 7) % 5 - 2) * 4.5 * u, onRung = n.rung !== null;
      if (hidden && n.team === 1) continue; // 看不到敵方隱形刺客
      const x = X(n.x) + (onRung ? off : 0), y = Y(n.y) + (onRung ? 0 : off), s = 8 * u;
      g.save(); g.translate(x, y); if (onRung) g.rotate(Math.PI / 2);
      g.globalAlpha = hidden ? 0.5 : 1; g.fillStyle = COLOR[n.team]; g.strokeStyle = '#20251f'; g.lineWidth = 1.5; g.beginPath();
      if (n.type === 'shield') g.rect(-s, -s, s * 2, s * 2);
      else if (n.type === 'bow') { g.moveTo(n.facing * s * 1.2, 0); g.lineTo(-n.facing * s, -s); g.lineTo(-n.facing * s, s); g.closePath(); }
      else { g.moveTo(0, -s * 1.2); g.lineTo(s, 0); g.lineTo(0, s * 1.2); g.lineTo(-s, 0); g.closePath(); }
      g.fill(); g.stroke();
      if (n.type === 'shield') line(n.facing * s, -s - 1, n.facing * s, s + 1, 4, '#f1efe2');
      g.restore();
      if (n.hp < n.max) bar(x, y - s - 7, 18 * u, n.hp / n.max, COLOR[n.team]);
      g.globalAlpha = 1;
    }
    for (const f of fx) {
      if (f.type === 'shot') { const k = Math.min(1, f.age / 0.2), a = X(f.x), b = Y(f.y), dx = X(f.tx) - a, dy = Y(f.ty) - b; line(a + dx * Math.max(0, k - 0.25), b + dy * Math.max(0, k - 0.25), a + dx * k, b + dy * k, 2, f.team ? '#ffc3b6' : '#d4eaff'); }
      else if (f.type === 'stab') label('背刺', X(f.x), Y(f.y) - 18 - f.age * 20, '#ffe08a', 14);
      else if (f.type === 'death') { g.strokeStyle = COLOR[f.team]; g.lineWidth = 2; g.beginPath(); g.arc(X(f.x), Y(f.y), 6 + f.age * 22, 0, 7); g.globalAlpha = Math.max(0, 1 - f.age / 0.6); g.stroke(); g.globalAlpha = 1; }
      else if (f.type === 'oil') { g.globalAlpha = Math.max(0, 0.6 - f.age); g.fillStyle = '#ff8a2a'; g.beginPath(); g.ellipse(X(f.x), Y(ly[f.lane]), X(2.5) - X(0), 16 * u, 0, 0, 7); g.fill(); g.globalAlpha = 1; }
    }
  }

  const LIFE = { shot: 0.25, stab: 0.9, death: 0.6, oil: 0.6 };
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000 || 0); last = now;
    if (running && !paused) {
      acc += dt * speed;
      while (acc >= DT && !sim.over) { ai.step(DT); sim.step(DT); acc -= DT; }
      drain();
      fx.forEach((f) => (f.age += dt)); fx = fx.filter((f) => f.age < (LIFE[f.type] || 0));
    }
    if (cv.clientWidth !== Math.round(W) || cv.clientHeight !== Math.round(H)) resize();
    if (sim) hud();
    draw();
    if (running && sim.over) finish();
    requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden && running) paused = true; });
  resize(); $('start').showModal(); requestAnimationFrame(frame);
})();
