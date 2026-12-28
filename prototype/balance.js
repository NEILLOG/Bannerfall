// 自動玩家的通關統計：node balance.js 60
const BF = require('./config.js'); require('./sim.js'); require('./bot.js');
const N = Number(process.argv[2]) || 60;
for (const level of ['easy', 'normal', 'hard']) for (const style of ['idle', 'straight', 'field', 'smart']) {
  let won = 0, time = 0, hp = 0, broken = 0; const lost = {};
  for (let i = 0; i < N; i++) {
    const s = new BF.Sim(BF.CONFIG, i + 1, level), b = new BF.Bot(s, style);
    while (!s.over && s.time < 3600) { b.step(0.05); s.step(0.05); s.events = []; }
    if (s.won) { won++; hp += s.castle.hp; } else lost[s.wave + 1] = (lost[s.wave + 1] || 0) + 1;
    time += s.time; broken += s.stats.broken;
  }
  console.log(level, style, `通關 ${won}/${N}`, `平均 ${(time / N / 60).toFixed(1)} 分`, `通關時主堡 ${won ? Math.round(hp / won) : '-'}`, `關口被破 ${(broken / N).toFixed(1)}`, '敗在第幾波', lost);
}
