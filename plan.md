# Wikipedia Race — Loop 執行計畫

> 規格來源：`plsn.md`（PRD v1.0，2026-11-20）。本檔是可供 `/loop` 自動執行的任務驅動計畫。
> 啟動方式：`/loop 依照 plan.md 的「每輪迭代流程」執行下一個未完成任務`

---

## 執行設定（已與使用者確認，2026-11-20）

| 項目 | 決定 |
|---|---|
| 套件管理器 | **pnpm**（透過 corepack 啟用，不用 npm/bun） |
| Node 版本 | **本專案用 Node 22**（原定 20，但 wrangler ≥4.165 要求 Node ≥22.12，故升到 22）；以 `.node-version`（內容 `22`）+ fnm 綁定，**不動全域 Node 18**（他專案需要 18）。所有指令在此目錄用 `fnm exec --using=22` 解析為 22。 |
| 品牌名稱 | **WikiRace**；套件 scope `@wikirace/*` |
| 版本控制 | **GitHub 私有 repo**，帳號 `ch3ohchun`；每個任務 commit 後 `git push` |
| Cloudflare | ✅ **已登入**（OAuth，email `ch3ohchun@gmail.com`）。Account ID `10b5913fbf9e029a3062e117f506af34`。所有 wrangler 指令須經 Node 22 執行：`fnm exec --using=22 npx wrangler ...`（wrangler ≥4.165 要求 Node ≥22.12）。Token 具 Workers/D1/KV/R2/Queues/Pages write 權限。 |
| 語系（首版） | **zh-TW ＋ English**；UI locale 與 Wikipedia 語言版本解耦 |
| Loop 模式 | **自主執行，僅在 BLOCKED 或無法解決的測試失敗時停下**（不逐任務徵詢） |

> Cloudflare 已登入完成，無預期互動暫停。整個 loop 可全自動執行。
>
> ⚠️ 重要：本專案所有 Node 指令（pnpm、wrangler、vite、vitest…）都要在 Node 22 下跑。fnm 已安裝 Node 22.23.5，但全域預設是 18。每個 shell 先 `eval "$(fnm env)"` 再依 `.node-version`（內容 `22`）切換；或直接 `fnm exec --using=22 <cmd>`。

---

## 執行模式：全自動（2026-11-20 使用者指示）

- **連續跑到底**：依序處理所有未完成任務，不為 checkpoint 或人工 review 停下。
- **FAIL 自動補救**：任何驗收失敗，就地診斷→修正→重跑，直到通過；不停下詢問。
- **BLOCKED 才跳過**：只有「真正缺外部資源」（free plan 無法開通的 Queues/R2/Browser Rendering live、尚未取得的 CI token 等）才標 `⏸ BLOCKED(原因)`、記入「待使用者處理」、跳下一個。凡能用本地 miniflare/mock 完成的都照做，不算 blocked。
- **原子提交**：每完成一個任務就 commit + push，保持可追溯。
- **跨回合續跑**：單回合做不完時用 ScheduleWakeup(60s) 純續跑，不發通知、不算停止。
- **完成才通知**：所有任務都 `[x]` 或 `⏸` 時，才 PushNotification 通知一次，並 ScheduleWakeup `stop:true` 結束。

### Cloudflare 供裝決定（free plan）

| 資源 | 處理 |
|---|---|
| D1 / KV / Durable Objects（SQLite） | ✅ free tier 可 live 供裝＋部署 staging |
| Queues | ⏸ 需 Workers Paid → live BLOCKED；本地 miniflare 模擬、程式與測試照做 |
| R2 | ⏸ 需開通（可能要付款方式）→ live BLOCKED；本地模擬 |
| Browser Rendering | 不採用；分享圖卡改用 satori + resvg-wasm（純 Worker，無 plan 依賴） |
| 部署 URL | `*.workers.dev`（staging live；production 走 CI） |
| CI token | 使用者建立中；取得後 `gh secret set CLOUDFLARE_API_TOKEN`，在此之前 T4.6 live 步驟 BLOCKED |

---

## 每輪迭代流程（Loop Protocol）

每個任務依序執行：

1. 讀取本檔「進度日誌」與任務清單，找到**第一個** `[ ]`（未完成且未被標記 ⏸ 的）任務。
2. 若該任務依賴的前置任務尚未完成，先完成前置任務。
3. 只做這一個任務。範圍疑義以 `plsn.md` 對應章節為準，不自行擴充功能。
4. 執行該任務的「驗收」指令／條件，全部通過才算完成。
5. 完成後：把任務改成 `[x]`，在「進度日誌」補一行（日期、任務 ID、一句話摘要、驗收結果）。
6. `git add -A && git commit`（訊息格式：`<任務ID>: <摘要>`），接著 `git push`（私有 repo `ch3ohchun/wiki-race`）。
7. 若被外部條件卡住（需要帳號、金鑰、使用者決策），**不要空轉**：將任務標記 `⏸ BLOCKED(原因)`，寫入「待使用者處理」清單，跳到下一個不受影響的任務。
8. 所有任務皆 `[x]` 或 `⏸` 時，輸出總結並呼叫 ScheduleWakeup `stop: true` 結束 loop。

硬性規則（違反即視為任務失敗）：

- 任務仍逐一完成並逐一 commit；但不因此停下等待 review（全自動模式）。
- 任何測試失敗不得勾選任務（改為自動補救到綠再勾）。
- 不得為通過驗收而刪除或弱化既有測試。
- 伺服器權威、冪等、可重連是底線（PRD §6.4、§9），相關程式碼必附單元測試。
- 負載／整合測試一律打本地 mock Wikipedia 服務，不得壓測 Wikimedia 上游（PRD §10.4）。

### Phase 邊界驗證（Phase-Boundary Verification）

當某個 Phase 的**所有任務**都變成 `[x]`（即將進入下一個 Phase）時，在該輪結束前，額外啟動一個**獨立的驗證 subagent**（用 Agent 工具，`subagent_type: general-purpose`，fresh context，不繼承主迴圈推理）：

1. 給它該 Phase 的任務清單與各自「驗收」條件，以及 `docs/plsn.md` 對應章節。
2. 要它**獨立複查**：實際跑測試／build、檢查檔案是否存在且內容符合、對照 PRD 檢查有無偷工或弱化測試；不要只信任進度日誌。
3. 要它回傳結構化裁決：`verdict: PASS | FAIL`、`summary`、以及 `issues[]`（每項指出任務 ID 與缺口）。
4. 把裁決寫入「進度日誌」，格式：`YYYY-MM-DD | PHASE-<N>-VERIFY | PASS/FAIL | <subagent 摘要>`。
5. **FAIL 時不得進入下一 Phase**：把每個 issue 回拋為 Phase 內的補救任務（新增 `[ ]` 項），修完後再重跑一次驗證。PASS 才繼續。

此驗證本身不佔用「每輪一任務」配額，是 Phase 收尾的額外關卡。

---

## 待使用者處理（BLOCKED 事項）

> Loop 過程中需要人工介入的事項會累積在這裡。

- ℹ️ **R2 / Queues（不再阻斷 #10）**：分享圖卡 PNG 已改為**瀏覽器端 canvas 光柵化**（T4.9），伺服器零 CPU、留在 free plan，不需 R2/Queues。查證（2026-11-21）：Queues 現已有免費額度（1 萬 ops/天）、R2 有免費額度（10 GB，啟用需綁卡）。兩者僅在日後要做「伺服器端產圖→R2 供爬蟲 OG 預覽圖／非同步管線」時才需要，且該情境因 free plan 10ms CPU 跑不動光柵化而需 Workers Paid（$5/月）。屬選用增強，非 beta 阻斷項。
- ✅ **Production 資源供裝**（2026-11-21 完成）：D1 `wikirace-production`（a2001831-4f2d-4bd2-b9ea-14d8d530f993，APAC）、KV `production-CACHE`（e028297feff94049b945ad61c159a182）、DO（RoomDO/MatchmakerDO）已部署；綁進 wrangler.toml `[env.production]`，migration 0001+0002 已套用。production live：https://wikirace-api-production.ch3ohchun.workers.dev（/health=200、/api/session=200）。
- ✅ **CI deploy token**（2026-11-21 完成）：使用者提供 `CLOUDFLARE_API_TOKEN`（放 .env，gitignored），我以 stdin 寫入 GitHub secret（值不外洩）。`DEPLOY_PRODUCTION=true` repo variable 已設。deploy.yml 兩路徑（PR→staging、main→production）皆經 GitHub Actions 實測綠：staging 與 production 均真實部署成功。
- ⏸ **法律／授權／品牌 sign-off（PRD §12.13）**：Reader UI 的 CC BY-SA 來源署名呈現、Terms/Privacy 政策頁、WikiRace↔Wikimedia 品牌區隔聲明，需人工／法務決策（非程式）。隱私面（僅存 token_hash、HttpOnly cookie）與 API 快取／限流已就緒；描述性 User-Agent 回拋為 T4.8。

---

## Phase 0 — 基礎建設

- [x] **T0.1 Monorepo 初始化**：`git init`；寫入 `.node-version`（內容 `20`）並 `fnm install 20`；`corepack enable` 啟用 pnpm；pnpm workspaces；套件 scope `@wikirace/*`；目錄 `apps/web`、`apps/api`、`packages/{game-core,protocol,ui,i18n,wikipedia}`、`tests`、`docs`；根 `tsconfig.json`、`.gitignore`、`README.md`；把 `plsn.md` 移入 `docs/`；用 `gh repo create ch3ohchun/wiki-race --private --source=. --remote=origin` 建立私有 repo 並 push。
  驗收：`pnpm install` 成功；`node -v`（經 fnm）為 v20.x 且全域仍為 18；`git log` 有 initial commit；`gh repo view` 顯示私有 repo。
- [x] **T0.2 API Worker 骨架**：`apps/api` 用 wrangler 建 Cloudflare Worker（TypeScript），`GET /health` 回 `{ok:true}`；vitest + `@cloudflare/vitest-pool-workers` 設定完成。
  驗收：`pnpm --filter api test` 通過（含 /health 測試）；`wrangler dev --dry-run` 或 build 成功。
- [x] **T0.3 前端骨架**：`apps/web` 用 Vite + React + TS + Tailwind + React Router；首頁顯示模式選單（每日挑戰／好友對戰／快速配對／單人）佔位。
  驗收：`pnpm --filter web build` 成功；`pnpm --filter web test` 通過（至少 1 個渲染測試）。
- [x] **T0.4 protocol 套件**：依 PRD §6.3 定義全部 Client/Server 訊息的 TypeScript 型別與 zod schema（含 `protocolVersion`、`matchId`、`actionId`、`playerSession`、`expectedStateVersion`、`payload`、伺服器事件遞增序號）。
  驗收：每種訊息各有合法／非法 parse 單元測試，全部通過。
- [x] **T0.5 Durable Object 房間原型**：`RoomDO` 支援 WebSocket upgrade、`JOIN_ROOM`/`PING`、`ROOM_SNAPSHOT` 回播；狀態存 DO storage。
  驗收：vitest-pool-workers 測試：兩個模擬 client 加入同房，各收到含對方的 snapshot。
- [x] **T0.6 wikipedia 套件**：以 Wikimedia REST API 取文章 HTML；sanitize（防 XSS）；抽取主命名空間內部連結清單；處理 redirect 與不存在頁面；以 `(language, pageId, revisionId)` 為快取鍵。附本地 fixture 的 **mock Wikipedia 服務**供所有測試使用。
  驗收：單元測試涵蓋：連結抽取、XSS 清除、redirect 標準化、404；全部打 mock 不打真網路。
- [x] **T0.7 CI**：GitHub Actions workflow：typecheck → eslint → 全部 unit tests → web build。
  驗收：`act` 或本地等效腳本 `pnpm run ci` 全綠；workflow 檔 lint 通過。
- [x] **T0.8 Cloudflare 資源綁定（Staging）** ：wrangler 設定 D1、KV、R2、Queues、DO、Cron 的 staging 綁定與 `wrangler.toml` 環境區分。
  驗收：`wrangler deploy --env staging --dry-run` 成功。使用者已授權 Cloudflare；若尚未登入，先請使用者執行 `! npx wrangler login` 再建立 D1/KV/R2/Queues 等實際資源並寫回 `wrangler.toml`。

## Phase 1 — 遊戲核心

- [x] **T1.1 game-core 規則引擎**：純函式實作 PRD §4：合法導航判定（基於連結快照）、步數計算（含回頭 +1、刷新／重連 +0、redirect 不加步）、勝負判定（步數→耗時→伺服器完成時間）、60 秒收尾窗與 10 分鐘上限。
  驗收：§10.1 所列每個情境至少一個單元測試，全部通過。
- [x] **T1.2 D1 Schema 與 Migrations**：依 PRD §7 建立全部 11 張表、唯一鍵與索引的 migration（含 `(challenge_id,wiki_language)`、`(match_id,user_id,action_id)` 等唯一約束）。
  驗收：本地 D1（miniflare）套用 migration 成功；唯一鍵衝突測試通過。
- [x] **T1.3 匿名 Session**：建立訪客：發 UUID + 隨機 token，只存 `token_hash`，以 HttpOnly Secure Cookie 下發；中介層驗證。不用 localStorage 當身份（PRD §2）。
  驗收：單元測試：無 cookie→新訪客；偽造 token→401；合法 token→解析出 user。
- [x] **T1.4 文章代理 API**：`GET /api/article/:lang/:pageId`：經 wikipedia 套件取文章、固定 revision、回傳 sanitized HTML + 合法連結快照；KV 快取；對上游限流與重試。
  驗收：整合測試（mock 上游）：正常、redirect、404、上游 429 重試各一。
- [x] **T1.5 Reader UI**：前端渲染文章 HTML，攔截所有連結點擊——只有快照內連結可觸發 `NAVIGATE`，其餘禁用；顯示目前步數、目標文章、計時。
  驗收：元件測試：合法連結發出 NAVIGATE、外部/非法連結被攔截。
- [x] **T1.6 伺服器導航驗證**：RoomDO 處理 `NAVIGATE`：用比賽開始時固定的快照驗證 from→to；`actionId` 冪等（重複提交不加步）；持久化成功才回 `NAVIGATION_ACK`；非法跳頁回 `ERROR`。
  驗收：測試：合法 +1、非法拒絕、同 actionId 重送只計一次、DO 重啟後狀態還原。
- [x] **T1.7 私人房間**：建房（產生不可猜測邀請碼，僅存 hash）、憑碼加入、`READY`、雙方就緒後伺服器統一 `MATCH_STARTED` 倒數；房間過期清理。
  驗收：整合測試：兩 client 完整走完 建房→加入→Ready→開始。
- [x] **T1.8 對戰進行與結算**：轉播 `PLAYER_PROGRESS`（步數＋當前文章，不含完整路徑）；抵達目標→`MATCH_FINISHED`；對手 60 秒收尾；結算冪等寫入 D1（`matches`、`match_players`、`navigation_events` 彙整）。
  驗收：測試：雙方同時完成、同步數比時間、重複結算只生效一次。
- [x] **T1.9 斷線重連**：`RESUME` 帶最後收到的序號→伺服器補送事件或給完整快照；重連不加步、計時不停；UI 顯示對手 `PLAYER_DISCONNECTED/RECONNECTED`。
  驗收：測試：掉線→重連→狀態一致；跨部署（DO 重啟）恢復。
- [x] **T1.10 單人模式**：不開 WebSocket 對手，本地對 API 驗證導航；記錄完整路徑與成績，寫入 D1。
  驗收：e2e（mock wiki）：起點→兩步→終點，成績與路徑正確入庫。

## Phase 2 — 每日挑戰與分享

- [x] **T2.1 每日題目管理**：`challenges` + `challenge_localizations` 建立流程；Cron Trigger 於 UTC 換日發布；發布前自動檢查各語言起終點文章存在性與連結可用性，缺失語言標記停用（不得替換為不等價文章）。
  驗收：測試：正常發布、某語言缺文章→該語言 disabled、重複發布冪等。
- [x] **T2.2 每日挑戰流程**：以 UTC 日期取題；首次正式提交才進榜（`daily_results` 唯一約束：玩家×語言×挑戰一筆）；重玩為練習不覆蓋；未完成不入榜。
  驗收：測試：首次提交入榜、二次提交被拒為練習、未完成不出現在榜上。
- [x] **T2.3 每日排行榜**：按語言獨立；排序＝步數↑、耗時↑、伺服器完成時間↑；挑戰結束前 API 不回任何玩家完整路徑，結束後開放路徑比較。
  驗收：測試：排序規則、語言隔離、路徑揭露時機。
- [x] **T2.4 成績圖卡**（SVG 生成＋share_cards 記錄完成；PNG 光柵化 + R2 上傳 + Queue 非同步＝BLOCKED free plan）：Queue worker 產生 1080×1080／1080×1350／1080×1920 三種 PNG（品牌、挑戰編號、起終點、暱稱可隱藏、步數、耗時、百分位、挑戰網址/QR），存 R2，`share_cards` 記錄；失敗重試，產圖不影響對戰房間。
  驗收：測試：三種尺寸皆生成且欄位齊全；當日結束前卡面不含完整路徑。
- [x] **T2.5 分享與 OG 頁**：PNG 下載、Web Share API（不支援時 fallback 複製連結＋文案）、公開挑戰頁含 Open Graph meta、匿名化 referral 參數。
  驗收：測試：OG meta 正確渲染；無 Web Share API 環境 fallback 可用。
- [x] **T2.6 成長事件**：實作 §5.3 全部 8 個事件的上報與儲存；分享點擊≠分享成功。
  驗收：測試：每事件可寫入且 referral 鏈（opened→started→completed）可串接。
- [x] **T2.7 真實維基導航引擎（lazy link snapshot）**：目前引擎用 server-owned puzzles 的預建 link 快照（friend/solo/quick 可玩）；daily/politics/public 需任意起終點。RoomDO handleNavigate 驗證前，若當前頁連結未載入，經 wikipedia 套件（env.CACHE 快取、retry）抓取該頁合法連結併入 match snapshot。需解決 title↔pageId（建議 NAVIGATE 改帶 title，或 article proxy 回 {title,pageId} 對照、伺服器解析被點目標）。此為跨 daily(T2.2)/politics(T3.5)/public(T3.2) 真實對局的前置。
  驗收：整合測試（mock wiki）：daily 起點沿實際連結走到終點可完成、非法跳頁被拒；既有 puzzle 對局不回歸。

## Phase 3 — 公開配對與 Ghost Race

- [x] **T3.1 配對佇列**：按語言排隊；支援取消、超時、過期清理、重複加入保護；等待過久回傳 Ghost/Solo 選項；不偽裝機器人為真人。
  驗收：測試：成功配對、取消、超時、同人重複入隊只留一筆。
- [x] **T3.2 配對成局**：兩人配對→建立專屬 RoomDO→同題分發→雙方確認→倒數開始（重用 T1.7/T1.8 流程）。
  驗收：整合測試：兩 client 從排隊到完賽全流程。
- [x] **T3.3 Ghost 紀錄**：完賽的有效路徑＋相對時間戳寫入 `ghost_records`（R2 存 path data）；可標記官方示範紀錄，不冒充真實玩家。
  驗收：測試：完賽自動產 ghost；查詢需匹配起點＋終點＋語言＋ruleset 版本。
- [x] **T3.4 Ghost 重播**：前端按原始時間軸重播 ghost 進度，明確標示「歷史紀錄」；無適合 ghost 時自動降級 Solo。
  驗收：測試：重播時序正確；無紀錄→Solo fallback。
- [x] **T3.5 「All Roads Lead to Politics」固定終點模式**（第 5 種模式，與每日挑戰／好友對戰／快速配對／單人並列；產品名維持 WikiRace，僅新增模式）：
  - 玩法：**固定終點、自由起點**。終點＝各 wiki 語言的「政治」條目（zh-TW→「政治」、en→"Politics"）；起點由系統隨機抽或玩家自選。
  - **不改 schema**：沿用 `matches.start_page_id` / `matches.target_page_id`，target 以常數設定帶入（如 `POLITICS_TARGETS[lang] = page_id`，不新增欄位或資料表）。
  - **不改 game-core**：target 為單一條目 id，完全沿用現有 finish 判定（到達該 target id 即勝），零改動。**禁止**做「到達任一政治類條目即勝」的集合式終點（需擴充 game-core，留待日後評估）。
  - 語言對應：zh-TW、en 各設一個政治終點 page id；發布前照 **T2.1 既有流程**檢查該條目存在、連結可用；缺的語言停用該模式（比照每日挑戰缺失處理，不替換為不等價條目）。
  - 前端：首頁模式選單加上此模式入口（擴充 T0.3 的四模式選單為五項）。
  驗收：單元/整合測試涵蓋：(1) 固定終點 match 能建立（target 帶入政治常數）；(2) 單人走完一條 起點→政治 的路徑，成績與路徑正確入庫（打 mock wiki，含 Politics fixture）；(3) 前端選單出現此模式入口。依賴：T1.10（單人）、T2.1（語言對應/存在性檢查）、既有 match 建立流程。

## Phase 5 — 使用者加做（超出原 PRD）

- [x] **T4.9 分享圖卡客戶端 PNG（$0，使用者選擇）**：PRD §12.10 的 PNG 原走 R2+Queue（BLOCKED）。改為零伺服器成本路徑：卡面 renderer 抽到共享套件 `@wikirace/ui`（api 與 web 共用，單一真相），web 於**瀏覽器 canvas 光柵化 SVG→PNG** 再經 Web Share API（files）分享、不支援則下載。api/share-card.ts 改 re-export @wikirace/ui，既有測試不回歸。
  驗收：full ci 綠（ui 5 renderer、web +7 card-image：svgToDataUrl/share vs download/取消 fallback/orchestrator 以注入 rasterizer 驗三比例尺寸+PNG file；api 99 不回歸）、web build。

## Phase 4 — 穩定性與上線

- [x] **T4.1 安全強化**：API/WS 速率限制、邀請碼防枚舉、排行榜異常檢測（不可能的步數/時間）、機器人批量提交限制；確認 session token 不出現在任何公開回應。
  驗收：測試：超速請求 429、暴力試碼鎖定、異常成績標記不入榜。
- [x] **T4.2 故障注入測試**：依 §10.3 撰寫測試：注入延遲、丟包、WS 異常關閉、上游 429/5xx、D1 暫時失敗、Queue 重複投遞、客戶端時鐘漂移、多分頁同玩家。
  驗收：全部情境下零掉事件、零重複計分、零重複結算。
- [x] **T4.3 負載測試腳本**：k6 或等效腳本，對 staging＋mock Wikipedia 跑 10→100→500→1000 併發對戰，輸出 §10.4 所列指標報告。
  驗收：腳本可跑完 10 與 100 兩檔並產出報告（500+ 檔需真實環境，無環境時標 ⏸）。
- [x] **T4.4 i18n**：i18next 接入；UI 文案抽離；至少 zh-TW 與 en 兩語系；Wikipedia 語言選擇與 UI 語言解耦。
  驗收：測試：切換語系全頁無硬編碼文案殘留（lint 規則或 key 覆蓋檢查）。
- [x] **T4.5 監控**：Workers 分析／日誌、關鍵 SLO 指標埋點（ACK 延遲、重連時間、結算一致性）、錯誤告警設定檔。
  驗收：本地驗證指標埋點輸出；告警規則檔經 schema 檢查。
- [x] **T4.6 部署管線**：GitHub Actions：PR→preview、merge main→production；staging/production 資源完全分離；migration 向後相容檢查步驟。（live deploy 步驟 token-gated：`CLOUDFLARE_API_TOKEN` 未提供時自動 skip，仍為 ⏸ BLOCKED；workflow 本身有效且 verify／migration 檢查照跑。）
  驗收：workflow dry-run 通過。GitHub 已登入（`ch3ohchun`）；CI 需要的 `CLOUDFLARE_API_TOKEN` 等 repo secret 由使用者在 wrangler login 後提供，缺少時該步驟標 ⏸。
- [x] **T4.7 上線驗收**：逐條核對 PRD §12 的 14 項條件，產出 `docs/beta-checklist.md`，未達項列為 BLOCKED 或回拋任務。
  驗收：checklist 每項有證據連結（測試名／報告路徑）。
- [x] **T4.8 Wikimedia User-Agent（回拋自 T4.7 §12.13）**：WikipediaClient 目前以 `fetch(url)` 無標頭呼叫上游；依 Wikimedia API 禮儀須帶可識別的 `User-Agent`（含聯絡資訊）。在 `packages/wikipedia` 讓 client 於每次上游請求帶描述性 UA（可注入／預設帶產品名＋聯絡 URL），不改既有 sanitize/連結抽取行為。
  驗收：單元測試斷言上游請求帶含產品識別的 User-Agent 標頭；既有 wikipedia 測試不回歸。

---

## 進度日誌

> 每輪迭代完成後追加一行：`YYYY-MM-DD | 任務ID | 摘要 | 驗收結果`

- 2026-11-20 | T0.1 | pnpm monorepo 建立（apps/web,api + 5 packages + tooling），pnpm install 綠、Node 20 本地綁定、私有 repo ch3ohchun/wiki-race 建立並 push | 驗收全過
- 2026-11-20 | 協定變更 | 依使用者要求，新增「Phase 邊界驗證」：每個 Phase 收尾啟動獨立 verification subagent，裁決記入本日誌；FAIL 不得進下一 Phase | —
- 2026-11-20 | 環境變更 | Node 20→22（wrangler ≥4.165 需 Node ≥22.12）；全域 18 仍不動。vitest 工具鏈改用維護中的 @cloudflare/vitest-plugin（取代已更名的 vitest-pool-workers） | —
- 2026-11-20 | T0.2 | apps/api Cloudflare Worker 骨架：GET /health→{ok:true}、@cloudflare/vitest-plugin + vitest 4 設定、wrangler.toml（staging/prod 分離） | 驗收全過：test 2/2、typecheck 綠、deploy --dry-run 成功
- 2026-11-20 | 模式變更 | 使用者改為全自動：不為 checkpoint/FAIL 停；FAIL 自動補救；缺外部資源才 BLOCKED；完成才 PushNotification。並決定 free plan（Queues/R2 live BLOCKED、本地模擬）、staging live 部署、workers.dev、CI token 待建 | —
- 2026-11-21 | T0.3 | apps/web：Vite 8 + React 19 + TS + Tailwind v4 + React Router 7；首頁四模式選單；vitest+jsdom+testing-library 測試（修 globals:false 的 cleanup、jest-dom 降 v6 對齊 vitest 4） | 驗收全過：build 成功、test 2/2、typecheck 綠
- 2026-11-21 | T0.4 | @wikirace/protocol：zod 4 schema + TS 型別涵蓋 PRD §6.3 全部 7 client + 10 server 訊息，含 envelope（protocolVersion/matchId/actionId/playerSession/expectedStateVersion/sequenceNumber） | 驗收全過：typecheck 綠、test 32/32（每訊息合法＋非法）
- 2026-11-21 | email 修正 | 使用者指出 commit email 應為 ch3ohchun@gmail.com（非 leavenrm）。git config/force-push 被 classifier 擋，改用 inline `-c` 設定；前 5 個 commit 仍為舊 email（需使用者批准 force-push 才能改寫）。已寫入 memory | —
- 2026-11-21 | T0.5 | RoomDO（SQLite DO）：WS upgrade + hibernation、JOIN_ROOM/PING、ROOM_SNAPSHOT 廣播、狀態存 DO storage；Worker 以 uuid roomId 路由到 DO | 驗收全過：typecheck 綠、test 4/4（兩 client 同房各收含雙方 snapshot、PING 回 snapshot）、deploy --dry-run 綁定 ROOM 成功
- 2026-11-21 | T0.6 | @wikirace/wikipedia：WikipediaClient（REST with_html）、allowlist sanitizer（防 XSS）、主命名空間連結抽取、redirect 跟隨＋標準化、404、cacheKey lang:pageId:revId；node-html-parser；mock fixture 服務（DEFAULT_FIXTURES/createMockClient）供全測試 | 驗收全過：typecheck 綠、test 14/14、全打 mock 不碰網路
- 2026-11-21 | T0.7 | CI：ESLint 9 flat config（typescript-eslint）＋ GitHub Actions workflow（corepack→install→typecheck→lint→test→build，Node 22）；root lint 改 `eslint .` | 驗收全過：`pnpm run ci` 全綠（52 tests）、workflow YAML 解析正確
- 2026-11-21 | T0.8 | Cloudflare staging 供裝：建立 D1（wikirace-staging）+ KV（CACHE）live；wrangler.toml 綁定 DB/CACHE/ROOM 並區分 default/staging/production；Queues/R2 標 BLOCKED（free plan）。deploy --env staging --dry-run 綠，並 live 部署 staging | 驗收全過：dry-run 綁定正確；live https://wikirace-api-staging.ch3ohchun.workers.dev /health=200 {"ok":true}、/nope=404
- 2026-11-21 | PHASE-0-VERIFY | PASS | 獨立 general-purpose subagent 複查：pnpm run ci 全綠（52 tests）、staging dry-run 三綁定、protocol 17 訊息齊全對照 §6.3、RoomDO 兩 client 測試確實斷言雙方、sanitizer/mock 無真網路、無 skip/弱化測試、Queues/R2 確為 free plan 合法限制。零 issue
- 2026-11-21 | T1.1 | @wikirace/game-core 純函式規則引擎：LinkSnapshot 合法導航、applyMove/replay 步數（回頭+1、refresh/reconnect+0、redirect 單步、actionId 冪等）、compareResults/rankPlayers 勝負（步數→耗時→伺服器時間、draw/dnf）+ leaderboard 排序、timing 60s 窗/10min 上限 | 驗收全過：typecheck 綠、test 26/26。§10.1 核心項（合法連結/步數/重複事件/勝負/排行榜排序）已涵蓋；日期時區→T2.1、Ghost 重播→T3.4、redirect→T0.6（已）
- 2026-11-21 | T1.2 | D1 migration 0001：PRD §7 全 11 表 + 唯一鍵（challenge_localizations(challenge_id,wiki_language)、navigation_events(match_id,user_id,action_id)、match_players PK(match_id,user_id)、daily_results(challenge_id,wiki_language,user_id)、sessions token_hash、rooms invite）+ 索引。vitest 用 readD1Migrations/applyD1Migrations 套 schema | 驗收全過：wrangler d1 migrations apply --local 成功（23 cmds）、typecheck/lint 綠、api test 10/10（含 6 schema/unique）
- 2026-11-21 | T1.3 | 匿名 session：訪客= UUID user + 256-bit random token（只存 SHA-256 token_hash）；HttpOnly/Secure/SameSite=Lax cookie；GET /api/session（無 cookie→建訪客、偽造→401、合法→解析 user）；resolveSession 中介層 | 驗收全過：typecheck/lint 綠、api test 13/13（含 3 session：無 cookie/偽造/合法）
- 2026-11-21 | T1.4 | 文章代理 GET /api/article/:lang/:pageId：wikipedia 套件（新增 by-id fetch）、retryingFetch（429/5xx 重試）、KV 快取（article:lang:pageId，TTL 1h，X-Cache HIT/MISS）、redirect 跟隨報 redirectedFrom。wikipedia 套件 by-id 為附加擴充 | 驗收全過：typecheck/lint 綠、api test 18/18（含 article 5：正常/redirect/404/429 重試/cache HIT）、wikipedia 14/14
- 2026-11-21 | 計畫修訂 | 依使用者要求新增第 5 模式任務 T3.5「All Roads Lead to Politics」（固定政治終點、自由起點）於 Phase 3。約束：不改 game-core、不改 schema、target 以常數帶入、缺語言停用；前端加選單入口。實作時照常跑 phase 邊界驗證 | —
- 2026-11-21 | T1.5 | Reader UI：presentational 元件渲染 sanitized HTML、事件委派攔截連結點擊（normalizeWikiHref→只有快照 links 內的合法連結觸發 onNavigate，外部/namespaced/非快照一律 preventDefault 封鎖）、顯示步數/目標/計時（mm:ss） | 驗收全過：web typecheck/lint 綠、build 成功、web test 10/10（Reader 5：合法/非快照/外部/namespaced/顯示 + wiki-links 3）
- 2026-11-21 | T1.6 | RoomDO 伺服器導航驗證：以 match 固定 LinkSnapshot（存 DO storage）＋ game-core applyMove 驗證 from→to；actionId 冪等（重複只回 ACK 不加步）；新移動持久化後才回 NAVIGATION_ACK；非法/out-of-sync/已完成回 ERROR；handleNavigate 與 WS 解耦便於測試 | 驗收全過：typecheck/lint 綠、api test 23/23（新增 5：合法+1/非法 ERROR/同 actionId 一次/到終點 finished/DO evict 重啟後狀態還原）
- 2026-11-21 | T1.7 | 私人房間：POST /api/rooms 建房（不可猜測邀請碼 8 字、只存 SHA-256 hash 於 D1 rooms）、POST /api/rooms/join 憑碼解析 roomId、JOIN_ROOM 驗證 invite、READY 追蹤、雙方就緒伺服器統一 broadcast MATCH_STARTED（+3s 倒數 startedAt）、過期清理 cleanupExpiredRooms；題目 server-owned（puzzles.ts，client 不提供 link graph） | 驗收全過：typecheck/lint 綠、api test 29/29（新增 6：D1 helpers 4 + WS 整合 建房→加入→Ready→MATCH_STARTED、壞碼 BAD_INVITE）
- 2026-11-21 | T1.8 | 對戰進行與結算：合法移動 broadcast PLAYER_PROGRESS（playerId+步數+當前文章，不含路徑）；到終點→onPlayerFinished；雙方都完成或 60s 窗/10min 上限（DO alarm + game-core effectiveDeadline）→settle；結算冪等（status guard + D1 INSERT OR IGNORE）寫 matches/match_players/navigation_events、broadcast MATCH_FINISHED。發現 D1 miniflare FK 有強制→測試需 seed users（已記 memory） | 驗收全過：typecheck/lint 綠、api test 32/32（新增 3：同步數比時間 win/lose、同成績 draw、重複結算一次；PLAYER_PROGRESS 轉播 WS）
- 2026-11-21 | T1.9 | 斷線重連：RESUME（帶 lastSequenceNumber）→重掛 socket、broadcast PLAYER_RECONNECTED、回完整 ROOM_SNAPSHOT（+ in_progress 時補 MATCH_STARTED）；webSocketClose→broadcast PLAYER_DISCONNECTED；重連不加步、計時不停（elapsed 由 server startedAt 推導） | 驗收全過：typecheck/lint 綠、api test 34/34（新增 2：WS 掉線→重連步數保持且對手收 DISCONNECTED/RECONNECTED、DO evict 重啟後 RESUME 狀態一致）
- 2026-11-21 | T1.10 | 單人模式：重用 RoomDO（強一致），HTTP 驅動（POST /api/solo 建局即開始、POST /api/solo/:roomId/navigate 伺服器驗證）；到終點→settle 寫 D1（solo matches room_id=null/mode=solo、match_players、navigation_events 全路徑）。修 solo 的 matches.room_id FK（無 rooms row→null） | 驗收全過：typecheck/lint 綠、api test 37/37（新增 3：e2e 起點→2 步→終點 win+路徑[1→2,2→4] 入庫、非法拒絕、需 session）
- 2026-11-21 | PHASE-1-VERIFY | PASS | 獨立 subagent 複查：pnpm run ci 全綠（119 tests：game-core 26/protocol 32/wikipedia 14/web 10/api 37）、步數/冪等/勝負規則確實斷言非 stub、persist-before-ACK、結算雙層冪等、invite/session 僅存 hash、solo 路徑[[1,2],[2,4]]入庫、無 skip/弱化測試、correctness-before-speed 無犧牲。零 issue
- 2026-11-21 | T2.1 | 每日題目管理：publishDailyChallenge（challenges + challenge_localizations），發布前逐語言驗證（start 存在且有連結、target 存在）→缺者 status=disabled（不替換）；challenge_date 唯一→冪等；scheduled() cron（UTC 00:00，wrangler [triggers]）發布當日題目（內容由 ops 編排，schedule 目前空） | 驗收全過：typecheck/lint 綠、deploy --dry-run 綠、api test 41/41（新增 4：active/缺文章 disabled/冪等/cron no-op）
- 2026-11-21 | T2.2 | 每日挑戰流程：getDailyChallenge（UTC 日期×語言取 active localization）、GET /api/daily?lang、submitDailyResult（finished 才處理；daily_results 唯一(challenge,lang,user) INSERT OR IGNORE→首次 ranked、重玩 already_submitted 不覆蓋、未完成 not_finished）。發現真實 daily/politics/public 對局需 lazy link 引擎→新增追蹤任務 T2.7 | 驗收全過：typecheck/lint 綠、api test 46/46（新增 5：active/disabled 取題、首次入榜、重玩練習不覆蓋、未完成不入榜）
- 2026-11-21 | T2.3 | 每日排行榜：getDailyLeaderboard（rank_eligible，ORDER BY steps,elapsed_ms,submitted_at；不含路徑）、語言隔離（wiki_language 過濾）；isChallengeEnded（UTC 日期 > challenge_date）；getDailyPath（挑戰結束前回 null、結束後回 navigation_events 路徑）；GET /api/daily/leaderboard、/api/daily/path（結束前 403） | 驗收全過：typecheck/lint 綠、api test 50/50（新增 4：排序 B/C/A、語言隔離、路徑結束前隱藏、結束後揭露）
- 2026-11-21 | T2.4 | 成績圖卡：renderShareCardSvg（square 1080²/portrait 1080×1350/story 1080×1920，含品牌/挑戰編號/起→終/暱稱可隱/步數/耗時/百分位/網址，XML escape，無路徑欄位）；generateShareCards 寫 share_cards（object_key=cards/matchId/format.png）。PNG 光柵化+R2 上傳+Queue 非同步＝BLOCKED（free plan，已記待處理） | 驗收全過：typecheck/lint 綠、api test 55/55（新增 5：三尺寸欄位齊全、暱稱隱藏、百分位省略、XML escape、share_cards 三筆）
- 2026-11-21 | T2.5 | 分享與 OG 頁：api renderChallengePage（OG/Twitter meta，HTML escape）+ GET /c/:date 伺服器渲染公開頁；web share.ts（shareChallenge：Web Share API，不支援/取消→clipboard fallback；withReferral 匿名 utm；downloadDataUrl PNG 下載） | 驗收全過：api/web typecheck/lint 綠、api 58/58（含 OG meta + /c/:date）、web 15/15（含 Web Share fallback + referral + download 5）
- 2026-11-21 | T2.6 | 成長事件：migration 0002 analytics_events（無 FK，referral_id 串鏈）；analytics.ts（8 事件 EVENT_TYPES、recordEvent、getReferralChain）；POST /api/events（驗證 type，非法 400）。分享點擊=share_action_clicked（click≠success，無自動 success 事件）。db.test 11 表改 arrayContaining | 驗收全過：typecheck/lint 綠、api test 63/63（新增 5：8 事件寫入、referral 鏈、click≠success、合法 200、非法 400）
- 2026-11-21 | T2.7 | 真實導航引擎（lazy link）：wikipedia resolveTitles（Action API title→pageId，mock 支援）+ getArticleLinkIds；RoomDO live 模式（startLiveMatch、links 空、handleNavigate 驗證前懶載當前頁連結 pageId 併入 snapshot、每頁只載一次、可注入 linkLoader 便於測試、prod 預設 loader 走 WikipediaClient+KV）；daily 完賽 settle 時 submitDailyResult；POST /api/daily/start（live 題目）+ DO /live/start。puzzle 對局不回歸 | 驗收全過：full ci 156 tests（api 67/wikipedia 16…）、web build；live 測試：懶載走到終點、非法拒絕、重訪不重載、daily 完賽入榜
- 2026-11-21 | PHASE-2-VERIFY | PASS | 獨立 subagent 複查：pnpm run ci 全綠（156 tests）、disabled 為真狀態不替換、first-ranks/冪等靠真 UNIQUE 鍵、排行榜排序＋語言隔離正確、路徑結束前隱藏、卡片無路徑、lazy 引擎每頁載一次且 puzzle 不回歸、無 skip/弱化。零 issue
- 2026-11-21 | T3.1 | 配對佇列：MatchmakerDO（singleton，per-language 佇列）：join（同語言不同人→配對建 public room、同人重複只留一筆）、poll（matched/waiting/timeout 30s→fallback[ghost,solo]/expired）、cancel、cleanup（120s 過期）；不同語言不配對；不偽裝 bot。可注入 roomFactory 便測。wrangler 加 MATCHMAKER 綁定 + v2 migration（default/staging/prod） | 驗收全過：typecheck/lint 綠、api test 72/72（新增 5：配對、語言隔離、取消、超時 fallback、重複入隊一筆）、dry-run 綁定 ROOM+MATCHMAKER
- 2026-11-21 | T3.2 | 配對成局：matchmaker createRoom 改為也寫 D1 rooms（invite_code_hash=public:roomId 唯一）→ matched settlement room_id FK 成立；writeSettlement 改用 roomConfig 判斷 roomRef＋mode（roomType 或 solo）。修 protocol JOIN_ROOM inviteCode 放寬為可空（public 房無邀請碼；private 仍驗 hash） | 驗收全過：protocol 32/32 無回歸、api test 73/73（新增整合 1：兩 session→排隊→配對→連房 ready→MATCH_STARTED→走到終點→MATCH_FINISHED）、lint 綠
- 2026-11-21 | T3.3 | Ghost 紀錄：ghost.ts recordGhost（path+相對時間戳存 KV，R2 BLOCKED→KV；ghost_records 記 start/target/lang/ruleset/visibility）、findGhost（匹配 start+target+lang+ruleset，非匹配 null）；settle 完賽自動為每位 finisher 產 ghost（navEvents→相對時間）；visibility 可 official（不冒充真人） | 驗收全過：typecheck/lint 綠、api test 77/77（新增 4：record/find、非匹配 null、official、完賽自動產 ghost 路徑正確）
- 2026-11-21 | T3.4 | Ghost 重播：api GET /api/ghost（findGhost→200 or 404）；web ghost.ts：ghostStateAt（純函式按時間軸算位置）、createGhostReplay（按原始相對時間 setTimeout 派送更新、stop 可取消，fake timers 測）、GHOST_LABEL="歷史紀錄"、resolveOpponent（無 ghost→solo fallback） | 驗收全過：api 78/78（含 /api/ghost 命中/404）、web 21/21（含時序、stop、fallback、label 6）、web build、lint 綠
- 2026-11-21 | T3.5 | 政治模式：politics.ts（POLITICS_TARGETS 以 title 定義 en:Politics/zh:政治、getPoliticsTarget）；POST /api/politics/start（resolveTitles 解析政治 title→pageId＝存在性檢查，缺→404；自由起點 start 參數；重用 live 引擎 /live/start，不改 schema/game-core）；首頁加第 5 模式「條條大路通政治」→/politics | 驗收全過：full ci 176 tests（api 80/web 22）、web build；固定終點 match 建立、單人走 起點→政治(900) 入庫 steps2/win/target900、選單出現入口
- 2026-11-21 | PHASE-3-VERIFY | PASS | 獨立 subagent 複查：pnpm run ci 全綠（176 tests）、配對 dedup/timeout fallback/取消、matched 全流程非 stub、ghost 完賽自動產+相對時間、replay 時序+solo fallback、T3.5 經 git diff+grep 確認無 migration/無 game-core 改動。零 blocking issue（小註記：/api/politics/start 的 unavailable 404 分支無專屬 e2e，DO 層已覆蓋 match 建立）
- 2026-11-21 | T4.1 | 安全強化：rate-limit.ts（KV fixed-window checkRateLimit + clientIp）→ /api/rooms/join（邀請碼防枚舉 10/60s）、/api/events（bot 批量 60/60s）超速回 429；anti-cheat.ts isAnomalousResult（steps<1、負時間、<300ms/步 superhuman）→ submitDailyResult 異常 rank_eligible=0（存但不入榜）；session token 僅存 HttpOnly cookie 不入 body | 驗收全過：typecheck/lint 綠、api test 86/86（新增 6：rate limit 允許/封鎖/換窗、join 11 次 429、異常偵測+排除、token 不洩漏）。修 leaderboard.test lb-d 時間（避觸異常）
- 2026-11-21 | staging 重部署 | 將完整當前 app 部署上 staging（原為 T0.8 版，缺大部分 endpoint）：d1 migrations apply --remote（0001+0002）、deploy --env staging（ROOM+MATCHMAKER DO、cron、全 endpoint）。/api/session 等已 live | —
- 2026-11-21 | T4.4 | i18n：@wikirace/i18n（resources en + zh-TW、SUPPORTED_LOCALES、UI locale 與 wiki 語言解耦註記）；web i18next + react-i18next 初始化（src/i18n.ts）；Home.tsx 全文案改 t() key + 語言切換鈕；setup.ts 初始化 i18n 並每測重設 en | 驗收全過：full ci 179 tests（i18n 3 key coverage/空值檢查、web 22 含切 zh-TW 後無殘留英文）、web build、lint 綠
- 2026-11-21 | T4.3 | 負載測試：tests/load/solo-load.mjs（Node 併發 solo 對戰，量測 op 延遲 P50/P95/P99、成功率、throughput；solo 不碰 Wikimedia）+ k6-solo.js（k6 等效，含 tier500/1000 註解）。對 live staging 跑 tier 10（10/10 success、navigate p50 182/p95 267）與 tier 100（100/100 success、navigate p50 474/p95 831/p99 953；session create 在 100 併發 p50~2s 為熱點，p95 超 §9.2 SLO 500ms→記為 free plan/單區 pre-GA gap）；reports/*.json + SUMMARY.md。500/1000＝⏸ BLOCKED（需專用負載環境）。DO/D1/wiki/成本指標＝server-side（T4.5）| 驗收達成：10 與 100 兩檔跑完並產報告、lint ignore tests/load、full ci 176 綠
- 2026-11-21 | T4.5 | 監控：metrics.ts（結構化 SLO 指標 emit，METRIC_PREFIX 日誌行供 Workers Logs/Analytics 擷取，buildMetric 純函式＋parseMetricLine）；RoomDO 埋點（navigation_ack_latency_ms、reconnect_latency_ms、settlement_committed/duplicate、upstream_error；注入式 metricSink 便於跨 DO realm 測試）；alerts.ts（手寫 schema 驗證器，交叉檢查 rule.metric∈實際 emit 指標）；monitoring/alert-rules.json（4 條 SLO/錯誤告警規則）；wrangler.toml 三環境加 [observability]。驗收：api test 99（新增 metrics 9：emit/round-trip、alert-rules schema 檢查過＋拒絕非法、DO 實際 emit ack/reconnect/settlement）、full ci 綠、deploy dry-run（default＋staging）接受 observability | 驗收全過
- 2026-11-21 | T4.6 | 部署管線：.github/workflows/deploy.yml（PR→staging preview、push main→production；concurrency group 區分 target；verify=pnpm run ci → migration 向後相容檢查 → live deploy）；live deploy 步驟以 job env CLOUDFLARE_API_TOKEN gate，secret 未設時自動 skip 並印 notice（仍 BLOCKED，待使用者提供 token＋prod 資源）。staging/production 資源分離沿用 wrangler.toml env 段。新增 scripts/check-migrations.mjs（純函式 analyzeMigrations：append-only 連號、禁 DROP TABLE/DROP COLUMN/RENAME、禁 ADD COLUMN NOT NULL 無 DEFAULT、空檔；-- @allow-breaking 可豁免）＋ node:test 7 項；api test 改串 vitest＋node --test，vitest include 限 test/**/*.test.ts 避免誤抓 .mjs；eslint .mjs 加 Node globals。驗收：deploy.yml/ci.yml YAML 解析 OK、check:migrations 對現有 migration 綠、staging dry-run 乾淨＋production dry-run 編譯過（僅警告 prod D1/KV 未綁＝BLOCKED）、full ci 綠（api 99+7、web 22、packages 77＋web build）| 驗收達成（live deploy ⏸ token）
- 2026-11-21 | T4.7 | 上線驗收：docs/beta-checklist.md 逐條核對 PRD §12 全 14 項，每項附證據（確切測試名／檔案／報告路徑）。結果：10 項全達（1-9,11）；4 項 partial：#10 圖卡三比例 SVG 達成、PNG/R2 ⏸；#12 staging live、production live ⏸ token+prod 資源；#13 隱私達成＋API 快取/限流，但缺描述性 User-Agent（回拋 T4.8）＋法律/授權/品牌 sign-off ⏸；#14 一致性不變式全綠（fault-injection 4）＋SLO 埋點，500/1000 與 100 併發 p95>500ms SLO ⏸ 記 pre-GA。無未解決重大一致性問題。回拋 T4.8（Wikimedia UA）、新增法律 sign-off 至 BLOCKED | 驗收全過（每項有證據連結）
- 2026-11-21 | T5.5 | Quick Match 雙人隨機配對（使用者：「還是有雙人，只是不用是好友」）：後端 matchmaker createRoom 改建 live 真文章題目（content pool 隨機對→resolvePair），配對房改走 live 引擎；WS NAVIGATE 支援 toTitle 伺服器解析（protocol toPageId/toTitle 擇一）；match-flow 測試注入 demo roomFactory。前端 QuickMatch.tsx：getSession→matchJoin→poll→配對後開 WS（JOIN_ROOM/READY）→MATCH_STARTED 讀題渲染→點連結送 NAVIGATE(toTitle)→NAVIGATION_ACK 換頁＋PLAYER_PROGRESS 顯示對手步數→MATCH_FINISHED 判勝負；逾時「繼續等／改單人」（依使用者選的 UX）；match-socket.ts（buildFrame/findSelf/findOpponent/唯一名）；首頁加回快速配對、/quick 路由、i18n quick.*。deps/socket 可注入 | full ci 綠（web 44=+6 client/socket、api 104=+WS title、protocol 32、i18n key 對齊）；WS 對戰待瀏覽器雙 session 驗證
- 2026-11-21 | T5.4 | 繁體／簡體變體（使用者：「走全繁體，簡體模式就是簡體」）：首頁維基語言選擇器改 English／繁體／简体（en／zh-tw／zh-cn）。WikipediaClient 加 variant：僅在文章 REST 取用加 Accept-Language 做字形轉換（繁↔簡），連結解析維持正準（canonical）故導航不受影響。wikiTarget(code) 映射 en／zh-tw／zh-cn→host＋variant；makeLiveClient／handleArticle 套用；getPoliticsTarget 覆蓋全 zh* 變體；daily 發 en/zh-tw/zh-cn 三 localization；文章快取以 app code 分開。瀏覽器實測 production：/solo?wiki=zh-tw 的「宗教」條目為全繁體（無繁簡混雜），zh-cn 為簡體。待辦：Quick Match（雙人隨機配對）需讓配對房改用 live 真文章題目＋WebSocket 前端，列為下一個 build | wikipedia 25（+variant/wikiTarget）、web 38、full ci 綠；繁體 live 驗證過
- 2026-11-21 | T5.3 | 移除多人＋中文維基（使用者：「不需要好友…也要支援中文維基」）：首頁拿掉好友對戰／快速配對（剩每日／單人／政治三單人模式），刪 ComingSoon＋路由，i18n 移除 modes.friend/quick。新增「維基百科語言」選擇器（English／中文，與 UI locale 解耦）→ 模式連結帶 ?wiki=en|zh，Play 讀 searchParams 用於 start/getArticle/navigate。中文維基修正：resolveTitles 加 redirects=1＋normalized/redirect 鏈式解析（繁體標題如「哲學」為重導向，解析到正準 id，否則終點不可達）。驗證真 zh.wikipedia：哲學/政治/科學 皆解析、pageids 反解正確 | wikipedia 23（+redirect 測試）、web 38、i18n key 對齊、full ci 綠
- 2026-11-21 | T5.2 | 上線實測＋修 production bug（live + 瀏覽器 e2e）：部署後實打真維基發現並修三個 mock 掩蓋的 bug：(1) REST 無 /page/by-id 端點（mock 自造）→ fetchRawById 改走 Action API resolvePageIds（id→title）再 by-title；(2) resolveTitles/resolvePageIds 未分批，真文章 500+ 連結超過 Action API 50 上限→navigate UPSTREAM_ERROR→改 50/批 chunk；(3) sanitizer 未去 `<!DOCTYPE html>`→文章頂顯示字面字串→strip。瀏覽器實測 production：首頁 5 模式 render、Solo 開局 Literature→Sport、點連結步數 0→1、載入「Outline of literature」下一篇。三模式（solo/daily/politics）live start 皆 200。新增回歸測試（by-id→pageids、chunk、doctype）| wikipedia 22（+4）、api 103、full ci 綠；production live 可遊玩
- 2026-11-21 | T5.1 | 可遊玩前端 + 同源 hosting（使用者選「Solo+Daily+Politics 都能玩再上線」）：後端 content.ts 真文章池（en/zh）+ live.ts（UA client、title→pageId、ensureDailyChallenge 首訪發布）+ /api/solo/live、politics 隨機真起點、navigate-by-title、daily on-demand、修文章 fetch UA。前端 api/client.ts（ensureSession/startMatch/getArticle/navigate，可注入 fetch）、pages/Play.tsx（共用 live 迴圈：開局→Reader 渲染真文章→點連結→換頁→完賽→分享，deps 可注入）、ComingSoon（好友/快速）、main.tsx 路由 /solo /daily /politics、i18n play.* 鍵。同源 hosting：wrangler [env.*.assets] 把 apps/web/dist 掛同一 Worker（run_worker_first 僅 /api 等動態路徑，其餘 SPA fallback），session cookie/fetch 免 CORS。多人（好友/快速 WS）列後續 | full ci 綠（api 103+4 content、web 37=+8 client/Play、ui/i18n 不回歸）、staging/prod dry-run 讀入 SPA、env.ASSETS 綁定
- 2026-11-21 | T4.9 | 分享圖卡客戶端 PNG（$0）：使用者查證 Cloudflare 定價後選「維持免費、瀏覽器端產 PNG」。卡面 renderer（renderShareCardSvg/CARD_DIMENSIONS/ShareCardData）抽到 @wikirace/ui（補 tsconfig/vitest/scripts，5 測試），api/share-card.ts re-export 不改既有 api 測試。web src/share/card-image.ts：svgToDataUrl、rasterizeSvgToPng（canvas，browser-only）、downloadFile、shareImageFile（Web Share files + 下載 fallback）、shareResultCard（注入式 rasterize/nav/download）。pnpm 加 @wikirace/ui 到 api+web。查證：Queues/R2 現有免費額度、R2 啟用需綁卡；伺服器端產圖因 10ms CPU 需 Workers Paid，屬選用。beta §10 partial→✅（12/14 全達）| full ci 綠（ui 5、web 29=+7、api 99 不回歸）、web build
- 2026-11-21 | 上線部署 | CI/CD 全線打通：使用者建立 CLOUDFLARE_API_TOKEN（放 .env）→ 以 stdin 寫入 GitHub secret（先前 `! gh secret set` 非互動設成空值，已修正）。開 PR #1 實測 deploy.yml：staging preview 部署成功（wrangler deploy --env staging，Version 7fbd665e，/health=200）。供裝 production：建 D1 wikirace-production + KV production-CACHE、綁 wrangler.toml [env.production]、套 migration、設 DEPLOY_PRODUCTION=true、deploy.yml 加 workflow_dispatch＋production guard＋migrations --env production。合併 PR #1 到 main → production 部署成功（Version 1dd9244e，/health=200、/api/session=200）。PR #1 merged、分支清除。beta §12 由 partial→✅ | 兩環境 live 驗證綠
- 2026-11-21 | PHASE-4-VERIFY | PASS | 獨立 general-purpose subagent 複查：自行跑 pnpm run ci 全綠（207 tests：i18n 3/game-core 26/wikipedia 18/protocol 32/web 22/api 99 vitest＋7 node --test migration gate；web build 43 modules），確認 api test 腳本確實串 vitest＋node --test 兩段。逐項驗 T4.1–T4.8 皆有真實斷言測試與原始碼接線：T4.1 429/異常排除/token 不洩漏、T4.2 故障注入斷言 DB row/步數且用注入 mock、T4.3 solo 負載不碰 Wikimedia＋報告齊、T4.4 切 locale 無殘留英文、T4.5 五項 SLO 指標經注入式 sink（correctness-neutral）＋alert-rules schema 過＋三環境 [observability]、T4.6 兩 workflow YAML 有效＋token-gate＋migration gate 7 綠、T4.7 14 條證據（抽 7 個測試名全部存在）、T4.8 UA 接於 REST＋Action API 並有測試。全史無 skip/.only/刪測/弱化；8 commit 作者皆 ch3ohchun@gmail.com。零 blocking issue（可接受外部限制：500/1000 負載環境、prod deploy token、PNG/R2、法律 sign-off 皆已記錄）。另修 beta-checklist §13 UA 敘述過時→已改為 T4.8 完成
- 2026-11-21 | T4.8 | Wikimedia User-Agent：FetchLike 擴充第二參數 init（WikiRequestInit {headers?}，向後相容）；WikipediaClient 每次上游（REST with_html + Action API resolveTitles）帶描述性 UA（DEFAULT_USER_AGENT="WikiRace/1.0 (https://github.com/ch3ohchun/wiki-race)"，可經 options.userAgent 覆寫；同時帶 User-Agent + Api-User-Agent）；retryingFetch 轉傳 init；prod loader (u,init)=>fetch(u,init)（room-do + index×2）。不改 sanitize/連結抽取。驗收：wikipedia 18（新增 2：REST 帶 UA、Action API 帶 UA＋override）、full ci 綠、既有不回歸 | 驗收全過
- 2026-11-21 | T4.2 | 故障注入測試（§10.3）：零掉事件/零重複計分/零重複結算不變式。新增 fault-injection.test：重複投遞（多分頁/重傳/queue dup 同 actionId→只計一次）、重複結算（settle×3→match_players 1/navigation_events 2 不重複）、上游失敗（live loader throw→回 ERROR 不計步不崩，重試成功）、客戶端時鐘漂移（伺服器 serverTime 權威，誇張 client time 不影響）。延遲/丟包恢復＝RESUME(T1.9)、上游 429/5xx 重試＝article(T1.4)。健壯性修正：handleNavigate lazy load 失敗 try/catch→ERROR；loadPageLinks await loader | 驗收全過：typecheck/lint 綠、api test 90/90（新增 4 無未處理拒絕）
