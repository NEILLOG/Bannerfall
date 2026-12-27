// 電腦對打統計：node prototype/balance.js [場數]
const BF = require('./config.js'); require('./sim.js'); require('./ai.js');
const N = +process.argv[2] || 200, w = { 0: 0, 1: 0, draw: 0 }, times = [], sum = {};
for (let i = 1; i <= N; i++) {
  const s = new BF.Sim(BF.CONFIG, i), ais = [new BF.AI(s, 0, 'normal', i * 3), new BF.AI(s, 1, 'normal', i * 7 + 1)];
  while (!s.over) { ais.forEach((a) => a.step(0.05)); s.step(0.05); s.events = []; }
  w[s.winner]++; times.push(s.time);
  for (const p of s.players) for (const [k, v] of Object.entries({ ...p.stats, ...p.stats.units })) if (typeof v === 'number') sum[k] = (sum[k] || 0) + v / N / 2;
}
times.sort((a, b) => a - b);
const q = (p) => (times[Math.floor((N - 1) * p)] / 60).toFixed(1);
console.log({ 藍勝: w[0], 紅勝: w[1], 平手: w.draw, '時長(分) 最短/中位/最長': [q(0), q(0.5), q(1)], 兩分鐘內結束: times.filter((t) => t < 120).length, 進入驟死: times.filter((t) => t >= 600).length });
console.log('每方每場平均', Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, +v.toFixed(1)])));
