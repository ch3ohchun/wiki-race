# Wikipedia Race — Product Requirements Document

**文件版本：** 1.0  
**文件日期：** 2026-11-20  
**狀態：** 開發規劃基準版  
**部署平台：** Cloudflare  
**版本控制：** GitHub  
**產品類型：** 多語言 Wikipedia 路徑競賽 Web App

---

## 1. 產品摘要

Wikipedia Race 是一款以 Wikipedia 文章內部連結為核心的知識導航競賽遊戲。

玩家從指定的起點文章出發，只能透過合法的文章內部連結前進，直到抵達目標文章。系統記錄每一步導航，並依最少步數、完成時間決定成績。

產品必須同時支援單人遊玩、公開即時配對、私人好友房間、每日挑戰與歷史紀錄對戰。

產品不依賴既有社交關係。新玩家無須註冊帳號或邀請朋友，也能立即開始遊戲。

### 1.1 產品目標

1. 讓第一次造訪的使用者能在 15 秒內開始第一場遊戲。
2. 提供穩定、可恢復的雙人即時競賽。
3. 透過全球每日共同挑戰建立重複遊玩的理由。
4. 透過社群分享圖卡與深層連結帶動自然流量。
5. 讓每場有效遊戲產生可驗證、可重播的路徑紀錄。
6. 支援多國語言介面與不同 Wikipedia 語言版本。

### 1.2 不包含的首版功能

- 原生 iOS / Android App
- 付費訂閱或遊戲內購
- 玩家即時語音與聊天
- AI 大型語言模型對手
- 大型競技賽季與獎金賽事
- 跨語言混合排行榜

---

## 2. 使用者與身份

### 2.1 匿名訪客

- 可立即進行單人挑戰。
- 可加入私人房間與公開配對。
- 可完成每日挑戰並產生成績卡。
- 使用安全的匿名 session token 保存短期身份。
- 顯示暱稱，無須提供電子郵件。

### 2.2 註冊玩家（後續版本）

- 保存跨裝置歷史成績。
- 維持個人最佳紀錄。
- 保存連續挑戰天數。
- 管理公開暱稱與個人頁面。

匿名 session 憑證必須使用安全 Cookie 或等效安全機制。不可僅依賴可由使用者任意修改的 localStorage ID 進行身份驗證。

---

## 3. 遊戲模式

### 3.1 Daily Challenge

**優先級：P0**

每天發布一組全球共同的起點與終點概念。

規則：

- 每日題目使用 UTC 日期作為全球共同挑戰 ID。
- 每個語言版本對應各自的 Wikipedia 文章 ID。
- 排行榜按 Wikipedia 語言版本獨立計算。
- 只允許首次正式提交的完成紀錄進入每日競賽榜。
- 玩家可重玩練習，但練習成績不覆蓋正式成績。
- 未完成者不列入完成排行榜。
- 排序依序為：步數升冪、完成時間升冪、伺服器完成時間升冪。
- 不公布當日其他玩家的完整路徑，直到當日挑戰結束。

若某個語言版本缺少起點或終點文章，該版本當日不可參賽，不得自動改成不等價的文章。

每日挑戰必須在發布前完成文章存在性、連結可用性與難度檢查。

### 3.2 Friend Battle

**優先級：P0**

- 玩家建立私人房間。
- 系統產生不可輕易猜測的邀請碼及分享連結。
- 兩位玩家各自使用不同裝置加入。
- 房主選擇題目模式及 Wikipedia 語言。
- 雙方 Ready 後由伺服器統一開始。
- 比賽期間同步對手步數、當前文章與連線狀態。
- 不顯示對手尚未完成的完整導航路徑。
- 兩人都完成或比賽結束後統一結算。

### 3.3 Quick Match

**優先級：P0**

- 玩家按下「尋找對手」。
- 系統依 Wikipedia 語言版本進入配對佇列。
- 兩位玩家成功配對後建立專屬 Durable Object 房間。
- 伺服器分配同一組題目。
- 雙方確認準備後開始倒數。
- 配對等待過久時，提供 Ghost Race 或單人模式選項。
- 不將機器人偽裝成真人。

配對佇列必須支援取消、超時、過期項目清理與重複加入保護。

### 3.4 Solo Challenge

**優先級：P0**

- 玩家可以自行選擇起點與終點。
- 或使用系統推薦題目。
- 記錄步數、完成時間與完整路徑。
- 不需要 WebSocket 對手。
- 可分享個人成績。

### 3.5 Ghost Race

**優先級：P0，首版基本功能**

- 以歷史玩家的有效路徑與相對時間戳記作為對手。
- 必須匹配相同起點、終點、Wikipedia 語言及題目規則版本。
- 依照原始事件時間重播進度。
- 清楚標示 Ghost 為歷史紀錄，而非即時真人。
- 沒有適合的歷史紀錄時，改為 Solo Challenge。
- 可使用預先建立的合法示範紀錄，但不得冒充真實玩家。

### 3.6 非同步每日競賽

Daily Challenge 的玩家不需要同時在線上。

所有有效完成紀錄進入當日對應語言的排行榜，並在挑戰結束後開放路徑比較。

---

## 4. 共通遊戲規則

### 4.1 合法導航

每一次有效導航必須：

1. 來自目前文章正文中的允許連結。
2. 指向同一 Wikipedia 語言版本的主命名空間文章。
3. 經過伺服器驗證。
4. 依照比賽開始時指定的文章內容與規則版本判定。
5. 成功記錄後才計算一步。

禁止：

- 使用 Wikipedia 搜尋欄直接跳轉。
- 手動輸入目標網址。
- 使用外部網站跳轉。
- 透過瀏覽器歷史紀錄撤銷已完成步數。
- 利用語言切換繞過連結規則。
- 利用未經驗證的 API 請求修改成績。

### 4.2 計分

- 起點文章：0 步。
- 每次有效文章導航：+1 步。
- 返回先前文章：若透過合法內部連結，仍然 +1 步。
- 重新整理：不增加步數。
- 斷線重連：不增加步數。
- 重新導向：按明確定義的標準化規則處理，不額外計步。
- 步數較少者獲勝。
- 步數相同時，完成耗時較短者獲勝。

### 4.3 比賽時間

- 使用伺服器時間。
- 不信任瀏覽器自行提交的完成時間。
- 正式開始時間由伺服器統一確定。
- 玩家首次完成後，對手仍有 60 秒完成。
- 一般比賽設置 10 分鐘上限，未來可依模式調整。
- 斷線不自動停止競賽時鐘，除非發生經伺服器確認的系統性故障。

### 4.4 Wikipedia 文章版本

為避免文章在比賽中修改造成不公平：

- 每場比賽固定文章內容修訂版本或等價的合法連結快照。
- 伺服器使用相同快照驗證點擊。
- 已載入的文章內容與合法連結必須一致。
- 若文章快照無法取得，應顯示錯誤或更換題目，不得默默降低驗證標準。

---

## 5. 社群分享與成長

### 5.1 成績圖卡

**優先級：P0**

支援三種主要格式：

| 格式 | 尺寸 | 用途 |
|---|---|---|
| Square | 1080 × 1080 | Threads、X、一般社群貼文 |
| Portrait | 1080 × 1350 | Instagram Feed |
| Story | 1080 × 1920 | Instagram Stories、限時動態 |

圖卡內容：

- 品牌名稱
- 每日挑戰編號
- 起點與終點
- 玩家暱稱（可選擇隱藏）
- 完成步數
- 完成時間
- 排名百分位（資料足夠時）
- 挑戰網址或 QR Code
- 清楚的挑戰邀請文案

當日挑戰結束前，預設不公開完整導航路徑。

### 5.2 分享方式

- PNG 下載。
- Web Share API（支援時）。
- 複製挑戰網址。
- 複製社群貼文文字。
- 具備 Open Graph metadata 的公開挑戰頁。
- 針對分享來源使用匿名化的 campaign / referral 參數。

不能假設所有社群平台都支援直接傳入圖片與文字。必須提供下載與複製連結作為備援。

### 5.3 分享轉換漏斗

記錄以下事件：

- `challenge_viewed`
- `challenge_started`
- `challenge_completed`
- `share_card_generated`
- `share_action_clicked`
- `referral_link_opened`
- `referred_game_started`
- `referred_game_completed`

不得將「點擊分享按鈕」直接視為分享成功。

### 5.4 成長指標

主要指標：

- DAU / WAU
- 新訪客開始遊戲比例
- 每日挑戰完成率
- 分享按鈕點擊率
- 分享連結帶來的新訪客數
- Referral → Start 轉換率
- D1 / D7 留存率
- 每位玩家每週完成場次

初期數值目標需在封閉測試後建立基準，不能直接假設病毒式成長。

---

## 6. 技術架構

### 6.1 Frontend

- React
- TypeScript
- Vite
- Tailwind CSS
- React Router
- i18next 或等效 i18n 方案
- PWA 支援

### 6.2 Cloudflare Backend

- Workers：HTTP API、驗證、路由、文章代理。
- Durable Objects：即時房間與配對協調。
- Durable Object SQLite Storage：房間狀態與事件日誌。
- D1：玩家、題目、結果、排行榜。
- KV：可容忍最終一致性的快取。
- R2：大型快取物件與分享圖卡。
- Cron Triggers：每日題目發布與排程工作。
- Queues：非同步成績彙整、分享圖片工作及重試。
- Workers Static Assets：前端部署。

### 6.3 WebSocket 通訊協定

Client → Server：

- `JOIN_ROOM`
- `READY`
- `START_REQUEST`
- `NAVIGATE`
- `PING`
- `RESUME`
- `LEAVE_ROOM`

Server → Client：

- `ROOM_SNAPSHOT`
- `PLAYER_JOINED`
- `PLAYER_READY`
- `MATCH_STARTED`
- `NAVIGATION_ACK`
- `PLAYER_PROGRESS`
- `PLAYER_DISCONNECTED`
- `PLAYER_RECONNECTED`
- `MATCH_FINISHED`
- `ERROR`

每則遊戲操作至少包含：

- `protocolVersion`
- `matchId`
- `actionId`
- `playerSession`
- `expectedStateVersion`
- `payload`

伺服器事件包含遞增序號，支援重新連線後補送事件或取得完整快照。

### 6.4 持久化原則

- 一場比賽只由一個房間 Durable Object 進行權威狀態更新。
- 所有有效導航必須持久化後才回覆成功。
- 每個 `actionId` 只能生效一次。
- 遊戲結果只能結算一次。
- D1 成績寫入使用唯一鍵與冪等重試。
- 排行榜更新失敗不應導致已完成比賽遺失。
- 客戶端重新連線後以伺服器狀態為準。

### 6.5 Wikipedia 內容處理

- 透過 Wikimedia 支援的 API 取得文章與連結。
- 清理 HTML，防止 XSS。
- 保留文章可讀性與必要的來源、授權資訊。
- 限制可點擊的連結類型。
- 以文章 ID 與修訂版本建立快取。
- 處理 redirect、文章不存在及語言版本缺失。
- 對 Wikimedia 請求實施限流、快取及重試策略。
- 遵守適用的 Wikimedia 使用政策與內容授權。

---

## 7. 資料模型

### 7.1 users

- `id` UUID PK
- `display_name` TEXT
- `locale` TEXT
- `is_guest` BOOLEAN
- `created_at` TIMESTAMP

### 7.2 sessions

- `id` UUID PK
- `user_id` UUID FK
- `token_hash` TEXT
- `expires_at` TIMESTAMP
- `created_at` TIMESTAMP

### 7.3 challenges

- `id` UUID PK
- `challenge_date` DATE
- `start_concept_id` TEXT
- `target_concept_id` TEXT
- `status` TEXT
- `published_at` TIMESTAMP

### 7.4 challenge_localizations

- `id` UUID PK
- `challenge_id` UUID FK
- `wiki_language` TEXT
- `start_page_id` BIGINT
- `target_page_id` BIGINT
- `ruleset_version` TEXT
- `status` TEXT

唯一鍵：`(challenge_id, wiki_language)`。

### 7.5 rooms

- `id` UUID PK
- `invite_code_hash` TEXT
- `room_type` TEXT
- `host_user_id` UUID
- `status` TEXT
- `created_at` TIMESTAMP
- `expires_at` TIMESTAMP

### 7.6 matches

- `id` UUID PK
- `room_id` UUID NULL
- `challenge_id` UUID NULL
- `mode` TEXT
- `wiki_language` TEXT
- `start_page_id` BIGINT
- `target_page_id` BIGINT
- `ruleset_version` TEXT
- `status` TEXT
- `started_at` TIMESTAMP
- `finished_at` TIMESTAMP

### 7.7 match_players

- `match_id` UUID FK
- `user_id` UUID FK
- `steps` INTEGER
- `elapsed_ms` INTEGER
- `finished_at` TIMESTAMP
- `result` TEXT
- `is_ranked` BOOLEAN

複合主鍵：`(match_id, user_id)`。

### 7.8 navigation_events

- `id` UUID PK
- `match_id` UUID FK
- `user_id` UUID FK
- `action_id` UUID
- `sequence_number` INTEGER
- `from_page_id` BIGINT
- `to_page_id` BIGINT
- `page_revision_id` BIGINT
- `server_timestamp` TIMESTAMP

唯一鍵：`(match_id, user_id, action_id)`。

事件在比賽期間以 Durable Object 的持久化儲存為權威來源，完成後彙整到 D1 供歷史查詢。

### 7.9 daily_results

- `id` UUID PK
- `challenge_id` UUID FK
- `wiki_language` TEXT
- `user_id` UUID FK
- `match_id` UUID FK
- `steps` INTEGER
- `elapsed_ms` INTEGER
- `rank_eligible` BOOLEAN
- `submitted_at` TIMESTAMP

每位玩家、每個語言版本、每個每日挑戰只能有一筆正式排名提交。

### 7.10 ghost_records

- `id` UUID PK
- `source_match_id` UUID FK
- `wiki_language` TEXT
- `start_page_id` BIGINT
- `target_page_id` BIGINT
- `ruleset_version` TEXT
- `path_data_key` TEXT
- `visibility` TEXT
- `created_at` TIMESTAMP

### 7.11 share_cards

- `id` UUID PK
- `match_id` UUID FK
- `template` TEXT
- `format` TEXT
- `object_key` TEXT
- `created_at` TIMESTAMP

---

## 8. GitHub 與部署

### 8.1 Repository

建議 Monorepo：

- `apps/web`：React 前端
- `apps/api`：Cloudflare Worker API
- `packages/game-core`：共用遊戲規則
- `packages/protocol`：WebSocket 型別與驗證
- `packages/ui`：共用元件
- `packages/i18n`：翻譯
- `packages/wikipedia`：文章處理與驗證
- `tests`：整合與端對端測試
- `docs`：PRD、架構與維運文件

### 8.2 CI/CD

每次 Pull Request 執行：

1. TypeScript typecheck
2. ESLint
3. Unit tests
4. Game protocol tests
5. Database migration validation
6. Integration tests
7. Frontend build
8. Preview deployment

合併至 `main` 後部署 Production。

Production 和 Staging 必須使用不同的 D1、KV、R2 與 Durable Object 資源。

資料庫 migration 應採向後相容方式部署，避免正在進行的對戰因新版本發布而中斷。

---

## 9. 可靠性與安全

### 9.1 可靠性目標

- 已確認的導航事件不得遺失。
- 同一操作不得重複計分。
- 房間重啟後可以還原完整狀態。
- 網路中斷後可以恢復比賽。
- 比賽結果不可重複結算。
- 對手斷線時 UI 必須明確顯示狀態。
- Wikipedia API 故障不能造成錯誤的勝負判定。

### 9.2 目標 SLO

以下為待測試驗證的產品目標：

- 有效操作確認延遲：P95 小於 500ms。
- 網路恢復後重新連線：P95 小於 5 秒。
- 已確認操作遺失：0。
- 重複計分：0。
- 結算不一致：0。
- 正常服務期間的有效房間可用性：月度目標 99.9%。

延遲指標應分區域、網路條件及裝置類型量測。

### 9.3 安全要求

- 驗證每位玩家的身份與房間權限。
- 防止偽造導航與非法跳頁。
- API 與 WebSocket 設置合理速率限制。
- 邀請碼不可被大量枚舉。
- 對所有外部文章 HTML 做安全清理。
- 對排行榜設置防作弊檢查。
- 限制機器人批量提交成績。
- 不在公開 API 中暴露 session token。
- 收集最少必要的個人資料。

---

## 10. 測試計劃

### 10.1 單元測試

- 合法連結判定
- 步數計算
- 重複事件處理
- 勝負判定
- 排行榜排序
- 日期與時區處理
- Ghost 路徑重播
- Wikipedia redirect 規則

### 10.2 即時整合測試

- 兩位玩家同時加入
- 兩位玩家同時點擊
- 同一 actionId 重複提交
- 玩家刷新頁面
- 玩家切換 Wi-Fi / 行動網路
- 玩家短暫離線後恢復
- 房間 Durable Object 重新啟動
- 對手在最後一秒完成
- 雙方步數相同
- 同時觸發結算
- 正式部署時仍有進行中的比賽

### 10.3 故障注入測試

- 100–1000ms 額外網路延遲
- 1–10% 模擬封包遺失
- WebSocket 非預期關閉
- Wikimedia API 429 / 5xx
- D1 寫入暫時失敗
- Queue 重複投遞
- 客戶端時鐘不準確
- 多個分頁同時操作同一玩家

### 10.4 負載測試

階段性目標：

- 10 場同時對戰
- 100 場同時對戰
- 500 場同時對戰
- 1,000 場同時對戰

需觀測：

- 操作延遲 P50 / P95 / P99
- WebSocket 連線失敗率
- 重連成功率
- Durable Object 執行時間與錯誤
- D1 寫入延遲
- Wikipedia API 請求數與錯誤率
- 每千場遊戲的實際 Cloudflare 成本

負載測試不得直接對 Wikimedia 上游產生等量壓力，應使用模擬文章服務或受控快取資料。

---

## 11. 開發階段

### Phase 0 — 技術驗證（1 週）

- 建立 GitHub Repository
- 建立 Cloudflare Staging
- 驗證 Workers + Durable Objects WebSocket
- 驗證 Wikipedia 文章取得與安全渲染
- 建立基礎 CI
- 測試行動網路切換與斷線恢復

交付：可運作的雙人 WebSocket 技術原型。

### Phase 1 — 遊戲核心（2 週）

- Wikipedia Reader
- 文章導航驗證
- 遊戲規則引擎
- 私人房間
- 玩家 Ready
- 即時步數
- 比賽結果與路徑
- 基本單人模式

交付：兩台裝置可完成一場可靠的私人對戰。

### Phase 2 — 每日挑戰與社群分享（1–2 週）

- 每日題目管理
- 語言版本對應
- 每日排行榜
- 成績圖卡
- 分享連結
- Open Graph
- 基礎成長事件分析

交付：完整的每日挑戰與社群分享流程。

### Phase 3 — 公開配對與 Ghost Race（1–2 週）

- 公開配對佇列
- 等待與取消機制
- 配對超時
- 歷史紀錄選擇
- Ghost 路徑重播
- 無對手時切換單人模式

交付：沒有朋友也可以持續遊玩的公開版本。

### Phase 4 — 穩定性與公開測試（1–2 週）

- 多區域測試
- 負載測試
- 故障注入
- 多國語言 QA
- 反作弊
- API 快取優化
- 監控與告警
- Cloudflare 正式部署

交付：Public Beta。

**總預估：6–9 週。**

以上以一位熟悉全端與 Cloudflare 的工程師、接近全職投入為估算。若是兼職開發或需要大量設計迭代，時程應相應延長。

---

## 12. 上線驗收條件

Public Beta 必須同時滿足：

1. 不註冊即可開始每日挑戰。
2. 兩位玩家可跨裝置即時對戰。
3. 公開配對可以正確建立與取消。
4. 無真人對手時可進入 Ghost 或 Solo。
5. 每次有效點擊皆有可驗證紀錄。
6. 斷線後可以恢復。
7. 同一操作不會重複計步。
8. 排行榜排序符合既定規則。
9. 不同語言版本的排行榜相互獨立。
10. 可以產生三種比例的分享圖卡。
11. 分享連結可以進入正確的挑戰。
12. CI/CD 可部署 Staging 與 Production。
13. 完成法律、授權、隱私及 Wikimedia API 政策檢查。
14. 可靠性測試通過，沒有未解決的重大資料一致性問題。

---

## 13. 風險與緩解

| 風險 | 緩解措施 |
|---|---|
| Wikimedia API 限流 | 快取、限流、預先取得題目文章 |
| 文章連結結構變更 | 固定修訂版本與連結快照 |
| 公開配對玩家不足 | Ghost Race、Solo fallback |
| 玩家作弊 | 伺服器權威驗證、事件日誌 |
| 網路中斷 | WebSocket 重連與狀態恢復 |
| 分享圖片流量暴增 | 非同步產圖、R2、CDN 快取 |
| 排行榜作弊與濫用 | 首次正式提交、異常檢測、速率限制 |
| 多語言題目不等價 | 題目預審、缺失版本停用 |
| 著作權與商標爭議 | 來源署名、授權遵循、品牌區隔 |
| Cloudflare 部署造成斷線 | 版本相容協定、部署演練與恢復機制 |

---

## 14. 核心開發原則

**Correctness before speed.**

- 不能為了低延遲而犧牲計分正確性。
- 不能為了即時 UI 而忽略斷線恢復。
- 不能為了排行榜成長而放寬作弊驗證。
- 不能讓社群圖片產生工作影響遊戲房間。
- 不能讓單一外部 API 故障導致整個遊戲不可使用。

產品必須先做到可信任的遊戲結果，再擴大流量與功能。

**文件結束。**