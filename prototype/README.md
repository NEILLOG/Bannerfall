# Bannerfall 守城試玩

用色塊驗證 [玩法設計 v0.8](../docs/GAME_DESIGN.md)。直接用瀏覽器打開 `index.html` 就能玩，不需安裝。

| 檔案 | 內容 |
| :--- | :--- |
| `config.js` | 全部數值與波次 |
| `sim.js` | 遊戲規則，不含畫面 |
| `game.js` | 畫面與操作 |
| `bot.js`、`balance.js` | 自動玩家，只用來檢查難度 |
| `v05/` | 上一版：兩軍對戰 |

有安裝 Node.js 時：

```bash
node --test prototype/sim.test.js      # 規則測試
node prototype/balance.js 60           # 自動玩家的通關統計
```

## 實作時決定的細節

- 弓兵和箭塔遇到同路正面的盾牌會被減傷；從高地側射不會。
- 敵人遇到兵會停下來打；攻城槌例外，會一路往前。
- 分流閘的第一個敵人會被轉走，第二個直走，依序交替。
