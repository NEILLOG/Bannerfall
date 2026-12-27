// 所有可調數值。距離單位：公尺；時間單位：秒。
(function (root) {
  const BF = (root.BF = root.BF || {});
  BF.CONFIG = {
    points: { start: 10, max: 10, regen: 15, regenLate: 7.5 },
    time: { late: 360, sudden: 600, suddenDrain: 0.01 },
    map: { length: 40, towerX: [15, 20, 25], laneY: [-4, 0, 5], bridge: [17, 23],
      // 路口：sign＝路標，由 tower 那座塔的主人控制；drawbridge＝吊橋，定時自動切換
      rungs: [
        { name: '路標 1', kind: 'sign', x: 12, lanes: [0, 1], tower: 0, open: true },
        { name: '路標 2', kind: 'sign', x: 28, lanes: [1, 2], tower: 2, open: true },
        { name: '吊橋 A', kind: 'drawbridge', x: 16, lanes: [1, 2], open: false },
        { name: '吊橋 B', kind: 'drawbridge', x: 24, lanes: [0, 1], open: false },
      ],
      signCooldown: 10, drawbridgeEvery: 45, drawbridgeWarn: 10 },
    castle: { hp: 3000, dmg: 20, range: 6 },
    deploy: { gap: 0.5, home: 1, barracks: 3, suppress: 5 },
    tower: {
      capture: 5, contest: 3, lock: 10, upgradeCost: 1, upgradeTime: 0, range: 6, dmg: 20, detect: 1.5,
      hp: { basic: 600, fort: 900, barracks: 600 },
      oil: { every: 3, dmg: 30, radius: 2.5 },
    },
    units: {
      shield: { name: '塔盾兵', hp: 200, dmg: 10, range: 1.5, speed: 1.0, frontBlock: 0.6 },
      bow: { name: '弩手', hp: 75, dmg: 16, range: 5, speed: 1.0, ranged: true },
      assassin: { name: '刺客', hp: 80, dmg: 15, range: 1.5, speed: 1.4, backstab: 75, reveal: 3, hunt: 10 },
    },
    hand: { size: 4, draw: 10 },
    cards: {
      wall: { name: '盾牆號令', kind: '兵種', text: '塔盾兵受傷 -30%', dur: 20, count: 2, mult: 0.7 },
      volley: { name: '強弩齊射', kind: '兵種', text: '弩手攻速 +30%', dur: 15, count: 2, mult: 1.3 },
      march: { name: '急行軍', kind: '全軍', text: '全軍移速 +30%', dur: 20, count: 2, mult: 1.3 },
      medic: { name: '戰地醫療', kind: '回血', text: '全軍回復 30% 生命', dur: 0, count: 2, heal: 0.3 },
      night: { name: '夜襲', kind: '兵種', text: '刺客到處都能隱形', dur: 15, count: 1 },
      repair: { name: '加固城牆', kind: '建築', text: '我方塔受傷 -40%', dur: 30, count: 1, mult: 0.6 },
      muster: { name: '前線動員', kind: '出兵', text: '新兵生命 +30%，兵營免等待', dur: 20, count: 1, mult: 1.3 },
      boulder: { name: '滾石機關', kind: '陷阱', text: '石橋敵兵受 60 傷害並受阻 5 秒', dur: 0, count: 1, dmg: 60, block: 5 },
    },
  };
  BF.LANES = ['上路・高地', '中路・石橋', '下路・森林'];
  if (typeof module !== 'undefined') module.exports = BF;
})(globalThis);
