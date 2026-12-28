// 畫面與操作。規則都在 sim.js，這裡只讀狀態並送出指令。
(() => {
  const BF = globalThis.BF, C0 = BF.CONFIG, $ = (id) => document.getElementById(id);
  const DT = 0.05, ICON = { shield: '■', spear: '⬢', bow: '▲' }, TYPES = Object.keys(ICON);
  const FOE = { grunt: '步', guard: '盾', archer: '弓', runner: '刺', ram: '槌', catapult: '投', boss: '首' };
  const BLUE = '#6fb1ec', RED = '#ee7d6b', GOLD = '#e8bf5a', DARK = '#20251f', INK = '#f1efe2';
  const TUNE = [
    ['points.start', '開局點數'], ['points.regen', '回 1 點秒數'], ['points.waveBonus', '守完一波獎勵點數'], ['army.cap', '場上兵力上限'],
    ['wave.first', '第一波備戰秒數'], ['wave.prep', '每波備戰秒數'], ['castle.hp', '主堡生命'],
    ['gate.hp', '關口耐久'], ['gate.repair', '關口每秒修復'], ['gate.cooldown', '關口切換冷卻秒數'], ['gate.cost', '關口改造點數'], ['site.cost', '據點建造點數'],
    ['army.flagCap', '每面旗兵力上限'], ['foes.catapult.dmg', '投石車傷害'], ['site.types.arrow.bow.range', '箭塔弓兵射程'], ['site.types.spikes.hold', '拒馬每名盾兵封路秒數'],
    ['units.shield.hp', '盾兵生命'], ['units.bow.dmg', '弓兵傷害'], ['units.spear.dmg', '長槍兵傷害'], ['units.assassin.backstab', '刺客背刺傷害'], ['hand.draw', '補牌秒數'],
  ];
  const get = (o, p) => p.split('.').reduce((a, k) => a[k], o);
  const put = (o, p, v) => { const k = p.split('.'), last = k.pop(); k.reduce((a, x) => a[x], o)[last] = v; };
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const set = (e, k, v) => { if (e[k] !== v) e[k] = v; };
  const btn = (text, fn, cls) => { const b = el('button', cls, text); b.onclick = fn; return b; };

  let tuned = {};
  try { tuned = JSON.parse(localStorage.getItem('bf-tune9')) || {}; } catch { /* 無法儲存時用預設值 */ }
  let sim = null, sel = 1, running = false, paused = false, speed = 1, acc = 0, last = 0, fx = [], drag = null, pop = null;
  const modal = () => $('reward').open || (pop && pop.stop); // 看建造與升級說明時，時間先停

  // ---- 控制項 ----
  const cards = [0, 1, 2, 3].map((i) => {
    const box = el('div', 'card'), use = btn('', () => sim?.play(i), 'use'), drop = btn('棄', () => sim?.drop(i), 'drop');
    const fill = el('span', 'fill'), name = el('b'), text = el('small'), foot = el('small');
    use.append(fill, name, text, foot); box.append(use, drop); $('hand').append(box);
    return { box, use, drop, fill, name, text, foot };
  });
  const inputs = TUNE.map(([path, label]) => {
    const l = el('label', '', label), n = el('input'); n.type = 'number'; n.min = 0; n.step = 'any'; n.value = tuned[path] ?? get(C0, path);
    l.append(n); $('tune').append(l); return { path, n };
  });

  const choice = (title, note, disabled, fn) => { const b = btn('', fn); b.append(el('b', '', title), el('small', '', note)); b.disabled = disabled; return b; };
  // 在戰場上的 (x, y) 旁邊開小視窗
  function openPop(x, y, title, parts, extra = {}) {
    pop = extra; const p = $('pop'), m = p.parentElement;
    p.replaceChildren(el('h2', '', title), ...parts); p.hidden = false;
    const put = (v, size, max) => Math.max(6, Math.min(max - size - 6, v));
    p.style.left = `${put(x + 30, p.offsetWidth, m.clientWidth)}px`; p.style.top = `${put(y - p.offsetHeight / 2, p.offsetHeight, m.clientHeight)}px`;
  }
  function closePop() { pop = null; $('pop').hidden = true; }
  function openDeploy(lane, site = null) {
    sel = lane;
    const note = el('p', 'full'), row = el('div', 'row'), x = site === null ? 0 : sim.sites[site].x, y = site === null ? Y(ly[lane]) : siteY(sim.sites[site]);
    const list = TYPES.map((t) => { const b = btn('', () => sim.deploy(t, lane, site)); b.append(el('em', '', ICON[t]), C0.units[t].name); row.append(b); return b; });
    openPop(X(x), y + (W < 600 ? 92 : 0), `${BF.LANES[lane]}${site === null ? '' : '哨站'}出兵・每隻 1 點`, [row, note], { units: list, lane, site, note });
  }
  function openSite(id) {
    const s = sim.sites[id], T = sim.cfg.site.types, x = X(s.x), y = siteY(s);
    if (s.type === 'post') return openDeploy(s.lane, id);
    if (s.type) return openCrew(id);
    const why = sim.siteBlock(id), list = el('div', 'list');
    list.append(...Object.entries(T).map(([k, t]) => choice(t.name, t.text, !!why, () => { sim.build(id, k); closePop(); })));
    openPop(x, y, '在這裡建造', [el('p', '', why ? `還不能蓋：${why}。` : `花 ${sim.cfg.site.cost} 點，選了不能換。`), list], { stop: true });
  }
  function openCrew(id) { // 進駐：從同一路的旗下派兵，或請他們離開
    const s = sim.sites[id], t = sim.cfg.site.types[s.type], n = sim.crew(id).length, list = el('div', 'list');
    list.append(...TYPES.map((k) => {
      const free = sim.squad(s.lane).filter((q) => q.type === k), here = sim.crew(id, k).length;
      const row = el('div', 'crew'), go = choice(`${ICON[k]} ${C0.units[k].name}進駐${here ? `（${here}）` : ''}`, t.crew[k], !free.length || n >= sim.cfg.site.slots, () => {
        sim.station(free.reduce((a, b) => (Math.abs(a.x - s.x) < Math.abs(b.x - s.x) ? a : b)), id); openCrew(id);
      });
      const out = btn('離開', () => { sim.recall(sim.crew(id, k)[0], s.lane); openCrew(id); }); out.disabled = !here || !sim.room(s.lane);
      row.append(go, out); return row;
    }));
    openPop(X(s.x), siteY(s), `${t.name} ${n}／${sim.cfg.site.slots}`, [el('p', '', `${t.text}。可用的是${BF.LANES[s.lane]}旗下的兵，也可以直接把兵拖進來。`), list], { stop: true });
  }
  function openGate(id) {
    const k = sim.gates[id], T = sim.cfg.gate.types, cost = sim.cfg.gate.cost, list = el('div', 'list');
    const why = k.broken ? '關口已破，要先修好' : sim.points < cost ? '點數不足' : null;
    list.append(...Object.entries(T).map(([t, d]) => choice(d.name, d.text, !!why, () => { sim.upgradeGate(id, t); closePop(); })));
    openPop(X(k.x), Y(ly[k.lane]), `升級${k.name}`, [el('p', '', why ? `還不能升級：${why}。` : `花 ${cost} 點，選了不能換。`), list], { stop: true });
  }
  function openReward() {
    $('rtitle').textContent = `守住第 ${sim.wave} 波`;
    const done = (i) => { sim.pick(i); $('reward').close(); };
    $('offers').replaceChildren(...sim.offers.map((id, i) => { const c = sim.cfg.cards[id]; return choice(c.name, `${c.kind}・${c.text}${c.dur ? `，持續 ${c.dur} 秒` : ''}`, false, () => done(i)); }));
    $('skip').onclick = () => done(-1);
    $('reward').showModal();
  }

  // ---- 流程 ----
  function begin() {
    const cfg = JSON.parse(JSON.stringify(C0));
    tuned = {};
    for (const { path, n } of inputs) {
      let v = Number(n.value); const def = get(C0, path);
      if (n.value === '' || !Number.isFinite(v) || v < 0 || (v === 0 && /hp|regen|cap/i.test(path))) v = def;
      if (/start|waveBonus|cap|cost/i.test(path)) v = Math.floor(v);
      if (/start|cost/.test(path)) v = Math.min(cfg.points.max, v);
      if (/cap/i.test(path)) v = Math.max(1, v);
      n.value = v; put(cfg, path, v); if (v !== def) tuned[path] = v;
    }
    try { localStorage.setItem('bf-tune9', JSON.stringify(tuned)); } catch { /* 略過 */ }
    sim = new BF.Sim(cfg, Date.now(), $('level').value);
    sel = 1; fx = []; acc = 0; paused = false; running = true;
    $('pips').replaceChildren(...Array.from({ length: cfg.points.max }, () => el('i')));
    $('log').replaceChildren(); closePop(); drag = null; $('start').close(); $('end').close(); $('resume').hidden = false;
  }
  function finish() {
    running = false; closePop(); drag = null;
    const s = sim.stats, rows = [
      ['擊倒敵人', s.kills], ['損失的兵', s.lost], ['出兵（盾兵／長槍兵／弓兵）', TYPES.map((t) => s.units[t]).join('／')], ['召喚刺客', s.units.assassin],
      ['被關口轉走的敵人', s.turned], ['切換關口次數', s.flips], ['關口被破次數', s.broken], ['移動旗子次數', s.moves],
      ['建造與改造', s.built], ['進駐次數', s.crewed], ['據點被拆', s.razed], ['打出的牌', s.cards], ['點數滿格浪費秒數', Math.round(s.capped)],
    ];
    $('result').textContent = sim.won ? '守住了！' : `主堡在第 ${sim.wave + 1} 波被攻破`;
    $('length').textContent = `時間 ${mmss(sim.time)}，主堡剩 ${Math.ceil(sim.castle.hp)} 生命`;
    $('stats').replaceChildren(...rows.map((r) => { const tr = el('tr'); tr.append(...r.map((v) => el('td', '', String(v)))); return tr; }));
    $('resume').hidden = true; $('end').showModal();
  }
  $('go').onclick = $('again').onclick = begin;
  $('tomenu').onclick = () => { $('end').close(); $('start').showModal(); };
  $('resume').onclick = () => { $('start').close(); paused = false; };
  $('reset').onclick = () => inputs.forEach(({ path, n }) => (n.value = get(C0, path)));
  $('menu').onclick = () => { closePop(); paused = true; $('start').showModal(); };
  $('pause').onclick = () => { if (running) paused = !paused; };
  $('call').onclick = () => { sim?.startWave(); paused = false; };
  $('speed').onclick = () => { speed = speed === 1 ? 2 : speed === 2 ? 0.5 : 1; $('speed').textContent = `${speed}×`; };
  $('start').addEventListener('cancel', (e) => { if (!running) e.preventDefault(); else paused = false; });
  for (const id of ['end', 'reward']) $(id).addEventListener('cancel', (e) => e.preventDefault());
  function cycle(id) {
    const k = sim.gates[id];
    if (k.broken) return say(`${k.name}已破，派兵守在附近就會修復`);
    if (!sim.setGate(id, k.dirs[(k.dirs.indexOf(k.dir) + 1) % k.dirs.length])) say(`${k.name}還要 ${Math.ceil(k.cd)} 秒才能切換`);
  }
  document.addEventListener('keydown', (e) => {
    if (!running || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.code === 'Space' && e.target.closest?.('#pop')) return; // 讓鍵盤能按小視窗裡的按鈕
    const i = (codes) => codes.indexOf(e.code); let n;
    if (e.code === 'Escape' && pop) closePop();
    else if (e.code === 'Space') paused = !paused;
    else if ((n = i(['Digit1', 'Digit2', 'Digit3'])) >= 0) sim.deploy(TYPES[n], sel, pop?.units ? pop.site : null);
    else if ((n = i(['KeyQ', 'KeyW', 'KeyE'])) >= 0) openDeploy(n);
    else if ((n = i(['KeyA', 'KeyS', 'KeyD'])) >= 0) cycle(n);
    else if ((n = i(['ArrowLeft', 'ArrowRight'])) >= 0) sim.setFlag(sel, snap(sel, sim.flags[sel] + (n ? 2 : -2), n ? 1 : -1));
    else if ((n = i(['KeyZ', 'KeyX', 'KeyC', 'KeyV'])) >= 0) e.shiftKey ? sim.drop(n) : sim.play(n);
    else return;
    e.preventDefault();
  });

  // ---- 介面更新 ----
  function hud() {
    const c = sim.cfg, prep = sim.phase === 'prep', k = sim.castle;
    set($('hp'), 'textContent', String(Math.ceil(k.hp))); $('hpbar').style.width = `${(k.hp / k.max) * 100}%`;
    set($('wave'), 'textContent', `第 ${Math.min(sim.wave + 1, c.waves.length)}／${c.waves.length} 波`);
    set($('phase'), 'textContent', paused ? '已暫停' : pop?.stop ? '時間暫停' : prep ? `${Math.ceil(sim.timer)} 秒後開戰` : `剩 ${sim.foes.length + sim.incoming.length} 個敵人`);
    set($('pause'), 'textContent', paused ? '繼續' : '暫停'); $('call').disabled = !prep;
    set($('pts'), 'textContent', `${sim.points}`);
    [...$('pips').children].forEach((x, i) => set(x, 'className', i < sim.points ? 'on' : ''));
    set($('regen'), 'textContent', `${sim.points >= c.points.max ? '已滿' : `${Math.ceil((1 - sim.regen) * c.points.regen)} 秒 +1`}・場上 ${sim.count()}／${c.army.cap}`);
    if (pop?.units) {
      if (pop.site !== null && sim.sites[pop.site].type !== 'post') closePop();
      else { set(pop.note, 'textContent', !sim.room(pop.lane) ? `旗下已滿 ${c.army.flagCap} 隻，把兵拖進建築或別路` : sim.count() >= c.army.cap ? '場上兵力已達上限' : ''); pop.units.forEach((b) => (b.disabled = !sim.room(pop.lane) || sim.points < 1 || sim.count() >= c.army.cap || (pop.site !== null && !sim.postReady(pop.site)))); }
    }
    cards.forEach((K, i) => {
      const s = sim.hand[i], d = s.card && c.cards[s.card];
      set(K.box, 'className', `card ${s.state}`);
      set(K.name, 'textContent', d ? d.name : '補牌中'); set(K.text, 'textContent', d ? d.text : `${Math.ceil(s.t)} 秒`);
      set(K.foot, 'textContent', !d ? '' : s.state === 'active' ? `剩 ${Math.ceil(s.t)} 秒` : d.dur ? `持續 ${d.dur} 秒` : '立即');
      K.fill.style.height = s.state === 'active' ? `${(s.t / d.dur) * 100}%` : '0';
      K.use.disabled = !sim.canPlay(i); K.drop.disabled = s.state !== 'held';
    });
  }
  function say(text) {
    const d = el('div', '', text); $('log').append(d);
    while ($('log').children.length > 3) $('log').firstChild.remove();
    setTimeout(() => d.remove(), 3500);
  }
  function drain() {
    for (const e of sim.events) {
      if (e.type === 'wave') say(`第 ${e.n} 波來襲`);
      else if (e.type === 'broken') say(`${e.name}被衝破，敵人改走直線`);
      else if (e.type === 'mended') say(`${e.name}修好了`);
      else if (e.type === 'razed') say(`${BF.LANES[e.lane]}${e.name}被拆掉`);
      else if (e.type === 'squad') say(`刺客小隊前往${BF.LANES[e.lane]}`);
      else if (e.type === 'crewed') say(`${sim.cfg.units[e.unit].name}進駐${sim.cfg.site.types[sim.sites[e.site].type].name}`);
      else if (e.type === 'card') say(`使用「${sim.cfg.cards[e.card].name}」`);
      else fx.push({ ...e, age: 0 });
    }
    sim.events = [];
  }

  // ---- 戰場繪製 ----
  const cv = $('field'), g = cv.getContext('2d'), ly = C0.map.laneY;
  let W = 0, H = 0, u = 1;
  const L0 = () => Math.max(50, W * 0.055), R0 = () => Math.max(26, W * 0.035);
  const X = (x) => L0() + (x / 40) * (W - L0() - R0()), unX = (px) => ((px - L0()) / (W - L0() - R0())) * 40;
  const Y = (y) => H * (y < 0 ? 0.52 + y * 0.075 : 0.52 + y * 0.065);
  const siteY = (s) => Y(ly[s.lane]) - 40 * z(), upY = (k) => Y(ly[k.lane]) + 36 * z();
  const z = () => Math.max(0.82, u);
  // 旗子避開關口，靠近空地時吸附過去；dir 是鍵盤移動的方向
  function snap(lane, x, dir = 0) {
    const k = C0.map.gates[lane], [a, b] = C0.map.flagRange, s = C0.map.sites.find((t) => t.lane === lane && Math.abs(t.x - x) < 1.2);
    if (s && !dir) return s.x;
    if (Math.abs(x - k.x) < 2) x = k.x + 2 * (dir || (x < k.x ? -1 : 1));
    return Math.min(b, Math.max(a, x));
  }
  // 單位畫在哪裡：進駐中的兵畫在建築旁的格子裡
  const slotAt = (s, i) => ({ x: X(s.x) + (25 + i * 17) * z(), y: siteY(s) });
  function unitAt(n) {
    if (n.inside) { const s = sim.sites[n.post]; return slotAt(s, sim.crew(s.id).indexOf(n)); }
    const onRung = n.rung !== null, off = ((n.id * 7) % 5 - 2) * 4.5 * u;
    return { x: X(n.x) + (onRung ? off : 0), y: Y(n.y) + (onRung ? 0 : off) };
  }
  // 拖著一隻兵時，指到的建築
  const siteUnder = (p) => sim.sites.findIndex((s) => s.type && p.x > X(s.x) - 26 * z() && p.x < X(s.x) + 72 * z() && Math.abs(p.y - siteY(s)) < 26 * z());
  function resize() {
    const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height; u = Math.min(1.25, Math.max(0.62, W / 1150));
    cv.width = Math.round(W * d); cv.height = Math.round(H * d); g.setTransform(d, 0, 0, d, 0, 0);
  }
  addEventListener('resize', resize);
  const at = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const nearLane = (y) => [0, 1, 2].reduce((b, l) => (Math.abs(Y(ly[l]) - y) < Math.abs(Y(ly[b]) - y) ? l : b), 0);
  function hit(p) { // 找出手指或滑鼠下的東西
    const spots = [], add = (x, y, r, o) => { const d = Math.hypot(x - p.x, y - p.y); if (d < r) spots.push({ d: d / r, ...o }); };
    ly.forEach((y, l) => {
      add(X(sim.flags[l]) + 5 * z(), Y(y) - 8 * z(), 26 * z(), { flag: l });
      add(L0() / 2, Y(y), Math.max(30, L0() * 0.6), { f: () => openDeploy(l) });
    });
    sim.army.forEach((n) => { const q = unitAt(n); add(q.x, q.y, 15 * z(), { unit: n }); });
    sim.sites.forEach((s, i) => add(X(s.x), siteY(s), 25 * z(), { f: () => openSite(i) }));
    sim.gates.forEach((k, i) => {
      add(X(k.x), Y(ly[k.lane]), 32 * z(), { f: () => cycle(i) });
      if (!k.type) add(X(k.x), upY(k), 22 * z(), { f: () => openGate(i) });
    });
    return spots.sort((a, b) => a.d - b.d)[0];
  }
  cv.addEventListener('pointerdown', (e) => {
    if (!running || !e.isPrimary || e.button) return;
    const open = !!pop; closePop();
    const h = hit(at(e));
    if (h?.flag !== undefined) { sel = h.flag; drag = { lane: h.flag, to: h.flag, x: sim.flags[h.flag] }; cv.setPointerCapture(e.pointerId); }
    else if (h?.unit) { sel = h.unit.home; drag = { unit: h.unit, p: at(e), from: at(e) }; cv.setPointerCapture(e.pointerId); }
    else if (h) h.f();
    if (open || h) e.preventDefault();
  });
  cv.addEventListener('pointermove', (e) => {
    if (!running) return;
    const p = at(e);
    if (drag?.unit) { drag.p = p; if (Math.hypot(p.x - drag.from.x, p.y - drag.from.y) > 8) drag.moved = true; return; }
    if (drag) { drag.moved = true; drag.to = nearLane(p.y); drag.x = snap(drag.to, unX(p.x)); return; }
    const h = hit(p); cv.style.cursor = !h ? '' : h.flag !== undefined || h.unit ? 'grab' : 'pointer';
  });
  cv.addEventListener('pointerup', () => {
    if (drag?.unit) {
      const n = drag.unit, id = drag.moved ? siteUnder(drag.p) : -1;
      if (!sim.units.includes(n)) { /* 拖到一半陣亡 */ }
      else if (id >= 0) { const why = sim.crewBlock(n, id); if (why) say(why); else sim.station(n, id); }
      else if (drag.moved) { const l = nearLane(drag.p.y); if (!sim.recall(n, l)) say(`${BF.LANES[l]}旗下已滿 ${sim.cfg.army.flagCap} 隻`); }
      else if (n.inside) openCrew(n.post);
    } else if (drag?.moved) {
      if (drag.to !== drag.lane) { const n = sim.transfer(drag.lane, drag.to); if (sim.squad(drag.lane).length) say(`${BF.LANES[drag.to]}最多 ${sim.cfg.army.flagCap} 隻，其餘留在原路`); if (n) say(`${n} 隻兵從${BF.LANES[drag.lane]}調往${BF.LANES[drag.to]}`); }
      sim.setFlag(drag.to, drag.x); sel = drag.to;
    }
    drag = null;
  });
  cv.addEventListener('pointercancel', () => (drag = null));
  const line = (x1, y1, x2, y2, w, c) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
  const bar = (x, y, w, v, c) => { g.fillStyle = '#151914'; g.fillRect(x - w / 2, y, w, 4); g.fillStyle = c; g.fillRect(x - w / 2, y, w * Math.max(0, Math.min(1, v)), 4); };
  const label = (t, x, y, c = INK, size = 13) => { g.font = `600 ${size}px "PingFang TC","Noto Sans TC",sans-serif`; g.textAlign = 'center'; g.fillStyle = c; g.fillText(t, x, y); };

  function draw() {
    g.fillStyle = '#58683f'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#747160'; g.fillRect(0, 0, W, Y(-2.1)); g.fillStyle = '#4c4a3f'; g.fillRect(0, Y(-2.1), W, 6);
    g.fillStyle = '#374d34'; g.fillRect(0, Y(2.7), W, H);
    g.fillStyle = '#2c402b';
    for (let i = 0; i < 34; i++) { g.beginPath(); g.arc(X((i * 7.3) % 41), i % 2 ? Y(3.2) : Y(6.9), (8 + (i % 4) * 3) * u, 0, 7); g.fill(); }
    ly.forEach((y, l) => line(X(0), Y(y), X(41), Y(y), 32 * u, ['#979079', '#a58f68', '#6f6a49'][l]));
    for (const k of C0.map.gates) for (const d of k.dirs) if (d) line(X(k.x), Y(ly[k.lane]) + d * 15 * u, X(k.x), Y(ly[k.lane + d]) - d * 15 * u, 18 * u, '#8d7c5b');
    if (!sim) return;

    // 敵軍路線：備戰時畫下一波，交戰時畫還沒進場與場上的敵人
    const need = [0, 0, 0], info = sim.phase === 'fight' ? null : sim.waveInfo();
    if (info) info.forEach((l, i) => (need[i] = l.length)); else sim.incoming.forEach((q) => need[q.lane]++);
    const route = (r, w) => {
      g.strokeStyle = '#d8402cc0'; g.lineWidth = w; g.lineCap = 'round';
      for (const [x1, l1, x2, l2] of r.segs) { g.beginPath(); g.moveTo(X(x1), Y(ly[l1]) + 11 * u); g.lineTo(X(x2), Y(ly[l2]) + 11 * u); g.stroke(); }
      g.lineCap = 'butt';
      for (const l of r.ends) { const x = X(0.6), y = Y(ly[l]) + 11 * u; g.fillStyle = '#d8402c'; g.beginPath(); g.moveTo(x - 6, y); g.lineTo(x + 8, y - 8); g.lineTo(x + 8, y + 8); g.fill(); }
    };
    need.forEach((n, l) => { if (n) { route(sim.trace(l), Math.min(8, 2 + n * 0.7) * u); } });
    if (!info) for (const l of new Set(sim.foes.filter((f) => f.rung === null && !sim.spec(f).straight).map((f) => f.lane))) {
      const lead = Math.max(...sim.foes.filter((f) => f.lane === l).map((f) => f.x)); route(sim.trace(l, lead), 3 * u);
    }

    if (info) info.forEach((list, l) => { // 下一波的敵人列在入口旁
      const n = {}; list.forEach((t) => (n[t] = (n[t] || 0) + 1));
      Object.entries(n).forEach(([t, c], i) => {
        const y = Y(ly[l]) - 28 * z() - i * 21 * z(), x = W - 34 * z();
        g.fillStyle = RED; g.strokeStyle = DARK; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 9 * z(), 0, 7); g.fill(); g.stroke();
        label(FOE[t], x, y + 4.5 * z(), DARK, 12 * z()); label(`${c}`, x + 19 * z(), y + 5 * z(), INK, 14 * z());
      });
    });

    // 集結旗：拖移時顯示目的地
    const flag = (x, l, ghost) => {
      const px = X(x), py = Y(ly[l]), k = z(), n = sim.squad(l).length;
      g.globalAlpha = ghost ? 0.4 : 1;
      if (sel === l || drag?.to === l) { g.strokeStyle = GOLD; g.lineWidth = 2; g.beginPath(); g.ellipse(px, py, X(2) - X(0), 21 * u, 0, 0, 7); g.stroke(); }
      line(px, py + 15 * k, px, py - 25 * k, 3.5 * k, INK);
      g.fillStyle = sim.room(l) ? BLUE : GOLD; g.strokeStyle = DARK; g.lineWidth = 1.5; g.beginPath(); g.moveTo(px, py - 26 * k); g.lineTo(px + 25 * k, py - 16 * k); g.lineTo(px, py - 6 * k); g.closePath(); g.fill(); g.stroke();
      if (n && !ghost) label(`${n}`, px + 8 * k, py - 11.5 * k, DARK, 13 * k);
      g.globalAlpha = 1;
    };
    ly.forEach((y, l) => flag(sim.flags[l], l, drag?.moved && !drag.unit && (drag.lane === l || drag.to === l)));

    // 關口：立在路中央，點一下換方向
    const seal = sim.active('seal');
    for (const k of sim.gates) {
      const x = X(k.x), y = Y(ly[k.lane]), q = z(), w = 38 * q, h = 40 * q;
      g.fillStyle = k.broken ? '#5b3630' : k.dir ? GOLD : BLUE; g.strokeStyle = seal ? INK : DARK; g.lineWidth = seal ? 5 : 2.5;
      g.fillRect(x - w / 2, y - h / 2, w, h); g.strokeRect(x - w / 2, y - h / 2, w, h);
      if (k.broken) label('已破', x, y + 5 * q, INK, 14 * q);
      else {
        g.globalAlpha = k.cd > 0 ? 0.4 : 1; g.strokeStyle = DARK; g.lineWidth = 5 * q; g.lineJoin = 'round'; g.beginPath(); // 箭頭：敵人從右邊來
        const a = 10 * q, b = 6 * q;
        if (!k.dir) { g.moveTo(x + a, y); g.lineTo(x - a, y); g.moveTo(x - a + b, y - b); g.lineTo(x - a, y); g.lineTo(x - a + b, y + b); }
        else { const e = y + k.dir * a; g.moveTo(x + a, y - k.dir * 4 * q); g.lineTo(x - 3 * q, y - k.dir * 4 * q); g.lineTo(x - 3 * q, e); g.moveTo(x - 3 * q - b, e - k.dir * b); g.lineTo(x - 3 * q, e); g.lineTo(x - 3 * q + b, e - k.dir * b); }
        g.stroke(); g.globalAlpha = 1;
      }
      bar(x, y - h / 2 - 8, w, k.hp / k.max, k.hp > k.max / 4 ? '#9fd06b' : RED);
      if (sim.mending(k)) label('修復中', x, y - h / 2 - 13, '#c5ec95', 12 * q);
      const tag = k.type ? sim.cfg.gate.types[k.type].name : '升級', tw = (tag.length * 13 + 12) * q;
      g.fillStyle = '#151914d0'; g.fillRect(x - tw / 2, upY(k) - 11 * q, tw, 21 * q);
      label(tag, x, upY(k) + 4 * q, k.type ? INK : sim.points >= sim.cfg.gate.cost && !k.broken ? GOLD : '#b3b9a8', 13 * q);
    }
    // 主堡與據點
    g.fillStyle = '#466f96'; g.fillRect(0, Y(-4) - 34 * z(), L0() - 6, Y(5) - Y(-4) + 68 * z());
    ly.forEach((y, l) => { // 三個出兵點
      const w = L0() - 14, h = 46 * z(), on = pop?.units && pop.site === null && pop.lane === l, n = sim.queue.filter((q) => q.lane === l && q.site === null).length;
      g.fillStyle = on ? GOLD : sim.points > 0 ? BLUE : '#7f93a5'; g.strokeStyle = DARK; g.lineWidth = 2; g.fillRect(4, Y(y) - h / 2, w, h); g.strokeRect(4, Y(y) - h / 2, w, h);
      label(n ? `${n} 準備` : '出兵', 4 + w / 2, Y(y) + 5, DARK, n ? 12 : 14);
    });
    sim.sites.forEach((s, i) => {
      const x = X(s.x), y = siteY(s), r = 15 * z(), ok = !sim.siteBlock(i);
      g.lineWidth = 2; g.strokeStyle = s.type ? DARK : ok ? GOLD : '#d8d2b490'; g.fillStyle = s.type ? BLUE : ok ? '#e8bf5a40' : '#151914a0';
      if (!s.type) g.setLineDash([4, 4]);
      g.beginPath(); g.rect(x - r, y - r, r * 2, r * 2); g.fill(); g.stroke(); g.setLineDash([]);
      label(s.type ? sim.cfg.site.types[s.type].icon : '＋', x, y + r * 0.36, s.type ? DARK : ok ? GOLD : '#d8d2b4', r);
      if (s.type) bar(x, y - r - 7, r * 2, s.hp / s.max, BLUE);
      if (sim.cfg.site.types[s.type]?.crew) for (let j = 0; j < sim.cfg.site.slots; j++) { // 進駐格
        const p = slotAt(s, j); g.fillStyle = '#151914b0'; g.strokeStyle = drag?.unit && !sim.crewBlock(drag.unit, i) ? GOLD : '#d8d2b4a0'; g.lineWidth = 1.5;
        g.fillRect(p.x - 7.5 * z(), p.y - 9 * z(), 15 * z(), 18 * z()); g.strokeRect(p.x - 7.5 * z(), p.y - 9 * z(), 15 * z(), 18 * z());
      }
      if (s.hold > 0) { line(X(s.x), Y(ly[s.lane]) - 18 * u, X(s.x), Y(ly[s.lane]) + 18 * u, 7 * u, INK); label(`封路 ${Math.ceil(s.hold)}`, X(s.x), Y(ly[s.lane]) + 34 * u, INK, 12 * z()); }
      else if (s.type === 'spikes') for (const o of [-10, 0, 10]) { line(X(s.x) - 6 * u, Y(ly[s.lane]) + (o - 5) * u, X(s.x) + 6 * u, Y(ly[s.lane]) + (o + 5) * u, 2.5 * u, '#3a2c1c'); line(X(s.x) - 6 * u, Y(ly[s.lane]) + (o + 5) * u, X(s.x) + 6 * u, Y(ly[s.lane]) + (o - 5) * u, 2.5 * u, '#3a2c1c'); }
    });

    for (const k of sim.shells) { // 投石落點預警
      const x = X(k.x), y = Y(ly[k.lane]), q = 1 - k.t / k.max, rx = X(k.r) - X(0);
      g.fillStyle = `rgba(216,64,44,${0.15 + q * 0.3})`; g.strokeStyle = '#ffc3b6'; g.lineWidth = 2; g.beginPath(); g.ellipse(x, y, rx, 22 * u, 0, 0, 7); g.fill(); g.stroke();
      g.fillStyle = '#3b3a35'; g.beginPath(); g.arc(X(k.fx + (k.x - k.fx) * q), y - Math.sin(q * Math.PI) * 70 * u, 6 * u, 0, 7); g.fill();
    }
    const body = (n, x, y, s) => {
      g.save(); g.translate(x, y); if (n.stealth) g.globalAlpha = 0.5;
      g.fillStyle = n.team ? RED : BLUE; g.strokeStyle = DARK; g.lineWidth = 1.5; g.beginPath();
      if (n.team) g.arc(0, 0, s, 0, 7);
      else if (n.type === 'shield') g.rect(-s, -s, s * 2, s * 2);
      else if (n.type === 'spear') { for (let i = 0; i < 6; i++) g.lineTo(Math.cos((i * Math.PI) / 3) * s * 1.1, Math.sin((i * Math.PI) / 3) * s * 1.1); g.closePath(); }
      else if (n.type === 'bow') { g.moveTo(n.facing * s * 1.2, 0); g.lineTo(-n.facing * s, -s); g.lineTo(-n.facing * s, s); g.closePath(); }
      else { g.moveTo(0, -s * 1.2); g.lineTo(s, 0); g.lineTo(0, s * 1.2); g.lineTo(-s, 0); g.closePath(); }
      g.fill(); g.stroke();
      if (n.type === 'spear') line(-n.facing * s, 0, n.facing * s * (n.inside ? 1.4 : 2.4), 0, 2.5, INK);
      if (n.type === 'shield' || n.type === 'guard') line(n.facing * s, -s, n.facing * s, s, 3.5, INK);
      if (n.team) label(FOE[n.type], 0, s * 0.45, DARK, Math.max(8, s * 1.25));
      g.restore();
    };
    for (const n of sim.units) {
      const { x, y } = unitAt(n), s = n.inside ? 5.5 * z() : (n.type === 'boss' ? 15 : n.type === 'ram' || n.type === 'catapult' ? 11 : 8.5) * u;
      if (drag?.unit === n && drag.moved) g.globalAlpha = 0.35;
      body(n, x, y, s); g.globalAlpha = 1;
      if (n.hp < n.max) bar(x, y - s - 7, s * 2.2, n.hp / n.max, n.team ? RED : BLUE);
    }
    if (drag?.unit && drag.moved) { // 拖兵：放開後會去哪、有什麼效果
      const { unit: n, p } = drag, id = siteUnder(p), l = nearLane(p.y), why = id >= 0 && sim.crewBlock(n, id);
      const text = id >= 0 ? why || sim.cfg.site.types[sim.sites[id].type].crew[n.type] : n.home === l && n.post === null ? '留在旗下' : n.type === 'assassin' || sim.room(l) ? `回到${BF.LANES[l]}旗下` : `${BF.LANES[l]}旗下已滿`;
      body(n, p.x, p.y, 11 * z());
      const size = 13 * z(), tw = text.length * size + 16, tx = Math.max(tw / 2 + 4, Math.min(W - tw / 2 - 4, p.x)), ty = p.y < 60 ? p.y + 40 : p.y - 26;
      g.fillStyle = '#151914e8'; g.fillRect(tx - tw / 2, ty - 16, tw, 24); label(text, tx, ty + 1, why ? RED : GOLD, size);
    } else if (drag?.moved) flag(drag.x, drag.to, false);
    for (const f of fx) {
      if (f.type === 'shot') { const k = Math.min(1, f.age / 0.2), a = X(f.x), b = Y(f.y), dx = X(f.tx) - a, dy = Y(f.ty) - b, j = Math.max(0, k - 0.25); line(a + dx * j, b + dy * j, a + dx * k, b + dy * k, 2, f.team ? '#ffc3b6' : '#d4eaff'); }
      else if (f.type === 'javelin') { g.globalAlpha = 1 - f.age / 0.3; line(X(f.x), Y(f.y), X(f.tx), Y(f.ty), 4, '#fff3c4'); g.globalAlpha = 1; }
      else if (f.type === 'spiked') label('刺傷', X(f.x), Y(f.y) - 18 - f.age * 20, '#ffe08a', 14);
      else if (f.type === 'boom') { g.globalAlpha = 1 - f.age / 0.5; g.fillStyle = '#d9c8a0'; g.beginPath(); g.ellipse(X(f.x), Y(f.y), X(f.r) - X(0), 22 * u, 0, 0, 7); g.fill(); g.globalAlpha = 1; }
      else if (f.type === 'stab') label('背刺', X(f.x), Y(f.y) - 18 - f.age * 20, '#ffe08a', 14);
      else if (f.type === 'death') { g.strokeStyle = f.team ? RED : BLUE; g.lineWidth = 2; g.globalAlpha = Math.max(0, 1 - f.age / 0.6); g.beginPath(); g.arc(X(f.x), Y(f.y), 6 + f.age * 22, 0, 7); g.stroke(); g.globalAlpha = 1; }
    }
  }

  const LIFE = { shot: 0.25, javelin: 0.3, spiked: 0.9, boom: 0.5, stab: 0.9, death: 0.6 };
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000 || 0); last = now;
    if (running && !paused && !modal()) {
      acc += dt * speed;
      while (acc >= DT && !sim.over && sim.phase !== 'reward') { sim.step(DT); acc -= DT; }
      fx.forEach((f) => (f.age += dt));
    }
    if (sim) { drain(); fx = fx.filter((f) => f.age < (LIFE[f.type] || 0)); }
    if (cv.clientWidth !== Math.round(W) || cv.clientHeight !== Math.round(H)) resize();
    if (sim) hud();
    draw();
    if (running && sim.over) finish();
    else if (running && sim.phase === 'reward' && !$('reward').open) { acc = 0; openReward(); }
    requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden && running) paused = true; });
  resize(); $('start').showModal(); requestAnimationFrame(frame);
})();
