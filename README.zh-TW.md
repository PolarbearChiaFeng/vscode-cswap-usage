# cswap Usage (Multi-Account)

> 這是中文版。主要文件是 **[English README](README.md)**。

在 VSCode 狀態列同時顯示 [claude-swap](https://github.com/realiti4/claude-swap) 管理的**每一組帳號**的 Claude 用量。

Marketplace 上既有的用量 extension 都只顯示目前登入的那一個帳號。這一套的差別是同時看到全部 slot，等同 CodexBar 在 macOS 選單列做的事。

## 顯示方式

狀態列（一個項目）：

```
Usage ▸work 61% | home 44% · auto off       37 字
Usage ▸work 61% | home 44% · auto on        36 字
Usage ▸work 61% | home 44% · auto blocked   41 字（並轉紅底）
```

- 開頭的 `Usage` / `Remain` 是目前模式，整條只出現一次。
- 結尾的 `auto off` / `auto on` / `auto blocked` 是自動切換的狀態。**開與關都明講**，只在開啟時顯示會讓「關」變成看不見的狀態。
- `▸` 是目前啟用的帳號；啟用中的排在最左邊，帳號之間以 `|` 分隔。
- 數字是**兩個窗口中較高的那個**——那是會先卡住你的窗口，也是決定要不要切帳號的依據。
- **點擊狀態列開面板**：帳號清單、切換帳號、切換 Usage／Remain 都在裡面，結果也顯示在面板上。
- tooltip 內每個非啟用帳號另有一個快捷切換按鈕。
- 立即重新讀取改走 tooltip 的連結或命令面板 `cswap Usage: Refresh Now`。

滑過的 tooltip（長條在最左、標籤在右，所有列的百分比對齊同一欄）：

```
work — active  you@company.example

█▊░░░░░░░░  5 hours   17%  resets in 4h 35m
██▎░░░░░░░  7 days    22%  resets in 2d 19h

Last updated 15:23 (4 min ago)

home  you@personal.example

░░░░░░░░░░  5 hours    0%
███▊░░░░░░  7 days    37%  resets in 1d 16h

Last updated 15:19 (8 min ago)
```

顏色：任一帳號達 `warnThreshold`（預設 75%）轉 VSCode 警告背景色；達 `errorThreshold`（預設 90%，與 `cswap auto` 的切換門檻一致）轉錯誤背景色。帳號的 `usageStatus` 不是 `ok` 時顯示 `⚠`。**不使用任何自訂顏色**，只用 VSCode 官方提供的這兩個。

### 正向與反向

在面板內選 `Show Remain` / `Show Usage` 即可切換（或改 `cswapUsage.displayMode`）。

| 模式 | 狀態列 | tooltip 長條 |
|---|---|---|
| `used`（預設） | `Usage ▸work 22% \| home 37%`（26 字） | `██▎░░░░░░░  5 hours   22%` |
| `remaining` | `Remain ▸work 78% \| home 63%`（27 字） | `███████▊░░  5 hours   78%` |

**模式標籤掛在整條的最前面，只出現一次**，數字本身不帶任何前綴。消歧義只需要一處：帳號越多越省，而且兩種模式的欄寬完全一致，切換時 tooltip 的欄位不會左右跳動。

**一個設定同時控制數字與長條**，兩者一定同向。「數字顯示已用、長條畫剩餘」會是主動誤導，因此不提供各自調整。

**門檻設定不隨模式翻轉**：`warnThreshold` / `errorThreshold` 一律以「已用」解讀。若讓它們跟著翻，75/90 得改成 25/10，既有設定會斷，而且以後看設定要先想現在是哪個模式。所以這個模式純粹是呈現層。

反向模式有兩個固有代價，選之前要知道：

1. **危險訊號從「滿」變成「空」。** 正向模式下快撞牆是長條幾乎填滿，視覺很吵；反向模式下快撞牆是長條幾乎空白，那是視覺上最安靜的狀態。
2. **健康狀態的畫面比較重。** 反向模式下沒怎麼用 = 大片實心方塊；正向模式下沒怎麼用 = 大片空白。

### 兩種格式

| `format` | 樣貌 | 寬度 |
|---|---|---|
| `number`（預設） | `Usage ▸work 22% \| home 37%` | 26 字 |
| `full` | `Usage ▸work 5h 17% 7d 22% \| home 5h 0% 7d 37%` | 46 字 |

## 為什麼狀態列只有數字

這一版把長條從狀態列移進 tooltip，是依既有研究與官方準則的結論：

- **VS Code 官方 UX 準則**明確列出 Don't：加自訂顏色、加超過一個 status bar item。Do：用短文字標籤。因此永遠只有一個項目、只用官方顏色，這兩件事不做成設定。
  <https://code.visualstudio.com/api/ux-guidelines/status-bar>
- **狀態列擁擠是官方已知未解問題**（項目會被推出畫面外），所以寬度當硬約束處理。
  <https://github.com/microsoft/vscode/issues/117861>
- **`░▒▓` 是網點字元不是實心方塊**，並排必然露縫。水平長條的標準做法是 eighth blocks（U+258F `▏` 到 U+2588 `█`）：重複實心 `█` 再用部分寬度方塊收尾，每格多 8 級解析度，10 格等於 80 級。
  <https://mike42.me/blog/2018-06-make-better-cli-progress-bars-with-unicode-block-characters>
- **`▁▂▃▄▅▆▇█` 有實測缺陷**：U+2581、U+2584、U+2588 比其他字元窄造成間距不一致，U+2584 與 U+2588 在許多字型掉到基線以下破壞對齊，且font-dependent。狀態列用的正是非等寬 UI 字型，是問題最明顯的環境。
  <https://blog.jonudell.net/2021/08/05/the-tao-of-unicode-sparklines/>
- **sparkline 犧牲絕對精確度**，適合看相對變化，不適合單獨拿來做決定。狀態列要回答的是「哪個帳號還有額度、要不要切」——那是決定，用數字。圖形放 tooltip，那裡可以用 code block 強制等寬，eighth blocks 才會正確呈現。
  <https://www.edwardtufte.com/notebook/sparkline-theory-and-practice-edward-tufte/>
- Marketplace 上 8 套同類 extension 全部用純數字，沒有一套畫長條。

tooltip 的對齊不依賴 Markdown 表格，而是在 code block 裡按顯示寬度補齊欄位（全角字元算兩欄）——因此 `5 hours` 與 `7 days` 長度不同也不會歪。


## 設定

| 設定 | 預設 | 說明 |
|---|---|---|
| `cswapUsage.executablePath` | `~/.local/bin/cswap` | VSCode 子行程的 PATH 不一定含 `~/.local/bin`，所以預設用絕對路徑 |
| `cswapUsage.refreshIntervalSeconds` | `60` | 下限 60 秒，見下方說明 |
| `cswapUsage.format` | `number` | `number` 或 `full`，見上表 |
| `cswapUsage.displayMode` | `used` | `used`（前綴 `Usage`）或 `remaining`（前綴 `Remain`）。在面板內切換即可，不必改這裡 |
| `cswapUsage.autoSwitch` | `false` | 自動切換帳號。**預設關**，在面板內開關即可。見下方「自動切換」 |
| `cswapUsage.warnThreshold` | `75` | 轉為官方警告背景色的百分比 |
| `cswapUsage.errorThreshold` | `90` | 轉為官方錯誤背景色的百分比 |
| `cswapUsage.statusBarPriority` | `100` | 狀態列排序權重，數字越大越靠左 |

改設定會立即重繪，不需要 reload，也不會多打一次 `cswap`——重繪用的是上一次取得的資料。

## 更新頻率與「為什麼不能即時」

預設每 60 秒重新讀取一次，下限 60 秒。

**這個間隔不影響對 Claude API 的請求量。** 依 cswap 的 `poll_policy.py`，`SERVE_TTL_S = 180` 是所有讀取端共用的新鮮度地板：比它新的資料一律從本機 store 直接供應而不發請求，因此「一個 token 的最大持續請求率是 1/SERVE_TTL_S，與開了幾個介面無關」。我們呼叫得比較勤，只是更快看到 store 裡的最新值，成本是本機每次約 0.15 秒的子行程。

實測佐證：連續三次 `cswap --list --json`，`usageFetchedAt` 完全不變而 `usageAgeSeconds` 遞增（156→158→159），證明是從 store 供應、沒有重新抓取。

**因為讀取時間與資料時間會差很多，tooltip 顯示的是後者。** 每個帳號各印一行「最後更新 HH:MM（N 分前）」，用的是 cswap 回傳的 `usageFetchedAt`（該帳號最後一次真的從上游取得的時刻，轉成本地時間），不是這個 extension 呼叫 CLI 的時間——後者只代表「我什麼時候去問」。超過 10 分鐘會在該行前面加 `⚠`。

**真正的上游限制**（同一份原始碼，2026-07-11 實測記錄）：`/api/oauth/usage` 對非第一方 client 施加**每 token 每滾動 60 分鐘約 28–30 次請求**的預算。它不是有補充速率的漏桶——容量只在舊請求滿一小時後才逐一釋出，所以一次爆量會讓 token 飽和最多整整一小時，中間暫停也不會提早恢復。cswap 的目標是平均**每 3 分鐘最多 1 次請求**（20/hr vs 28–30/hr 上限），留 8–10 次/hr 給手動指令與喚醒補抓。

這代表「即時計算最新用量」在技術上做不到，而且硬要繞過 cswap 直接打 API 會有反效果：吃掉的是 cswap 與 Claude Code 共用的同一份 token 預算，觸發 429 後 cswap 會退避到最長 1800 秒，結果是數字**更舊**而不是更新。預算還是跨機器共享且沒有協調機制。

不過真正需要即時的那一刻已經被覆蓋：cswap 內建 urgent mode（`URGENT_INTERVAL_S = 60`），當啟用帳號進入切換門檻 15% 以內**且**用量確實在變動時，它自己會加速到 60 秒。這個 extension 的 60 秒輪詢剛好能立即反映那些加速更新。

## tooltip 為什麼有時要等一下才出現

那段等待不是資料造成的。`item.tooltip` 是**預先算好的** MarkdownString，滑過去時 VSCode 只是把現成內容畫出來，這個 extension 在 hover 時不執行任何運算、不呼叫 cswap、不等待網路。

等待來自 VSCode 自己的設定 `workbench.hover.delay`。在 VSCode 1.131.0 的原始碼裡它的預設值是 `pt ? 1500 : 500`——**macOS 走 1500ms 那一支**。想要立刻出現就把它調小：

```json
"workbench.hover.delay": 150
```

這是 VSCode 全域設定，會影響所有 workbench hover，不只這個 extension。

## 相容性

只解析 `schemaVersion: 1`。cswap 的 JSON 契約是 additive（新欄位可能出現，消費端應忽略未知欄位），所以新增欄位不會壞；但 `schemaVersion` 跳到 2 時這個 extension 會停止解析並在狀態列顯示提示，而不是照舊硬解出可能已經改變語意的數字。

## 面板

點狀態列（或命令面板 `cswap Usage: Open Panel`）開啟。它是 VSCode 原生的 QuickPick，出現在畫面上方中央：

```
cswap accounts — showing Usage (percentage consumed)

  ▸ work            Usage 57%   (active)
      5h 57% (3h 44m)   ·   7d 27% (2d 18h)   ·   updated 2 min ago
    home            Usage 38%
      5h 16% (4h 34m)   ·   7d 38% (1d 15h)   ·   updated 1 min ago
  ────────────────
  ⇄ Show Remain     percentage left
  ↻ Refresh now     re-read cswap (auto every 60s)
```

- 選非啟用帳號 → 切換到它。啟用中的帳號選不動。
- **面板不畫長條**。QuickPick 的 detail 只有一行，兩個窗口的 10 格長條加上百分比與重設時間會超過一行被截斷，長條反而先被犧牲。改成純文字後一行約 60 字，重設時間用括號跟在自己的窗口後面，不必再標哪個是哪個。長條留在 tooltip——那裡是 code block，空間與等寬都夠。
- `Turn auto switch ON` / `OFF` → 開關自動切換。項目本身會寫出目前狀態與後果，不必記得自己設過什麼。
- `Show Remain` / `Show Usage` → 切換顯示方向，面板即時重畫。
- **所有結果都顯示在面板標題**，不發右下角通知。原因是通知會互相覆蓋，切換後同時跳好幾個時完全讀不到。
- 切換期間面板顯示 busy 指示並保持開啟（`ignoreFocusOut`），不會自己關掉。

## 切換帳號

兩條路徑：面板內選一個非啟用帳號，或用 tooltip 內每個非啟用帳號下方的 `⇄ Switch to <別名>` 快捷按鈕。**啟用中的帳號兩邊都不給操作**，避免無意義的動作。

按下之後會跑 `cswap switch <slot> --json`，結果一律顯示在面板標題：

| cswap exit code | 面板標題 |
|---|---|
| `0` 已切換 | `Switched to X — macOS applies within ~30s (reopen the Claude Code tab to apply now)` |
| `2` 無需動作 | `Already on X — nothing changed` |
| `3` 沒有可用目標 | `Could not switch: no viable target — <原因>` |
| `1` 或其他 | `Switch failed (exit N): <原因> — see the cswap Usage output` |

每次切換的 `from`／`to`／`reason`／exit code 都寫進輸出面板，可事後回溯。切換後會立即重新讀取，讓狀態列的 `▸` 標記反映結果。

**沒有任何右下角通知。** 切換帳號、切換顯示模式、重新讀取的結果都在面板上。

### 為什麼切換是安全的

依 cswap 原始碼（`claude_locks.py`，該協定對照 claude-code 2.1.218 bundle 逐項驗證）：交換憑證時會持有 Claude Code 自己的 advisory lock（`.oauth_refresh.lock` 與 legacy `~/.claude.lock`）。這關掉了唯一的真實競爭——Claude Code 的 token refresh 是「讀憑證→網路刷新→存回」全程持雙鎖，若交換落在該窗口內會被舊帳號的新 token 覆蓋。持鎖後 Claude Code 自己的重讀會看到已交換且未過期的憑證，改為放棄刷新。

執行中的 Claude Code 也不會阻擋切換：`SessionError` 只在破壞性操作（移除帳號、覆蓋 slot、`--purge`）遇到 `cswap run` 的 session-mode 實例時才拋出。

## 自動切換（auto switch）

**預設關閉。** 在面板選 `Turn auto switch ON` 開啟，或改 `cswapUsage.autoSwitch`。狀態列結尾永遠顯示 `auto on` / `auto off`。

開啟後，每次輪詢會多跑一次 `cswap auto --once --json`。它會在啟用帳號接近上限時換到額度較多的帳號。

### 開啟前要知道的四件事

1. **它會在你不知道的時候換帳號。** 你可能正在做公司的事，它換成私人帳號，那段用量就算在私人的；macOS 約 30 秒後才真的生效，所以當下不會發現。每次自動切換都寫進 `cswap Usage` 輸出面板，下次開面板時標題也會顯示 `Auto-switched to X`。
2. **你手動切的帳號，它可能換回來。** 它只看哪個帳號還有額度，不知道你為什麼挑那一個。cswap 的 `autoswitch.cooldownSeconds`（預設 300）只擋一部分。
3. **兩個帳號都滿了它就幫不上忙。** 這時狀態列顯示 `auto blocked` 並轉紅底，面板標題寫 `Auto switch blocked: no account has quota left`。這是唯一會主動變色的自動狀態。
4. **關掉時卡住狀態會一起清掉**，紅底不會留著。

### 實作上的三個約束

- **用 `cswap auto --once`，不跑常駐 loop。** 常駐的 `cswap auto` 是前景輪詢，每個 VSCode 視窗跑一份會變成多個引擎互搶。依 cswap 的 `autoswitch.py`，`--once` 的 cooldown 與 quarantine 存在共用檔案並以檔案鎖 read-modify-write，「so cron-driven `cswap auto --once` ticks behave across processes」。
- **門檻、冷卻、策略沿用 cswap 自己的設定**（`autoswitch.threshold` / `cooldownSeconds` / `hysteresisPct` / `strategy` / `unhealthyTicks` / `model`），這個 extension 不複製一份會不同步的。
- **手動切換進行中不跑自動評估**，避免兩件事同時動憑證。
- `autoswitch.includeApiKeyAccounts` 預設排除按 token 計費的帳號，這個 extension 不提供開啟它的捷徑。

## 這個 extension 不會做的事

- 不在自動切換關閉時碰任何帳號狀態（實測：關閉時完全不執行 `cswap auto`）。
- 不讀取或碰觸 Keychain 與憑證檔案，也不直接呼叫 Claude 的 API。所有動作都是執行 `cswap` CLI。

`cswap` 反映的是共用憑證檔案的狀態，不保證等於某個特定 Claude Code 進程記憶體內實際使用的 token。因此「啟用中」標記代表憑證檔案層的狀態。

## 介面語言

extension 的所有顯示文字都是英文：狀態列、tooltip、命令名稱、設定說明、錯誤訊息。

這份 README 與程式碼註解維持中文——它們是維護用文件，不是介面。

英文化時一併換掉兩個 CJK 標點：tooltip footer 的分隔符從 `・`（U+30FB，片假名中點）改為 `·`（U+00B7），帳號分隔從全角 `｜`（U+FF5C）改為 ASCII `|` 加左右空白。兩者在英文字串裡的寬度與字重都不搭。驗證有一項專門檢查介面字串不含任何中日韓字元或全角字元。

## 開發

```bash
npm install
npm run compile
npx @vscode/vsce package        # 產生 vsix
```
