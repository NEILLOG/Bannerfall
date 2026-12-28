// 所有可調數值。距離單位：公尺；時間單位：秒。我方主堡在 x=0，敵軍從 x=40 進場。
(function (root) {
  const BF = (root.BF = root.BF || {});
  BF.CONFIG = {
    points: { start: 10, max: 10, regen: 15, waveBonus: 3 },
    army: { cap: 12, flagCap: 4, gap: 0.5, leash: 6, homeHeal: 3 },
    map: {
      length: 40, laneY: [-4, 0, 5], flag: 13, flagRange: [3, 34],
      // 關口立在主要道路上。dir 0＝直走，-1＝轉到上面那路，1＝轉到下面那路；dirs 是可切換的方向
      gates: [
        { name: '上路關口', lane: 0, x: 26, dirs: [0, 1] },
        { name: '中路關口', lane: 1, x: 17, dirs: [0, -1, 1] },
        { name: '下路關口', lane: 2, x: 26, dirs: [0, -1] },
      ],
      sites: [{ lane: 0, x: 21 }, { lane: 1, x: 13 }, { lane: 1, x: 30 }, { lane: 2, x: 21 }],
    },
    castle: { hp: 1500, dmg: 20, range: 6 },
    gate: {
      hp: 12, cooldown: 3, repair: 0.4, reach: 5.5, danger: 6, cost: 1,
      types: {
        iron: { name: '鐵閘', text: '耐久加倍', mult: 2 },
        split: { name: '分流閘', text: '每兩個敵人只轉走一個，磨損減半' },
        trap: { name: '機關閘', text: '被轉彎的敵人受 30 傷害', dmg: 30 },
      },
    },
    site: {
      cost: 1, reach: 3, danger: 6, slots: 3,
      types: {
        post: { name: '哨站', icon: '哨', hp: 350, text: '這一路的新兵改從這裡出發' },
        arrow: { name: '箭塔', icon: '箭', hp: 350, text: '沒人時只有微弱火力，進駐後依兵種變強', dmg: 6, range: 6,
          // 進駐效果：guard 每名盾兵讓塔受到的傷害乘上這個值；spear 標槍貫穿；bow 射程，可打鄰路
          guard: 0.65, spear: { dmg: 24, range: 7, cd: 2 }, bow: { range: 10 },
          crew: { shield: '塔更耐打，並吸引敵人停下來攻擊', spear: '投擲標槍，貫穿同路所有敵人', bow: '射程加倍，能支援隔壁路' } },
        spikes: { name: '拒馬', icon: '拒', hp: 600, text: '敵人減速 20%，有人進駐時減速 40%', slow: 0.8, manned: 0.6, range: 4,
          // hold 每名盾兵封路秒數；recharge 封路後的冷卻；spear 每名長槍兵對撞上來的敵人造成的傷害；bow 對減速中敵人的倍率
          hold: 3, recharge: 15, spear: 40, bow: 2,
          crew: { shield: '敵人撞上時封路，每名 3 秒', spear: '撞上來的敵人受 40 重傷', bow: '對被減速的敵人傷害加倍' } },
      },
    },
    units: {
      shield: { name: '盾兵', hp: 200, dmg: 10, range: 1.5, speed: 1.6, frontBlock: 0.6 },
      // bonus：對這些敵人傷害加倍
      spear: { name: '長槍兵', hp: 110, dmg: 16, range: 2.6, speed: 1.6, bonus: ['runner', 'boss'], mult: 2 },
      bow: { name: '弓兵', hp: 75, dmg: 16, range: 5, speed: 1.6, ranged: true },
      // special：不能直接出兵，只能用手牌召喚
      assassin: { special: true, name: '刺客', hp: 80, dmg: 15, range: 1.5, speed: 2.2, backstab: 75, reveal: 3, hunt: 9 },
    },
    // wear：被迫轉彎一次對關口的磨損
    foes: {
      grunt: { name: '步兵', code: 'g', hp: 70, dmg: 10, range: 1.5, speed: 1, wear: 1 },
      guard: { name: '盾兵', code: 's', hp: 160, dmg: 9, range: 1.5, speed: 0.8, wear: 2, frontBlock: 0.6 },
      archer: { name: '弓手', code: 'a', hp: 55, dmg: 12, range: 5, speed: 1, wear: 1, ranged: true },
      runner: { name: '刺客', code: 'k', hp: 60, dmg: 16, range: 1.5, speed: 1.6, wear: 0, straight: true },
      ram: { name: '攻城槌', code: 'r', hp: 280, dmg: 40, range: 1.5, speed: 0.6, wear: 0, siege: true, gateDmg: 2 },
      // lob：對最密集的地方投石，落地前有預警；radius 是爆炸半徑；creep 是裝填時逼近到的距離
      catapult: { name: '投石車', code: 'c', hp: 150, dmg: 45, range: 9, speed: 0.7, wear: 2, lob: true, cd: 4, creep: 5, flight: 1.4, radius: 1.8 },
      boss: { name: '攻城首領', code: 'B', hp: 1600, dmg: 35, range: 2, speed: 0.5, wear: 6 },
    },
    // 每波三路的敵人，依序進場
    waves: [
      ['', 'gggg', ''],
      ['ggggg', '', 'ggg'],
      ['', 'ssgggaa', 'gggg'],
      ['ggggaa', 'ssggc', 'kkk'],
      ['ggg', 'ssssggaaa', 'gggga'],
      ['gggggaa', 'rrggc', 'kkkgg'],
      ['ssssaaaac', 'ggggg', 'sggaaa'],
      ['kkkk', 'rrssssaaac', 'gggggaa'],
      ['ssssgggcaa', 'sggaaac', 'rrkkk'],
      ['sgggssaaac', 'Bssggaaa', 'ssssggaac'],
    ],
    wave: { first: 25, prep: 20, gap: 1.5 },
    level: { easy: 0.8, normal: 1.15, hard: 1.5 }, // 敵人生命與攻擊倍率
    hand: { size: 4, draw: 10 },
    cards: {
      wall: { name: '盾牆號令', kind: '兵種', text: '盾兵受傷 -30%', dur: 20, count: 1, mult: 0.7 },
      volley: { name: '弓箭齊射', kind: '兵種', text: '弓兵攻速 +30%', dur: 15, count: 1, mult: 1.3 },
      squad: { name: '刺客小隊', kind: '召喚', text: '2 名刺客支援敵人最多的一路', dur: 0, count: 1, units: 2 },
      medic: { name: '戰地醫療', kind: '回血', text: '全軍回復 30% 生命', dur: 0, count: 2, heal: 0.3 },
      muster: { name: '緊急徵召', kind: '出兵', text: '立刻獲得 2 點', dur: 0, count: 1, points: 2 },
      boulder: { name: '滾石機關', kind: '陷阱', text: '中路中段敵人受 60 傷害', dur: 0, count: 1, dmg: 60, zone: [15, 27] },
      mend: { name: '緊急修復', kind: '關口', text: '所有關口回復一半耐久', dur: 0, count: 1, part: 0.5 },
      seal: { name: '封閉關口', kind: '關口', text: '敵人無法通過任何關口', dur: 8, count: 1 },
      ambush: { name: '路口埋伏', kind: '關口', text: '被轉彎的敵人受 40 傷害', dur: 15, count: 0, dmg: 40 },
      fury: { name: '死守軍令', kind: '全軍', text: '全軍攻擊 +25%', dur: 15, count: 0, mult: 1.25 },
      march: { name: '急行軍', kind: '全軍', text: '全軍移速 +60%', dur: 20, count: 0, mult: 1.6 },
      masonry: { name: '加固工事', kind: '建築', text: '據點與關口不受損', dur: 12, count: 0 },
      fire: { name: '主堡火油', kind: '陷阱', text: '主堡前 8 公尺敵人受 80 傷害', dur: 0, count: 0, dmg: 80, reach: 8 },
    },
  };
  BF.LANES = ['上路', '中路', '下路'];
  if (typeof module !== 'undefined') module.exports = BF;
})(globalThis);
