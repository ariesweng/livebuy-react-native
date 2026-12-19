# Changelog

All notable changes to `livebuy-react-native` (distributed via this mirror repository) will be
documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> **Distribution.** This package is served as a public git dependency
> (`git+https://github.com/ariesweng/livebuy-react-native.git#v<ver>`). The published `<ver>` is
> read from this package's own `package.json` `version` field at release time; the channel itself
> is version-agnostic.

## [2.21.1] - 2026-12-19

> **core，patch，無公開 API 變更、無 BREAKING。** 沒有 JS／TS 程式碼變更，只升原生依賴：Android `tv.livebuy:livebuy` `4.40.0` → **`4.40.1`**（iOS podspec 維持 `~> 4.40`，host 的 Podfile `:podspec` URL 請指到 `v4.40.1`）。
> `4.40.1` 只修 core 的 `show_stock` 缺值預設（缺鍵／null／無法解碼時由隱藏庫存改為顯示庫存），無符號缺口。同步發 `livebuy-react-native-ui` `1.25.1`（peer `^2.21.1`）與 `livebuy-react-native-reference-ui` `1.25.1`；三套件請一起升。
> **驗證範圍**：本版為發版準備，單元測試與型別檢查；**未重新編譯 RN 原生橋接，未經模擬器與真機實測；真機 e2e 尚未執行。**

### Changed

- 原生 pin 升到 `4.40.1`：host 在原生端取得 `show_stock` 缺值預設顯示的修正（`/sdk/video`、`/sdk/widget`、`/sdk/widget/live`）。RN 直通原生，沒有獨立的缺值預設。

### ⚠️ 升級後行為差異

- ⚠️ **後端回應缺 `show_stock` 欄位（例如舊後端）時，庫存數字由隱藏變為顯示。** 正常後端恆送該欄位，行為不變；後端明確送 `0` 仍隱藏。要隱藏請在後台關閉「顯示庫存」。

## [2.21.0] - 2026-12-19

> **core，minor，新增公開型別成員、無 BREAKING。** 新增第六語系泰文 `th-TH`；原生依賴升級：Android `tv.livebuy:livebuy` `4.39.0` → **`4.40.0`**、iOS podspec `~> 4.39` → **`~> 4.40`**
> （`4.40.0` 只新增泰文，皆為新增、無符號缺口）。同步發 `livebuy-react-native-ui` `1.25.0`（peer `^2.21.0`）與 `livebuy-react-native-reference-ui` `1.25.0`；三套件請一起升。
> **驗證範圍**：本版為發版準備，單元測試與型別檢查；**未重新編譯 RN 原生橋接，未經模擬器與真機實測；真機 e2e 尚未執行。**

### Added

- `LBLocaleCode` 新增 `'th-TH'`、`LB_SUPPORTED_LOCALES` 納入 `th-TH`（`thai-language-rn-core`）；sample App 語言清單加入泰文。

### Changed

- 原生 pin 升到 `4.40.0`：host 在原生端取得泰文（裝置語言 `th` → `th-TH`、聊天室泰文句型、請求 `lang=th-TH`）。

### ⚠️ 升級後行為差異

- ⚠️ **泰文裝置、host 未指定語言時，介面語言由英文變泰文**：原生 `4.40.0` 起，裝置語言為泰文（`th`／`th-TH`／`th_TH`）且 host 沒有 `configure(lang:)`／`setLanguage` 時改用 `th-TH`（以前落到 `en`）。請求 `lang` 的送出規則不變（來自裝置語言對應或 host 指定時才送）。要維持英文請明確指定語言；裸碼 `th` 傳給 `configure(lang:)` 不被接受，請用 `th-TH`。
- ⚠️ **泰文字串表有 75 個 key 為自行翻譯、未經母語者審**（待審清單見 parity-debt-ledger #69）；上線前建議請泰文母語者確認。

## [2.20.0] - 2026-12-19

> **core，minor，無公開 API 變更、無 BREAKING。** 原生依賴升級：Android `tv.livebuy:livebuy` `4.36.0` → **`4.39.0`**、iOS podspec `~> 4.36` → **`~> 4.39`**。
> JS 層沒有新增或改動 core 程式碼；本版的目的是讓 RN host 取得原生 `4.39.0` 的 core 行為（見下）。比對原生 `v4.36.0..v4.39.0` 的公開 API 皆為新增、未見會讓橋接失效的變動
> （`moderationTermsMode` 仍只在 JS 層、不轉送原生）。同步發 `livebuy-react-native-ui` `1.24.0`（peer `^2.20.0`）與 `livebuy-react-native-reference-ui` `1.24.0`；三套件請一起升。
> **驗證範圍**：本版為發版準備，**未對 `4.39.0` 重新編譯 RN 原生橋接**；JS 層沿用前版的獨立驗收。**未經模擬器與真機實測；真機 e2e 尚未執行。**

### Changed

- **回前景自動重抓 `/sdk/config`**（原生 core `4.39.0`，iOS／Android 皆有）：App 回到前景時重抓一次設定（限流 10 秒、失敗保留原值）；成功／失敗事件
  `SDK_CONFIG_REFRESHED`／`SDK_CONFIG_LOAD_FAILED` 的 `source` 為 `"foreground"`。這個請求只帶 `shop_id`，不帶歸因欄位（`fbp`／`fbc`／`referer`）或 `lang`。
  ⚠️ **回前景會多一次 `/sdk/config` 請求，目前沒有 opt-out**；嚴格合規的 host 請知悉。
- **容忍 `/sdk/widget/live` 的 null 網址**（原生 core `4.39.0`）：`liveurl`／`playbackurl`／`cover` 為 `null` 或缺 key 時視為空字串，不再讓整筆解碼失敗。
- 原生 `4.37.0`～`4.38.0` 的條款同意與 view-model 變動屬原生 view-model 層，RN 不使用；RN 的條款流程由 JS 層的 `livebuy-react-native-ui` 提供（見先前版本）。

## [2.19.0] - 2026-12-17

> **core，minor，新增公開 API、無 BREAKING。** 原生依賴不變（Android `tv.livebuy:livebuy:4.36.0`、iOS podspec `~> 4.36`）：本版新增的設定只存在 JS 層、不轉送原生，
> 原生 `4.36.0` 已足夠。同步發 `livebuy-react-native-ui` `1.22.0`（view-model，**含 ⚠️ BREAKING**）與 `livebuy-react-native-reference-ui` `1.22.0`（畫面）；三套件請一起升。
> **驗證範圍**：來源 change 經獨立驗收（`npm run typecheck`、`npx jest`）。**未經模擬器與真機實測。**

### Added

- **條款同意模式 `moderationTermsMode`**（`comment-moderation-terms-mode-rn-core`）：`LivebuySDK.configure({ moderationTermsMode })`，新匯出型別
  `LBModerationTermsMode = 'sdkManaged' | 'hostManaged'`，同步讀取 `LivebuySDK.getModerationTermsMode()`。`sdkManaged`（預設）由 SDK 的畫面顯示條款同意；
  `hostManaged` 表示 host 已自行取得使用者同意，SDK 不顯示條款、不攔截檢舉／封鎖，**取得同意的合規責任在 host**。
  只有恰為 `'hostManaged'` 才生效，其他值一律視為 `sdkManaged`。**每次 `configure` 都要帶**：重呼叫 `configure` 沒帶時會回到 `sdkManaged`。
  這個值只存在 JS 層、不轉送原生（條款畫面由 JS 層的 view-model 與 reference-ui 顯示）。

## [2.18.0] - 2026-12-16

> **core，minor，新增公開 API、無 BREAKING。** 原生依賴：Android `4.35.0` → `4.36.0`；iOS podspec `~> 4.35` → `~> 4.36`（bridge 呼叫
> `4.36.0` 才有的留言檢舉／封鎖、`LBComment.id`／`author`／`aiName`、`LBMessageKind.greeting`、`isOwnAuthorKey`，舊版原生無法編譯）。
> Podfile 的 `:podspec =>` URL 要指向 `v4.36.0`。見 `docs/release-notes/v4.36.0.md`。
> 同步發 `livebuy-react-native-ui` `1.21.0`（view-model）與 `livebuy-react-native-reference-ui` `1.21.0`（畫面）；三套件請一起升。
> **前提：需原生 iOS／Android `4.36.0`**（已發佈）。
>
> **驗證範圍**：`npm run typecheck`、`npx jest` 通過；bridge 對已發佈原生 `4.36.0` 編譯通過（Android `compileDebugKotlin`、iOS `swiftc -typecheck`，
> 對 `4.35.0` 編譯會失敗於 `reportComment` 等符號）。**Android／iOS 模擬器與真機實測未做；檢舉成功路徑（後端會寄信給商家）未對真實後端打過。**

### Added

- **留言檢舉與封鎖**（`sdk-comment-moderation-rn-core`）：`LivebuySDK.reportComment({ videoId, commentId, reason, note? })`、
  `blockUser({ videoId, commentId })`（回 `{ blockId, authors }`）、`unblockUser(blockId)`、`fetchBlockedUsers(shopId)`
  （回 `[{ blockId, name, time }]`）。`reason`（1..5）由原生本機檢查，JS 只轉送；錯誤沿用既有 `serverError`（帶
  `backendErrorCode`：`comment_not_found`／`report_not_allowed`／`block_not_allowed`／`block_not_found`），被限流時原生丟出的
  錯誤其 `userInfo.backendErrorCode === 'rate_limited'`，不新增錯誤類型。
- `getSdkConfig()` 回傳多一個 `moderation`（`enabled`、`contactEmail?`、`termsUrl?`、`reportReasons`），由 JS 自 `extensions.moderation`
  衍生；後端沒送時為 `undefined`，`extensions` 原樣保留。新匯出 `parseModerationConfig`、`withModeration`、`LBModerationConfig`。
  `SDK_CONFIG_REFRESHED` 事件 payload 不含 `moderation`（只有 `getSdkConfig()` 會補），需要時對 `current` 呼叫 `withModeration`。
- **條款同意裝置層級讀寫**（`moderation-terms-persistence-rn-core`）：`LivebuySDK.getModerationTermsAccepted(): Promise<boolean>`、
  `setModerationTermsAccepted(accepted: boolean): Promise<void>`。與 iOS／Android view-model 讀寫同一個位置（iOS `UserDefaults`、
  Android `SharedPreferences` 檔 `lb_sdk_prefs`，key 皆為 `lb_moderation_terms_accepted`），讓條款同意在冷啟動後仍保留。
  不需要 `configure`、`clearUser()` 不清除；沒有已存的值回 `false`，Android 寫入失敗 reject `LB_ERROR`。
- **自己的留言查詢**（`comment-own-author-key-rn-core`）：`LivebuySDK.isOwnAuthorKey(author): Promise<boolean>`，轉送原生查詢，供 view-model
  排除自己的留言。空值不進 bridge；bridge 缺此方法、原生 reject 或回非布林時一律 resolve `false`，不 reject 到呼叫端。
  作者鍵只存記憶體：app 冷啟動後、送出任何留言之前，自己的舊留言比對不到。
- 事件／聊天型別：`LBPollReceivedParams.removed`、`LBPollPushItem.author`、`LBPollTopItem.author`、`LBReplayChatComment.id`／`author`／`ai_name`；
  聊天 payload 新增 `ai_name`、`kind` 說明補 `greeting`（`chat-greeting-ai-name-rn-core`）；`LBRoute` 加四條檢舉／封鎖路徑常數。

### Changed

- 原生依賴：Android `tv.livebuy:livebuy:4.35.0` → `4.36.0`、iOS `LivebuySDK` `~> 4.35` → `~> 4.36`（`rn-native-pin-4-36-0-core`）。
- **回放留言可檢舉／封鎖**（`replay-chat-id-author-rn-core`）：`LBReplayChatRevealed` 通道的每筆留言，原生 `LBComment` 有值時另帶
  `id`、`author`、`ai_name`（字串，空字串照帶，缺值整個鍵省略）；`mapReplayChatRevealed` 只在字串時保留。搭配舊 bridge 時這三鍵不出現，解碼結果不變。

### Fixed

- `LBAccessTokenConfigOptions.memberId` 的 JSDoc 更正：iOS／Android 皆支援（原生 core `4.35.0` 起），移除過期的「Android 待支援」；
  Open API 換發路徑註解更正為 `/v1/open/sdk/token`。只改註解，行為不變。

## [2.17.0] - 2026-12-02

> **core，minor，新增公開 API、無 BREAKING。** 原生依賴：Android `4.34.0` → `4.35.0`；iOS podspec `~> 4.33` → `~> 4.35`（bridge 呼叫
> `4.35.0` 才有的通行證 API，舊版原生無法編譯）。Podfile 的 `:podspec =>` URL 要指向 `v4.35.0`。見 `docs/release-notes/v4.35.0.md`。
> 同步發 `livebuy-react-native-ui` `1.20.0`（只升 peer）；`livebuy-react-native-reference-ui` 本輪無變更、不發版。
> 通行證模式需後端 `sdk-short-lived-token` 在正式機上線才能使用；舊的 `apiKey`＋`secret` 寫法不受影響。
>
> **驗證範圍**：`npm run typecheck`、`npx jest`、Android 純 JVM 測試通過；bridge 對已發佈原生 `4.35.0` 編譯通過（Android `compileDebugKotlin`、
> iOS `swiftc -typecheck`）。**Android／iOS 模擬器與真機實測未做。**

### Added

- **通行證模式（access token）**（`sdk-access-token-rn-core`）：`LivebuySDK.configure({ accessTokenProvider, shopId, … })`，App 內不再需要
  secret。原生 SDK 需要通行證時，bridge 送 `LBAccessTokenRequest` 事件，JS 呼叫 host 的 `accessTokenProvider(request)`（回傳
  `{ token, expiresAt }`，`expiresAt` 為 Unix 秒），再經 `resolveAccessToken`／`rejectAccessToken` 回給原生；原生最多等 15 秒。
  可選 `memberId`／`memberName`：開 App 時使用者已登入，第一張通行證就綁該會員。
  新型別：`LBAccessTokenConfigOptions`、`LBAccessTokenProvider`、`LBAccessTokenRequest`、`LBAccessTokenRequestReason`、`LBAccessTokenResult`。
- `apiKey`＋`secret` 與 `accessTokenProvider` 只能擇一；兩者都給或都沒給時 `configure()` 直接 reject、不呼叫原生。舊的
  `apiKey`＋`secret` 寫法行為與 bridge 參數完全不變。

### Changed

- 原生依賴：Android `tv.livebuy:livebuy:4.34.0` → `4.35.0`、iOS `LivebuySDK` `~> 4.33` → `~> 4.35`（`rn-native-pin-4-35-0-core`）。
- 內部：回放聊天列的 wire map 改由 bridge 先讀出 `LBComment` 欄位再交給純函式組裝，輸出內容不變（`rn-jvm-test-gate-allowlist-fix`）。

## [2.16.0] - 2026-11-27

> **core，minor，無 BREAKING、公開 API 簽章與 wire shape 不變，但有升級後行為差異（見下方 ⚠️）。** 原生依賴：Android `4.33.1` → `4.34.0`；
> iOS podspec 維持 `~> 4.33`（已涵蓋 `4.34.0`；建議 Podfile 的 `:podspec =>` URL 指向 `v4.34.0`）。見 `docs/release-notes/v4.34.0.md`。
> 同步發 `livebuy-react-native-ui` `1.19.0` 與 `livebuy-react-native-reference-ui` `1.20.0`（資安稽核 run-1 同輪修正）。
>
> **驗證範圍**：`npm run typecheck`、`npx jest` 通過（來源 change 皆經獨立驗收）。**Android／iOS 模擬器與真機實測未做。**

### Security

- `openInAppBrowser(url)` 在 JS 與 iOS／Android bridge 三處都只開「有 host 的 `http`／`https`」網址，其他協定（`intent:`、`market:`、自訂 scheme、
  `mailto:`／`tel:`／`sms:` 等）一律不做事、不閃退（`rn-open-in-app-browser-scheme-guard-core`）。以前 iOS 遇到非 web 網址會讓 App 閃退，
  Android 會跳去別的 App。

### Changed

- 原生依賴：Android `tv.livebuy:livebuy:4.33.1` → `4.34.0`（`rn-android-pin-4-34-0-core`）。Android `4.34.0` 帶入資安稽核 run-1 的 core 修正：
  `AUTH_STATE_CHANGED` 補送 `external_user_id`（與 iOS 一致）、`clearUser()` 改為輪換 `guest_id` 並清除訪客暱稱、商城購物車已同步的得標
  自動確認、`fbclid` 驗證、GET 歸因參數編碼。iOS 端的同一批修正隨 iOS `4.34.0` 提供（`~> 4.33` 已涵蓋，更新 Podfile 的 podspec URL 即可）。
- `confirmBidWin` JSDoc 與 `BID_WON` 說明補上「商城購物車已同步（`shop_cart_synced=true`）的得標由原生 core 自動確認、host 再呼叫無妨；
  168+EC 仍須 host 呼叫」（`confirm-bid-win-doc-auto-call-core`，只改說明）。
- README／podspec 註解：三套件須逐一宣告 git 依賴、Podfile 的 `LivebuySDK` 必須寫 `:podspec =>`，避免 npm／CocoaPods 退回公開 registry
  解析到同名的他人套件（`registry-name-dependency-guidance-core`）。

### ⚠️ 升級後行為差異

- 曾用 `openInAppBrowser` 打開自訂 scheme deep link 的 host：這條路不再有效，改用 RN `Linking.openURL`。
- `clearUser()` 之後訪客識別碼會換新（iOS／Android 原生 `4.34.0` 起；Android 隨本版升 pin 生效，iOS 依 Podfile 解析到的版本）。

## [2.15.1] - 2026-11-24

> **core，patch，無 BREAKING、公開 API 與 wire shape 不變。** 原生依賴：Android `4.33.0` → `4.33.1`；iOS podspec 維持 `~> 4.33`
> （`rn-android-pin-4-33-1-core`；見 `docs/release-notes/v4.33.1.md`）。
> 同步發 `livebuy-react-native-ui` `1.18.2`（純 metadata，peer 對齊）；`livebuy-react-native-reference-ui` 維持 `1.19.1`（peer `^1.17.0` 已涵蓋 `1.18.2`）。
>
> **iOS**：本版不改 iOS bridge，podspec 仍是 `~> 4.33`。iOS `4.33.1`（修直播暫停後按播放鈕無效）已於 2026-11-24 發佈；
> 更新 Podfile 的 `LivebuySDK` `:podspec =>` URL 指向 `v4.33.1` 即可取得，不必再升 RN 套件。
>
> **驗證範圍**：`npm run typecheck`、`npx jest`（834）通過。**Android 模擬器與真機實測未做。**

### Fixed

- 原生依賴：Android `tv.livebuy:livebuy:4.33.0` → `4.33.1`（`rn-android-pin-4-33-1-core`）。Android `4.33.1` 修正 `togglePlayPause`：
  改依播放意圖決定方向，暫停後（宿主 `pause()`、自動子母畫面 fallback 暫停、App 進背景、片頭期間）第一次按播放鈕就會播放，
  不再要按兩下。零 public 符號變動；iOS podspec 維持 `~> 4.33`（已涵蓋）。

## [2.15.0] - 2026-11-23

> **core，minor，無 BREAKING 公開符號（只新增 `resumeAfterIntercept`）、但含預設行為改變（見下方 ⚠️）。** 原生依賴升為
> iOS `~> 4.33`／Android `4.33.0`（`resume-after-intercept-rn-core`；見 `docs/release-notes/v4.33.0.md`）。
> 同步發 `livebuy-react-native-ui` `1.18.1`（純 metadata，peer 對齊）；`livebuy-react-native-reference-ui` 維持 `1.19.1`（peer `^1.17.0` 已涵蓋 `1.18.1`）。
>
> ⚠️ **升級提醒（預設值改變）**：`configure` 的 `autoPipOnIntercept` 預設由 `true` 改為 `false`。**沒帶這個選項、想要攔截時自動進子母
> 畫面的宿主，升級後行為會改變**——攔截時播放器不再進子母畫面、也不再暫停。遷移方式：明確傳
> `configure({ ..., autoPipOnIntercept: true })`，並在回到播放器時呼叫 `LivebuySDK.resumeAfterIntercept()`。明確傳 `true` 的宿主
> 行為不變，但同樣應補呼叫 `resumeAfterIntercept()`，否則播放器會停在子母畫面或暫停。
>
> ⚠️ core `2.15.0` 需要原生 iOS／Android **`4.33.0`**——以 CocoaPods 消費的 host，Podfile 的 `LivebuySDK` `:podspec =>` URL 必須指向
> `v4.33.0`（或更新）的 release，否則 `pod install` 會因不滿足 `~> 4.33` 而失敗。
>
> **驗證範圍**：`npm run typecheck`、`npx jest`（834）通過；RN 範例 App iOS 模擬器實測商品頁三情境（預設關閉時不暫停；打開 `autoPipOnIntercept` 時被暫停、返回後恢復；觀眾先自己暫停時返回不恢復）
> 通過（`759a0d6ad`）；登入頁與客服頁返回未實測（呼叫同一函式）。**Android 模擬器與真機實測未做。**

### Added

- **`LivebuySDK.resumeAfterIntercept(): Promise<void>`**（`resume-after-intercept-rn-core`）：攔截商品點擊、登入、客服等導覽事件後，
  讓播放器回到原狀——在子母畫面中就回到全螢幕；因進不了子母畫面而被暫停的就恢復播放；觀眾自己暫停的不動。轉給原生
  `Livebuy.resumeAfterIntercept()`／`LivebuySDK.resumeAfterIntercept()`，在主執行緒執行後才 resolve。只有開啟 `autoPipOnIntercept`
  的宿主需要呼叫（在回到播放器時）。

### Changed

- **`autoPipOnIntercept` 預設改為 `false`**（原本 `true`）。RN bridge 對商品點擊等攔截事件一律回報「已攔截」（JS 無法同步回覆），
  沿用原生預設 `true` 會讓每點一次商品播放器就進子母畫面，進不了時被暫停且回不來。沒帶這個選項的宿主，攔截時播放器不再進子母畫面、
  也不再暫停。要保留舊行為請明確傳 `autoPipOnIntercept: true`，並在回到播放器時呼叫 `resumeAfterIntercept()`。原生 iOS／Android 的預設不變。
- 原生依賴：iOS podspec `LivebuySDK ~> 4.32` → `~> 4.33`；Android `tv.livebuy:livebuy:4.32.0` → `4.33.0`（`resumeAfterIntercept()` 只存在於 4.33.0 起）。

## [2.14.1] - 2026-11-23

> **core，patch，無 BREAKING、公開 API 與 wire shape 不變。** 原生依賴維持 iOS `~> 4.32`／Android `4.32.0`（只改 iOS bridge 原生碼）。
> 同步發 `livebuy-react-native-ui` `1.18.0`（peer 升為 `^2.14.1`）。
> **驗證範圍**：`npm run typecheck`、`npx jest`（822）通過；iOS bridge 改動的三個 struct 以本機 `LivebuySDK` 模組 `swiftc -typecheck`
> 通過，經獨立驗收。**bridge 整檔原生編譯、模擬器與真機實測未做。**

### Fixed

- **iOS：直播中只有庫存數字改變時，JS 收不到商品更新**（`rn-ios-bridge-product-fingerprint-full-core`）：iOS bridge 的 channel-info
  去重原本只比對部分商品欄位（不含庫存、規格庫存、價格、圖片等），只改這些欄位的刷新被當成沒變、不送 `onChannelChange`。現改為比對
  所有送給 JS 的商品／規格欄位，與 Android 一致；內容相同仍不重送。

## [2.14.0] - 2026-11-22

> **core，minor，源碼面無 BREAKING（只加不減）。** 原生依賴維持 iOS `~> 4.32`／Android `4.32.0`（只改 bridge 原生碼）。
> 同步發 `livebuy-react-native-ui` `1.17.0`、`livebuy-react-native-reference-ui` `1.19.0`。
>
> **驗證範圍**：`npm run typecheck`、`npx jest` 通過；iOS／Android bridge 原生碼已對已發佈 `4.32.0` 編譯；iOS 與 Android 模擬器實測
> （正式機資料）。**未經真機實測。**

### Added

- `LBPlayerChannelInfo.shopId`：當前頻道的商家 id（`channel-shop-id-bridge-core-rn`；iOS／Android bridge 的 channel-change 帶出
  `shop_id`，字串或數字皆可，缺值為空字串）。供 drop-in 加入購物車使用播放中影片的商家。⚠️ 新增的是必填欄位，host 若自己手寫這個型別
  的物件（不是從 `onChannelChange` 拿）需補上。

### Fixed

- **Android 進入畫中畫後播放器控制列不隱藏**（`rn-android-pip-mode-auto-forward-core`）：bridge 之前沒有把系統確認的 PiP 進出轉給
  core，JS 只收到「已請求」、收不到 `active: true`。現在 host Activity 是 `ReactActivity`（或其他 `ComponentActivity`）時自動轉發，
  每個 view 去重，同一狀態只派發一次；其他 Activity 仍可手動轉發。

## [2.13.0] - 2026-11-21

> **core，minor，源碼面無 BREAKING（只加不減）。** 原生依賴升至 iOS `~> 4.32`／Android `4.32.0`（`bridge-native-pin-4-32-0-core`；
> bridge 呼叫的新原生 API 只存在於 `4.32.0`）。同步發 `livebuy-react-native-ui` `1.16.0`、`livebuy-react-native-reference-ui` `1.18.0`。
> 🔴 下標需要後端 `sdk-live-bid`；發版當下（2026-11-21）正式機尚未部署，部署前搶購場直播中下標會失敗（drop-in 顯示「搶購失敗，請稍後再試」）。
>
> **驗證範圍**：`npm run typecheck`、`npx jest` 通過；iOS／Android bridge 原生碼已對已發佈 `4.32.0` 編譯。**未經真機實測。**

### Added

- **搶購下標模式**（`live-bid-rn-core`、`live-bid-parity-align-rn-core`，對齊 iOS／Android core）：
  - `LivebuySDK.placeBid({videoId, goodsId, specificationId?, num})`、`LivebuySDK.confirmBidWin(videoId, ids)`（數字或字串皆可，非整數略過）。
  - 通知型事件 `BID_PLACE_RESULT`、`BID_WON`（`LBBidPlaceResultParams`／`LBBidWonParams`）；`LBCartAddRequestParams` 新增
    `cart_origin`、`buying_id`、`shop_cart_synced`（`shop_cart_synced=true` 時 host 應忽略，不要重複入車）。
  - `LBProduct`／`LBSpec.saleKeyword`。聊天室「關鍵字＋數量」自動下標、得標自動取單都在原生 core 內。
  - Android bridge 的搶購 id 以 64 位元讀寫。
- **搶購場欄位**（`flash-sale-goods-fields-rn-core`）：`LBProduct`／`LBSpec` 的 `buyingNum`、`totalBuyingNum`、`limitNum`；
  `LBPlayerChannelInfo.saleKeywordRequired`。⚠️ `LBPlayerChannelInfo` 新增的是必填欄位，host 若自己手寫這個型別的物件
  （不是從 `onChannelChange` 拿）需補上。

### Changed

- ⚠️ `LivebuySDK.addToCart` 在尚未 configure 時的 reject code 由 `LB_ERROR` 改為 `NOT_CONFIGURED`，與其他方法一致；其他錯誤不變。
  新方法未 configure 時同樣 reject `NOT_CONFIGURED`。

## [2.12.2] - 2026-10-16

> **core，patch，無 BREAKING。** 只改 iOS bridge 原生碼與 JS 送 command 的參數數量，公開 API 不變，原生依賴維持 iOS／Android `4.30.0`。
> 同步發 `livebuy-react-native-ui` `1.15.2`（純 metadata，peer 對齊）；`livebuy-react-native-reference-ui` 維持 `1.16.0`
> （peer `^1.15.0` 已涵蓋 `1.15.2`）。
>
> **驗證範圍**：`npm run typecheck`、`npx jest` 通過；iOS bridge 原生碼已對已發佈 `4.30.0` 編譯（`livebuy-react-native` scheme）。
> iOS 原生端無單元測試、未經真機。

### Fixed

- iOS bridge 參數型別與 JS 送出的值對齊（`rn-ios-bridge-arg-types-core`，只改 iOS 原生 bridge，公開 API 不變）：
  - `configure` 的 `apiKey`：原生宣告由數字改為字串。之前 JS 送字串、原生要數字，RN 轉換失敗，`apiKey` 進不了 SDK，之後的 API 呼叫全部失敗。
  - 可選數字參數（`load` 的 `startAt`、`sendChat` / `chatView.simulateSendTap` 的 `eventId`、`reportEventStay` 的 `stayTime`）：
    原生宣告由「可為空的數字」改為不限型別再自行解包。RN 規定數字參數不可宣告為可為空，debug 版會紅屏、該指令不執行
    （`load` 因此播放器永遠不載入）。
  - 之前用 patch-package 繞過這兩個問題的 host，升級後可移除該補丁。
- 播放器指令一律送滿參數（`rn-player-command-fixed-arity-core`，只改 JS，公開 API 不變）：`sendChat`、`chatView.simulateSendTap`
  （沒有 `eventId`）、`reportEventStay`（沒有 `stayTime`）、`requestViewCart`（沒有 `productId`）、`requestAwardClaim`（沒有 `contact`）、
  `productListPanel.simulateAddCart`（沒有 `spec`）在可選參數缺席時少送一個參數。iOS 原生指令的參數數量是固定的，debug 版會報
  「was called with N arguments but expects M arguments」且不執行（release 不檢查）。現在缺席的位置一律送 `null`，與 `load` 相同；
  Android 原本就把該位置的 `null` 視為沒有這個參數，行為不變。

## [2.12.1] - 2026-10-16

> **core，patch，無 BREAKING。** 只改 bridge 原生碼，公開 API 不變，原生依賴維持 iOS／Android `4.30.0`。後端（`error_code`／
> `sdk-i18n-raw-data`）已於 2026-10-16 上線。同步發 `livebuy-react-native-ui` `1.15.1`（純 metadata，peer 對齊）；
> `livebuy-react-native-reference-ui` 維持 `1.16.0`（peer `^1.15.0` 已涵蓋 `1.15.1`）。
>
> **驗證範圍**：`npm run typecheck`、`npx jest`、Android 原生單元測試通過；bridge 原生碼已對已發佈 `4.30.0` 編譯（iOS／Android）。
> iOS 原生端無單元測試、未經真機。

### Fixed

- 錯誤物件帶後端原始代碼（`rn-bridge-forward-backend-error-code-and-replay-raw-core`）：bridge 原生碼現在會讀原生 core 的
  `LBError.backendErrorCode`。`addToCart` 等 Promise reject 放在 `userInfo.backendErrorCode`（`addToCart` 拋出的 `serverError` 因此會有
  `backendErrorCode`），`onError` 收到的錯誤物件頂層也會有 `backendErrorCode`。只在後端有回代碼時才帶，沒有時與以前完全相同。
- 回放漸進揭露留言（`onReplayChatRevealed`）補上組字欄位：每筆留言另帶 `is_anonymous` / `host_name` / `reply_template`（有值才帶）與
  `composed_text` / `composed_name` / `composed_reply`，鍵名與規則同 `CHAT_HISTORY_LOADED`。之前這條通道只有舊欄位。

## [2.12.0] - 2026-10-16

> **core，minor，無 BREAKING 公開符號、但含經原生 core 繼承的行為改變（見下方 ⚠️）。** 原生依賴升到 iOS／Android **`4.30.0`**
> （見 `docs/release-notes/v4.30.0.md`）。同步發 `livebuy-react-native-ui` `1.15.0`（聊天改用原生組好的句子）
> 與 `livebuy-react-native-reference-ui` `1.16.0`（livebuy-flutter-sdk issue #1／#2 同款修正），見下兩段。
>
> ⚠️ **升級提醒**：host 需**同時**升級三套件（core `2.12.0`、ui `1.15.0`、reference-ui `1.16.0`）；core `2.12.0` 需要原生 iOS／Android
> **`4.30.0`**——以 CocoaPods 消費的 host，Podfile 的 `LivebuySDK` `:podspec =>` URL 必須改指 `v4.30.0`（或更新）的 release，否則
> `pod install` 會因不滿足 `~> 4.30` 而失敗；Android host 的 root repositories 必須含 Livebuy Maven 倉庫。

### Added

- 後端錯誤代碼型別（`backend-error-code-rn-core`）：`LBAwardClaimResultParams` / `LBSdkConfigLoadFailedParams` 新增 optional
  `backend_error_code`；`LBError` 中可能來自後端的成員新增 optional `backendErrorCode`（新型別 `LBBackendErrorCodeField`）；匯出
  `pickBackendErrorCode(raw)`；`addToCart` 的 reject 解碼保留 bridge 附上的代碼。事件鍵隨原生 core `4.30.0`，在後端新版上線後才會有值；
  錯誤物件上的代碼另需 bridge 原生轉送（尚未做），目前為 `undefined`。
  見 `docs/migration/backend-error-code.md`。
- 聊天室原始欄位與組好的句子的 TS 型別（`chat-raw-compose-rn-core`）：`LBChatRawWireFields`（9 個原始鍵）、`composed_text` /
  `composed_name` / `composed_reply` 欄位型別，`POLL_RECEIVED` 聊天部分的 `LBPollReceivedParams` 等型別（不列入 `LBSdkEventParamsMap`，以
  `event.params as LBPollReceivedParams` 取用）；`LBReplayChatComment` 新增 `is_anonymous` / `host_name` / `reply_template` 與 `composed_*`
  （全部 optional，缺時請退回 `text` / `name` / `reply`）。RN 不另做組字，句型表只在原生 core。`onReplayChatRevealed` 的 JS 解碼改為保留新鍵。
  新鍵在後端 `sdk-i18n-raw-data` 上線後才會出現。

### Changed

- ⚠️ **後端 `error_code` 優先判定（經原生 core `4.30.0` 繼承；只在後端新版
  回應帶 `error_code` 時生效，後端尚未部署）**：錯誤種類不增加，但少數情況的錯誤種類會改變（例如聊天以外的請求遇到 `video_not_found` 一律為
  `videoNotFound`、簽章錯誤不再被當成需要登入）。JS 程式碼無變更。見
  `docs/migration/backend-error-code.md` 第 5 節。
- ⚠️ **請求 `lang` 與商家語言（經原生 core `4.30.0` 繼承）**：SDK 請求只在
  host 指定語言或手機語言對應成功時帶 `lang`，加入購物車／加購追蹤回報不再一律帶（其餘情況由後端用商城站點語系）；商家語言另從
  `/sdk/config` 回應的 `extensions.lang` 取得（後端尚未上線），只開播放器的 host 也可能在 `configure` 後收到 `LANGUAGE_CHANGED`。JS 程式碼
  無變更。見 `docs/migration/sdk-i18n-raw-data.md`。
- ⚠️ **advance 自動接播跳過播不了的影片（經原生 core `4.30.0` 繼承）**：`vodEndBehavior: 'advance'` 時先檢查下一支，跳過找不到的影片與
  沒有回放檔的已結束直播；全部播不了時停在 ended，`VIDEO_STATE_CHANGE` 帶 `advance_exhausted: true`。預設的重播不受影響。
- **原生依賴升到 `4.30.0`**（`bridge-native-pin-4-30-0-core`）：Android `tv.livebuy:livebuy:4.30.0`、iOS podspec `LivebuySDK ~> 4.30`。
- **頻道資料改帶 `other_goods`**（`rn-other-goods-channel-bridge-core`）：原生 bridge 的 `channelChange` 轉發跨影片「更多商品」的完整商品
  （含規格、庫存、`video_id`），供 reference-ui 推薦卡使用。

### Notes

- 後端上線後舊版 SDK 的聊天室 `text` 會在 `X-API-Sunset` 期滿後移除，自繪聊天 UI 請改讀 `composed_*`。原生 `emitReplayChatRevealed` 尚未補新鍵（另案）。

## [2.11.0] - 2026-10-15

> **core，minor，無 BREAKING 公開符號、但含預設行為改變（見下方 ⚠️）。** 跟上 iOS＋Android `4.29.0` 的語言來源與
> 語言 fallback（見 iOS／Android `v4.29.0` release notes）。同步發
> `livebuy-react-native-ui` `1.14.0`（純 metadata，peer 對齊）與 `livebuy-react-native-reference-ui` `1.15.0`
> （五語系字串表＋執行中切換語言），各自發佈於其 mirror repo。
>
> ⚠️ **升級提醒**：host 需**同時**升級三套件（core `2.11.0`、ui `1.14.0`、reference-ui `1.15.0`）；core `2.11.0`
> 需要原生 iOS／Android **`4.29.0`**——以 CocoaPods 消費的 host，Podfile 的 `LivebuySDK` `:podspec =>` URL 必須指向
> `v4.29.0`（或更新）的 release；Android host 的 root repositories 必須含 Livebuy Maven 倉庫
> `https://ariesweng.github.io/livebuy-android-sdk/`（在 Android 專案根 `build.gradle` 的 `allprojects { repositories { ... } }` 加
> `maven { url "https://ariesweng.github.io/livebuy-android-sdk/" }`，否則 Gradle 報 `Could not find tv.livebuy:livebuy:4.29.0`）。

### Added

- JS 讀得到目前語言（`i18n-language-source-rn-core`）。語言優先序與 `LANGUAGE_CHANGED` 派發時機由原生 core 決定：
  - `LivebuySDK.getLanguage(): Promise<LBLocaleCode>`：讀原生 core 的目前語言（iOS `Livebuy.currentLanguage`／Android
    `LivebuySDK.currentLanguage`），`configure()` 前也可呼叫。
  - `LivebuySDK.currentLanguage`：同步快取（初始 `'en'`，見下方 Changed），模組載入、`configure()`、`setLanguage()` 後自動向原生重讀，
    收到 `LANGUAGE_CHANGED` 時以 `params.to` 更新；晚到的原生讀取不會蓋掉較新的事件值。
  - `LivebuySDK.addLanguageListener(cb): () => void`：快取值實際改變才通知（可多個訂閱者），回傳取消訂閱函式。
    型別 `LBLanguageListener` 由套件入口匯出。
  - **已知限制**：原生端發起的語言變更（API `lang`、Android 執行中切換系統語言）要等原生 listener 已安裝（`registerListener`
    或 drop-in 容器）才會即時進入快取；可呼叫 `getLanguage()` 強制重讀。

### Changed

- ⚠️ **預設行為改變：語言最終 fallback 由 `zh-TW` 改為 `en`**（`i18n-fallback-en-rn-core`）。優先序變成 host > 手機系統語言 >
  API `lang` > `en`，由原生 iOS／Android core 決定（sibling `i18n-fallback-en-ios-core`／`i18n-fallback-en-android-core`）。
  也就是說：host 沒指定語言、手機語言不在支援的五種內、後端也沒回 `lang` 時，畫面與送出的 `lang` 會是 `en`（之前是 `zh-TW`）。
  RN JS 端的同步快取 `LivebuySDK.currentLanguage` 在第一次原生讀取回來前的初始值（`LB_FALLBACK_LOCALE`）跟著改為 `'en'`，
  與原生 fallback 一致。host 若需要舊行為，請明確 `configure({ lang: 'zh-TW' })` 或 `setLanguage('zh-TW')`。
- Android 依賴 `tv.livebuy:livebuy` 由 `4.28.0` 升到 **`4.29.0`**（`bridge-native-pin-4-29-0-core`；bridge 的
  `getLanguage` 讀 `LivebuySDK.currentLanguage`，4.29.0 才有）。升級後 iOS／Android 兩端語言行為一致（`2.10.0` 時 iOS
  範圍約束已會解析到 `4.29.0`、Android 仍是舊行為）。
- iOS 依賴下限由 `LivebuySDK ~> 4.28` 提高到 **`~> 4.29`**（同理，bridge 讀 `Livebuy.currentLanguage`）。
  ⚠️ 以 CocoaPods 消費的 host，Podfile 中 `LivebuySDK` 的 `:podspec =>` URL **必須**改指 `v4.29.0`（或更新）的 release——
  仍指向舊 release 的 podspec 時，`pod install` 會因不滿足 `~> 4.29` 而失敗。

> **驗證範圍**：`npm run typecheck` 與 `npx jest` 全套通過；bridge 原生碼已對已發佈的原生 `4.29.0` 實際編譯通過
> （iOS／Android）。**未經真機或模擬器實測。**

## [2.10.0] - 2026-10-14

> **core，minor，無 BREAKING 公開符號、但含預設行為改變（見下方 ⚠️）。** 跟上 iOS＋Android `4.28.0` 的
> VOD／回放播完行為（見 iOS／Android `v4.28.0` release notes）。同步發
> `livebuy-react-native-ui` `1.13.0`（純 metadata，peer 對齊）與 `livebuy-react-native-reference-ui` `1.14.0`
> （advance 下無下一支自動關閉），各自發佈於其 mirror repo。
>
> ⚠️ **升級提醒**：host 需**同時**升級三套件（core `2.10.0`、ui `1.13.0`、reference-ui `1.14.0`）；core `2.10.0`
> 需要原生 iOS／Android **`4.28.0`**——以 CocoaPods 消費的 host，Podfile 的 `LivebuySDK` `:podspec =>` URL 必須指向
> `v4.28.0`（或更新）的 release。

### Added

- `LivebuySDK.configure()` 新增選填 `vodEndBehavior?: 'loop' | 'advance'`（型別 `LBVodEndBehavior`，預設 `'loop'`），
  轉發給原生 `configure(..., vodEndBehavior:)`（`vod-end-loop-rn-core`）：
  - `'loop'`（預設）：VOD／回放播完重播當前影片（有沒有下一支都一樣），播放狀態仍會先出現一次 `ended` 再回到 `playing`。
  - `'advance'`：舊行為——有下一支就接著播，沒有就停在 `ended`。
  - 直播（`liveStatus == 1`）結束不受影響。
- `LivebuySDK.getVodEndBehavior(): LBVodEndBehavior`：同步讀回最近一次 `configure()` 的值（未設定為 `'loop'`），
  不經原生。

### Changed

- ⚠️ **預設行為改變：VOD／回放播完改為重播當前影片**，不再自動接下一支。要維持舊行為請傳
  `configure({ ..., vodEndBehavior: 'advance' })`。
- Android 依賴 `tv.livebuy:livebuy` 由 `4.26.1` 升到 **`4.28.0`**（bridge 用到 4.28.0 才有的 API）。升級後 iOS／Android
  兩端行為一致（先前 iOS 範圍約束已會拿到 `4.28.0`、Android 仍是舊行為）。
- iOS 依賴下限由 `LivebuySDK ~> 4.23` 提高到 **`~> 4.28`**（同理；host 若把 `LivebuySDK` 鎖在 `4.28.0` 以下會無法解析）。
  ⚠️ 以 CocoaPods 消費的 host，Podfile 中 `LivebuySDK` 的 `:podspec =>` URL **必須**改指 `v4.28.0`（或更新）的 release——
  仍指向舊 release 的 podspec 時，`pod install` 會因不滿足 `~> 4.28` 而失敗。

> drop-in 播放器在 `'advance'` 且無下一支時自動關閉的判斷屬 `livebuy-react-native-reference-ui`，見該套件
> `1.14.0` 的 CHANGELOG（`rb-rn-vod-ended-no-next-close`）。
>
> **驗證範圍**：`npm run typecheck` 與 `npx jest` 全套通過（含 `vodEndBehavior` 轉發與 `getVodEndBehavior` 測試）。
> **未經真機或模擬器實測。**

## [2.9.2] - 2026-10-02

> **core，patch，零 BREAKING，零 JS／TS 與 bridge 原始碼變更。** 同步發 `livebuy-react-native-ui` `1.12.2`
> （純 metadata，見下一段）；`livebuy-react-native-reference-ui`（`1.11.1`）不發。

### Changed

- **Android bridge 的 core pin `tv.livebuy:livebuy` `4.26.0` → `4.26.1`**（`rn-android-bridge-core-pin-4-26-1`）：
  `4.26.1` 的 AAR 在 consumer 規則補上 WorkManager／Room 反射建構子的三條 keep，開縮碼的 host 不必再為
  Livebuy SDK 寫任何 keep 規則（`androidx.work.**` / `androidx.room.**` 也不必自己補）。以本 repo 的範例 host
  （RN 0.76 範本的 release 設定 `proguard-android.txt`、host 沒有任何 keep 規則）在模擬器對真實後端實測：
  `4.26.0` 與 `4.26.1` 都能啟動並以原生 core 播放——RN 範本這組縮碼設定在 `4.26.0` 本來就沒有撞到
  WorkManager 啟動崩潰；會撞到的是較激進的縮碼設定（例如 Flutter 預設的 release build）。本版屬防禦性追新，
  讓使用其他縮碼設定的 RN host 也不必自己補規則。未經真機驗證。

## [2.9.1] - 2026-10-02

> **core，patch，零 BREAKING，零 JS／TS 與 bridge 原始碼變更。** 同步發 `livebuy-react-native-ui`
> `1.12.1`（純 metadata，見下一段）；`livebuy-react-native-reference-ui`（`1.11.1`）不發。

### Fixed

- **Android host 開 R8 且未自行補 `tv.livebuy.**` keep 規則時 API 解析全部失效**（`rn-android-bridge-core-pin-4-26-0`）：Android bridge 的
  core pin `tv.livebuy:livebuy` 由 `4.24.0` 升到 `4.26.0`。`4.26.0` 的 AAR 自帶 Gson 反射目標的 consumer
  keep 規則與 `-dontwarn okhttp3.** / okio.**`，host 自動套用、不必自己寫；先前的 core 在 host 開
  `minifyEnabled true` 時 DTO 會被 R8 整個移除。`4.24.0` → `4.26.0` 之間 core 模組的 main 原始碼只有註解
  變動，bridge 呼叫點不受影響（已對已發佈的 `livebuy-4.26.0.aar` 核對 bridge 全部 `import` 與
  `retryPendingAction` / `discardPendingAction` / `dispatchAuthRequired` / `load(String, Double)` /
  `isMuted` 簽章）。iOS 側 podspec `~> 4.23` 不變——iOS `4.26.0` 的隱私清單於 `pod update` 後自動取得。
  未在 RN host 上實際開 R8 建置驗證（原生 sample 以同一 AAR 規則在模擬器驗過）。

## [2.9.0] - 2026-09-29

> **core（`livebuy-react-native`），minor，無公開符號移除、無簽章破壞。** 新增從 JS 派發統一
> `AUTH_REQUIRED` 與 JS 端 pending-retry 註冊表。原生相依不變（Android pin `4.24.0`、iOS 下限 `~> 4.23`，
> 皆已含 bridge 使用的 `dispatchAuthRequired(... retryToken ...)`）。

### Added

- **`LivebuySDK.dispatchAuthRequired(triggerAction, opts?): Promise<boolean>`** 與 **`LivebuySDK.registerPendingRetry(action): string`**
  (`rn-dispatch-auth-required-js-pending-retry-core`): 從 JS 派發統一 `AUTH_REQUIRED` 事件（橋接原生同名 API，只送非空欄位），
  並提供 JS 端 pending-retry 註冊表（`js-` 前綴 token；`retryPendingAction` / `discardPendingAction` 先查 JS 表、未命中落回原生；
  `clearUser()` 清空）。原生 token 仍不可由 JS 註冊。

## [2.8.0] - 2026-09-29

> **core（`livebuy-react-native`），minor，無公開符號移除、無簽章破壞。** 新增登入後重試
> 被 `AUTH_REQUIRED` 攔下動作的 public API。**相容性注意**：本版把 iOS 相依下限由 `~> 4.0`
> 升為 `~> 4.23`（不會再解析到 iOS SDK < 4.23；`Livebuy.retryPendingAction(token:)` 只存在於
> 4.23.0 之後）、Android 橋接 pin 由 `4.23.0` 升為 `4.24.0`。消費端若鎖在較舊的 iOS SDK
> 版本，升級本套件時需一併升 iOS SDK 至 4.23 以上。

### Added

- **`LivebuySDK.retryPendingAction(token): Promise<boolean>` / `discardPendingAction(token): Promise<void>`**
  (`rn-auth-required-pending-action-retry-core`): 登入後以 `AUTH_REQUIRED` 事件的 `retry_token` 明確重試（或丟棄）
  被攔下的動作，parity iOS 4.23.0 / Android 4.24.0。未知 token → `false`。不包 `registerPendingRetry`（closure 無法跨 bridge）。
- `LBAuthRequiredParams.retry_token?: string` 型別。

### Changed

- `react-native/livebuy-react-native.podspec` iOS 相依下限 `LivebuySDK` `~> 4.0` → `~> 4.23`
  （橋接呼叫 `Livebuy.retryPendingAction(token:)`，只存在於 iOS SDK 4.23.0 之後）。
- `react-native/android/build.gradle` 核心相依 pin `tv.livebuy:livebuy` `4.23.0` → `4.24.0`（新 API 只存在於 4.24.0 之後）。

## [2.7.1] - 2026-09-25

> **Patch — regression fix for a broken v2.7.0 release.** `v2.7.0` shipped with
> `react-native/android/build.gradle`'s core dependency pin (`tv.livebuy:livebuy`) still
> at `4.22.0`, one version behind a core symbol the Android bridge
> (`LivebuyPlayerViewManager.kt:482`) already referenced unconditionally on every "load"
> command: `LivebuyPlayerView.load(videoId, startAt)` — the two-arg overload, introduced
> in `android-v4.23.0` (commit `63ecf6fbf`, `android-player-load-initial-seek-core`).
> `4.22.0` only has the one-arg `load(String)`. Confirmed by downloading both real
> published AARs and running `javap` on `tv.livebuy.sdk.player.LivebuyPlayerView`. The
> published `v2.7.0` tag itself fails to compile for any consumer resolving the real
> remote Maven artifact — same failure class as the Flutter sibling's `v2.5.0` → `v2.5.1`
> incident. `v2.7.0` cannot be overwritten, so this patch supersedes it. This release
> only bumps the pin to `4.23.0` (`rn-android-bridge-core-pin-4-23-0`); no Dart/TS or
> bridge Kotlin source changed. **Zero BREAKING.**

### Fixed

- **`react-native/android/build.gradle` core dependency pin bumped `4.22.0` → `4.23.0`**
  (`rn-android-bridge-core-pin-4-23-0`): closes the real compile-time symbol gap that
  made the published `v2.7.0` Android build fail (`LivebuyPlayerView.load(videoId,
  startAt)` two-arg overload). No Dart/TS or bridge Kotlin source changed — pin
  coordinate + explanatory comment only.

## [2.7.0] - 2026-09-25

> **core（`livebuy-react-native`），minor，零 BREAKING。** 自 `2.6.0`（發版準備，尚未實際
> publish）以來累積 2 個內容 commit，皆為既有跨平台能力的 RN parity 延伸，純 additive。

### Added

- **`load` 橋接新增可選初始 seek 秒數**（`rn-player-load-initial-seek-core`，parity
  iOS/Android 既有 `load(videoId:startAt:)`）：`LivebuyPlayerCoreRef.load` / declarative
  `LivebuyPlayerCoreProps` 新增可選 `startAt?: number`，原生橋接（iOS `LivebuyRNBridge`／
  Android `LivebuyPlayerViewManager`）轉發到既有已支援 `startAt` 的原生方法，讓 host 能「開一支
  指定影片直接跳到指定時間點」，不重做任何業務邏輯（intro-aware、直播靜默丟棄、一次性套用皆由
  原生側消化）。
- **通知事件 TypeScript 型別補上 `position`**（`rn-event-progress-timestamp-core`，parity
  iOS/Android 已完成的 `event-progress-timestamp`）：`LivebuyEvents.ts` 12 個既有 typed params
  interface（9 個必填、3 個選填）補上目前播放進度秒數。原生橋接對通知型事件的 `params` 本就整包
  泛型透傳（無 per-key allowlist），此前 runtime payload 已帶這個值，本次只是補齊型別定義本身；
  不改任何 runtime 邏輯、不改任何原生橋接碼。

## [2.6.0] - 2026-09-23

> **core（`livebuy-react-native`），minor，零 BREAKING。** 自 `2.5.1` 以來累積 3 個既有內容
> commit + 本輪新增 1 個 Android bridge core pin 追新。

### Added

- 直播結束畫面顯示真實直播時長（`rb-rn-endscreen-live-duration`，含原生 bridge 補傳
  `live_duration_seconds` wire key）。

### Fixed

- Android bridge：背景化 / PiP 關閉（X）補轉發暫停（`rn-android-pause-on-background-core`）。
- RN `LivebuyPlayerCore`/`WidgetCore` 補 `onLayout` 確認再送首次指令，修正掛載時序 race
  （`rn-player-core-load-mount-race-core`）。
- **⚠️ `react-native/android/build.gradle` core dependency pin 追新 `4.21.2` → `4.22.0`**
  （`rn-android-bridge-core-pin-4-22-0`，parity Flutter `2.5.3`/`flutter-android-bridge-
  core-pin-4-22-0`）：現行 pin `4.21.2` 對本檔上面已記錄的
  `直播結束畫面顯示真實直播時長`（`rb-rn-endscreen-live-duration`）其實已經編譯不過——該
  change 的 bridge Kotlin 原始碼已直接讀取 `LBPlayerMomentState.liveDurationSeconds`，這個
  欄位只存在於 Android core `4.22.0`（`endscreen-live-duration-android-core`），`4.21.2`
  不含，對真實已發布 remote artifact 編譯會失敗（monorepo CI 因 mavenLocal 一律從 HEAD 源碼
  建置而測不出）。同批 `4.22.0` 也修好了下面
  `livebuy-react-native-reference-ui 1.10.0` 新增的「開場影片乾淨模式展開進度條改為完全可
  互動」的原生行為缺口——`togglePlayPause()`/`seek()`/`seekBy()`/進度回報在開場 MP4 播放期間
  未路由到 introEngine，是拖動 seek／播放暫停按鈕沒效果的根本原因，兩者在同一個 core 版本一併
  修復。

## [2.5.1] - 2026-09-21

> **core（`livebuy-react-native`），patch，零 BREAKING。** 自 `2.5.0` 以來累積 2 個內容
> commit：1 個既有 auto-enter PiP 修復 + 1 個 Android bridge core pin 追新（追平既有兩版
> drift）。

### Fixed

- **Android bridge：播放器 dispose 時解除 API 31+ 系統 auto-enter PiP**
  （`android-bridge-auto-pip-disarm-on-dispose-core`）：`installAutoPip` 掛載時對 host Activity
  寫的 `setAutoEnterEnabled(true)` 此前從未在 `dispose()` 撤回，auto-enter 是 Activity 的屬性、
  比 view 長壽，關閉播放器後按 Home 會把 app 當下畫面（例如商店首頁）塞進 PiP 小窗（Flutter
  sibling 於 Pixel 7 API 34 實測，RN 為同一份 wiring 鏡像）。現在只撤回 bridge 自己成功 arm 過的
  （arm 寫入改包 `runCatching`，失敗不 crash、不偽報成功），host 自設的 PiP params 不受影響；
  決策抽成純函式 `AutoPipPolicy.shouldDisarmOnDispose` 並補 JVM 測試。host 零改動。
- **⚠️ `react-native/android/build.gradle` core dependency pin 追新 `4.19.0` → `4.21.2`**
  （`fix-android-view-mode-pip-state-change-core` 的 consumer 端追新，追平此前已存在的兩版
  drift）：此 pin 此前停在 `4.19.0`，落後 Android core 現版兩個版本；本輪追新的重點是 Android
  core `4.21.2` 補齊了 `LivebuyPlayerView.notifyPictureInPictureModeChanged`（View-mode，本
  bridge 走的正是這條路徑）原本完全不 emit 統一事件 `PIP_STATE_CHANGE` 的既有缺口——這個 pin
  若不追新，下面 `livebuy-react-native-reference-ui 1.9.1` 新增的
  `rn-android-pip-hide-chrome-reference-ui` 訂閱的事件實際上永遠不會抵達，是一段看似正確、
  實際死碼的功能（同一種 regression 模式見 Flutter `2.5.1` 那筆——core symbol 已被 bridge/
  reference-ui 引用但 pin 沒追新）。無 JS/TS 或 bridge Kotlin 行為改動，純 pin coordinate
  提升。

## [2.5.0] - 2026-09-20

> **core（`livebuy-react-native`），minor，零 BREAKING。** 自 `2.4.0` 以來累積 2 個內容
> commit（另 1 個 Android bridge core pin 追新已獨立折入 `2.4.0`），主軸是 Android
> scrub-tolerance 橋接與一個 bridge 事件註冊缺漏造成的當機修復。

### Added

- **RN JS ref 新增 Android-only `beginScrub()`/`endScrub()`**（`rn-vod-scrub-seek-tolerance-core`），
  鏡射 Android core 既有的 `CLOSEST_SYNC`/`EXACT` scrub-tolerance 動態切換。

### Fixed

- **修復 Android native module `receiveCommand` 從未真正轉發 `togglePlayPause`/`seekBy`**
  （既有 spec 記錄缺口，此前靜默 no-op，`rn-vod-scrub-seek-tolerance-core`）。
- **修復 iOS bridge `RCTEventEmitter` 未註冊 `LBPlaybackProgressChange`/`LBReplayChatRevealed`
  事件名稱**：兩者實際觸發時會直接觸發 hard crash（redbox）——`RCTEventEmitter` 對未註冊事件
  名稱是硬錯誤、非靜默 no-op；bridge 事件註冊清單缺漏，與這兩個功能本身程式碼無關
  （`fix-rn-bridge-unregistered-events`）。

## [2.4.0] - 2026-09-13

> **core（`livebuy-react-native`），minor，零 BREAKING。** 自 `2.3.0` 以來累積 5 個內容
> commit + 1 輪 Android bridge core pin 追新，主軸是加購前登入攔截、`CART_ADD_REQUEST`
> 補回傳加購數量、觀看人數死接線修復、回放聊天室主播身分判斷修復，以及一輪例行 pin bump
> （`4.18.0`→`4.19.0`）。

### Added

- **加購前本地攔截未登入使用者**（`rn-add-to-cart-login-gate-core`）：新增全域設定
  `requireLoginForAddToCart`（default `false`，additive），parity iOS/Android。
- **`CART_ADD_REQUEST` 事件補回傳加購數量**（`cart-add-request-num-rn-core`，`num`），additive
  欄位，parity iOS/Android。

### Fixed

- **觀看人數死接線修復**（`rn-viewer-count-bridge-core`）：native bridge 補上觀看人數轉發，
  core 層資料早已到位、僅欠這一步接線。
- **回放聊天室主播身分改用 `kind` 優先判斷**（`fix-rn-comment-kind-wire-priority-core`），修
  復既有以 `name` 是否非空推導方向相反的 bug，parity iOS/Android/Flutter。
- **Android bridge core pin 例行追新 `4.18.0` → `4.19.0`**（`react-native/android/build.gradle`，
  `rn-android-bridge-core-pin-4-19-0`，已核對 `livebuy-android-sdk/CHANGELOG.md` 的 `[4.19.0]`
  條目確認本輪 `:livebuy` core 模組零 BREAKING、且新增的兩項（`requireLoginForAddToCart` 純
  JS/TS 側實作不經過 native bridge、`CART_ADD_REQUEST.num` 走整包泛型透傳不需 bridge Kotlin
  跟著改）皆與本 bridge 原始碼無關，回到例行維護，不需符號級驗證）。

### Deprecated

- **`addToCart` 的 `ids`（批次結帳模式）標記淘汰**（`deprecate-cart-purchase-ids-mode`）：查證
  零呼叫端使用，加 doc comment 說明，預告下一個四端同步的 major 版本移除。零執行期行為改變，
  parity 四端。

## [2.3.0] - 2026-09-11

> **core（`livebuy-react-native`），minor，含 1 項 ⚠️ BREAKING。** 自 `2.2.0` 以來累積 13 個內容
> commit（另 5 個 sample/CI 工具鏈 docs-only 不列入），主軸是 bridge 補齊多項 channel 資料轉發
> 欄位（公告/訪客留言/推薦影片/介紹中商品/搶購旗標/回放聊天漸進式揭露）、真機測試修復三個
> Android 播放崩潰/黑屏 bug，以及三輪 Android bridge core pin 追新
> （`4.11.0`→`4.16.0`→`4.17.0`→`4.18.0`）。

### Added

- **channel 資料轉發批次**：頻道公告文字（`rn-channel-notice-bridge-core`，`notice`/`sysNotice`）、
  訪客留言（`rn-guest-comment-channel-bridge-core`，parity Flutter）、下一支推薦影片
  （`rn-endscreen-next-bridge-core`，`channel.next[]`，為 EndScreen 倒數變體鋪路）、介紹中商品/
  商品袋（`rn-moment-products-bridge-core`，`onMomentStateChange` 補轉發 `products`/
  `narratingProduct`）、搶購旗標（`channel-flash-sale-flag-core-rn`，`isFlashSale`）、回放聊天室
  原生漸進式揭露事件轉發（`fix-rn-replay-chat-progressive-reveal-core`，`onReplayChatRevealed`，
  parity iOS/Android 既有 seam；reference-ui 容器接線見 `livebuy-react-native-reference-ui` 套件）。
- **`isMuted()` 查詢出口**（`mute-preference-persist-across-session-rn-core`）：讓 host/template
  層能查詢所包覆原生 Player（iOS/Android）目前實際的靜音狀態。
- **`LivebuySDK.currentShopId()` 讀回介面**（`rn-live-now-pill-auto-shopid-turnkey-core`），
  parity iOS/Android/Flutter，為 reference-ui 消費端（現正直播 pill 自動 shopId fallback）鋪路。

### Fixed

- **真機測試發現的三個 Android 播放崩潰/黑屏 bug**（`android-live-playback-real-device-fixes-core`）：
  `LivebuyRNModule` 缺 `@ReactModule` annotation 導致開播放器必然 crash、core SDK media3
  版本被 host app 自身依賴覆蓋讓已修過的黑屏 bug 用新機制復發、IVS render surface 在 RN 的
  Yoga-driven view tree 裡量到 0×0（真正的黑屏根因）。三者皆已在實機（Samsung SM-G887F）驗證
  修復有效。
- **Android bridge core pin 追新 `4.17.0` → `4.18.0`**（`react-native/android/build.gradle`，
  `rn-android-bridge-core-pin-4-18-0`）——**非純例行維護**：已核對 `livebuy-android-sdk/CHANGELOG.md`
  的 `[4.18.0]` 條目，確認 `:livebuy` core 模組這輪新增 `LivebuyPlayerView` public read-only
  `isMuted` getter（`mute-preference-persist-across-session-android-core`），而 bridge
  `LivebuyRNModule.kt:502`（`isMuted` Promise accessor，`mute-preference-persist-across-session-rn-core`
  已於更早的 change 接上）已經呼叫 `view?.isMuted ?: false`——pin 落在 `4.17.0`（該版 core 無此
  getter）期間，這個呼叫對其宣告版本理論上編譯不過；本次 bump 正是補上這個符號缺口的必要條件。
  其餘 `[4.18.0]` core 項目（主播斷線重試耗盡後的確認式恢復、開場片 `setMuted` 延續到主播放、
  `PollManager` 首輪 poll 改立即發送〔Android-only，修復進直播間訊息延遲、追平 iOS 既有行為〕）皆
  不影響既有 bridge 呼叫點簽章；其餘全部項目皆為 reference-ui/template 層，與本次 pin bump 無
  關。除了既有的 import 級核對，本輪額外以 `javap` 反組譯確認 `isMuted` getter 真的存在於新 AAR
  內。
- **Android bridge core pin 例行追新 `4.16.0` → `4.17.0`**（`react-native/android/build.gradle`，
  `rn-android-bridge-core-pin-4-17-0`，已核對 `livebuy-android-sdk/CHANGELOG.md` 的 `[4.17.0]`
  條目確認本輪 `:livebuy` core 模組零改動——全部 Added/Changed/Fixed 項目皆為
  reference-ui-internal/template 範圍，唯一相關項目是新增一支 Robolectric regression test，純測試
  無生產程式碼變動；本次只跨 1 個版本、發版後很快就被跟進，非重蹈上一輪 5 個月落後的覆轍）。
- **Android bridge core pin 例行追新 `4.11.0` → `4.16.0`**（`react-native/android/build.gradle`，
  `rn-android-bridge-core-pin-4-16-0`，已逐版核對 v4.12.0-4.16.0 系列所有 BREAKING 項皆為
  reference-ui-internal/template 範圍、不影響 bridge 原始碼，純例行維護——落後 5 個小版本、耗時
  5 個月才被跟進，對照組 Flutter 同款依賴這段期間持續有人 bump）。

### ⚠️ BREAKING

- **`LBConfigOptions.apiKey` 型別 `number` → `string`**（`rn-configure-apikey-string-type-core`）
  ——修正一個從 bridge 誕生以來就存在、必然 crash 的型別 bug：原生 Android bridge
  `LivebuyRNModule.configure(apiKey: String, ...)` 一直要求字串，兩份既有 spec
  （`sdk/react-native.md`、`rn-integration-guide/spec.md`）也一直寫的是 `apiKey: string`，唯獨
  `.ts` 型別宣告寫成 `number`；照著這個（錯誤）型別傳數字時，JS number 序列化成 native
  `Double`，原生端 `ReadableNativeArray.getString()` 讀取時直接擲出
  `java.lang.Double cannot be cast to java.lang.String`，`configure()` 當下 crash（實機驗證：
  Samsung SM-G887F）。同時在 `configure()` 呼叫 native bridge 前的 chokepoint 加上防禦性
  `String(options.apiKey)`，即使呼叫端繞過型別檢查也不會讓非字串值跨過 bridge。既有呼叫端如果
  傳數字字面量（如 `123`）需要改成字串（如 `'123'`）；執行期行為只會變得更正確，不是劣化。

## [2.2.0] - 2026-09-08

> **core（`livebuy-react-native`），minor，非 BREAKING。** 自 `2.1.0` 以來累積 1 個 commit，
> 補齊 Flutter 同源的 channel 資料橋接缺口。

### Added

- **`LBPlayerChannelInfo.shopIntro?: string`**（`channel-shop-intro-bridge-core-rn`，additive、
  非 BREAKING）——iOS/Android 原生 core 早已透傳店家簡介文字，RN 這端此前從未橋接，導致
  reference-ui 的直播資訊面板店家簡介欄位恆空。本次補上 wire 欄位 + 去重快照同步（parity
  Flutter 同批修復）。

## [2.1.0] - 2026-09-07

> **core（`livebuy-react-native`），minor，含 1 項 ⚠️ BREAKING。** 自 `2.0.2` 以來累積 5 個
> commit，與 v4.14.0 iOS/Android/Flutter 同源的四端 parity 補課批次之 core bridge 部分。

### Added

- **`LBVideoItem.goods?: LBFeaturedGood`**（video-linked-goods-core-rn，additive、非
  BREAKING）——iOS / Android 原生 core 的 `LBVideoItem` 早已帶 `goods: LBFeaturedGood?`（widget
  輪播卡縮圖下方的連結商品價格預覽卡，`/sdk/widget` / `/sdk/widget/live` 既有欄位），RN 這端此前
  從未接上，是純粹的橋接缺口。本次補上：新增 `export interface LBFeaturedGood`（`name` / `pic` /
  `price` / `originalPrice`: `string`，`soldOut` / `stock` / `status`: `number`）；`LBVideoItem`
  新增 optional `goods?` 欄位；兩支原生 bridge 的 `serializeVideoItem`（`fetchLatestLive` 與
  `fetchWidget` `videos[]` 共用）新增 `goods` 序列化（無連結商品時省略 key，非 JS `null`）；
  `fetchLatestLive` 的回傳路徑對 `goods` 子欄位做容錯反序列化（缺 / `null` / 型別不符皆為
  `undefined`，不拋例外）。`fetchWidget` 維持既有 raw passthrough 契約不變。
- `channel.type` bridge 欄位（additive，供回放版型判斷消費）。
- header chrome 三欄位 `shopName`/`shopLogo`/`shareUrl` bridge 補傳（additive）。
- `enableDirectCloseButton` 全域預設設定新增（additive，見下方 BREAKING 段其預設值）。

### ⚠️ BREAKING

- **`enableDirectCloseButton` 全域預設值 `false → true`**（`rn-player-direct-close-button-
  default-true`）——與 iOS/Android/Flutter 同批對等變更，行為面 BREAKING、非源碼相容面：既有
  `configure()` call site 不帶此參數仍可編譯，但省略時的解析預設值、以及模組尚未呼叫過
  `configure()` 時的初始狀態，皆從「兩段式關閉（先收合再點懸浮小卡關閉鈕）」改為「一鍵直接
  關閉」。想維持舊行為的 host 需明確傳 `enableDirectCloseButton: false`。

## [2.0.2] - 2026-09-02

### Fixed

`2.0.1` fixed the originally-reported iOS compile error, but the same and a neighboring native
bridge file had never actually compiled far enough for several other pre-existing bugs to
surface. This release fixes all of them, found by actually compiling the real native bridge
source against the real, currently-published core SDK end-to-end:

- **iOS**: two more bugs in the widget bridge (a type-inference issue in the widget-response
  event emitter; a model no longer decodable via `JSONDecoder`).
- **iOS**: the main player bridge (`LivebuyRNBridge.swift`) had never compiled successfully
  against a real SDK at all — three more non-decodable-model issues, 26 sub-component command
  handlers reaching into now-inaccessible internal SDK properties (rewired to the SDK's public
  action API), an `apiKey` type mismatch, and one missing forwarding method.
- **Android**: no changes — `2.0.1` already fixed everything reported there.

If you installed `2.0.1` (iOS) and it still didn't compile, upgrade to `2.0.2` — no other changes,
no migration needed. If you hit a *different* native compile error after installing `2.0.2`,
please report it.

---

> **既有紀錄補正**（本次發版盤點時發現，非本輪造成）：`livebuy-react-native`（主橋接套件）
> 自身的 `[2.0.2]` 發版當時，實際還一併包含了以下 2 項內容，先前未列入該版 CHANGELOG——已
> 外部核實 `github.com/ariesweng/livebuy-react-native` tag `v2.0.2` 的已發佈原始碼確實含這
> 兩項：①`activeEvents()`/`LBActiveEvent` 底層新增 VOD 正在介紹中商品訊號同批的
> `LBPlaybackProgress`/`togglePlayPause`/`seekBy` playback-progress bridge API（core，
> parity iOS/Android，`rn-vod-playback-progress-core`）；②Android bridge core pin 例行追新
> `4.10.0` → `4.11.0`（`rn-android-bridge-core-pin-4-11-0`，已確認 v4.11.0 唯一 BREAKING 項
> 不影響 bridge 原始碼）。兩項皆已真實隨 `v2.0.2` 對外發布，不影響任何版號判定，純文件補記。

## [2.0.1] - 2026-09-01

### Fixed

- **iOS bridge failed to compile** — `LivebuyWidgetViewManager.swift` referenced a bare
  `LivebuyWidget` type that no longer exists in the `LivebuySDK` module (renamed to
  `LivebuyWidgetCore` upstream); every 4.x core SDK version hit
  `error: cannot find type 'LivebuyWidget' in scope`. Fixed by updating the reference to
  `LivebuyWidgetCore` — behavior and signature are unchanged.
- **Android bridge failed to compile** — three command handlers in
  `LivebuyPlayerViewManager.kt` (`load` / `sendChat` / `requestEventJoin`) passed a nullable
  `String?` where the core SDK requires non-null `String`, producing `Argument type mismatch`
  errors. Fixed with the same null-handling already used by sibling commands in the same file.
- **Android bridge failed to compile on newer React Native** — `LivebuyRNModule.kt` called an
  unqualified `currentActivity`, which no longer resolves on React Native versions where the
  base `ReactContextBaseJavaModule` class was rewritten in Kotlin (observed on RN 0.85+,
  including 0.87.1 with the New Architecture). Fixed by using `reactContext.currentActivity`.

If you installed `2.0.0` and hit any of the errors above, upgrade to `2.0.1` — no other changes,
no migration needed.

## [2.0.0] - 2026-09-01

### Added

First real release of the `livebuy-react-native` mirror repository. Headless core bridge for
iOS/Android (native `LivebuyRNBridge` + `LivebuyPlayerView`), request signing, polling, and the
unified event bus. See the [React Native partner integration
quickstart](https://github.com/ariesweng/livebuy-react-native/blob/main/README.md) or request the
**component-contracts** document from your Livebuy contact for the full API surface and event
catalogue.
