import { NativeModules } from 'react-native';
import type { SDKConfig } from './SDKConfig';
import { withModeration } from './SDKConfig';
import {
  registerJsPendingRetry,
  takeJsPendingRetry,
  discardJsPendingRetry,
  clearJsPendingRetries,
} from './pendingRetryRegistry';
import { getSdkEventEmitter } from './LivebuyEvents';
import { createLanguageCache, type LBLanguageListener } from './languageCache';
import { isInAppBrowsableUrl } from './LBInAppBrowserURL';
import { installAccessTokenRelay, type LBAccessTokenProvider } from './accessTokenRelay';

const { LivebuyRNBridge } = NativeModules;

// MARK: - Domain types

export interface LBUser {
  /** Required on setUser(); optional on configure(). */
  displayName: string;
  avatarUrl?: string;
  externalUserId?: string;
}

export interface LBConfigOptions {
  apiKey: string;
  secret: string;
  /** Access-token mode only — use {@link LBAccessTokenConfigOptions}. */
  accessTokenProvider?: never;
  /** Access-token mode only — use {@link LBAccessTokenConfigOptions}. */
  memberId?: never;
  /** Access-token mode only — use {@link LBAccessTokenConfigOptions}. */
  memberName?: never;
  /**
   * Shop ID (base-62 encoded, e.g. `"Pw8PJ99J"`). Determines which shop's
   * `/sdk/config` is fetched and is the scope key for the on-disk cache
   * (`lb_sdk_config_{shopId}`). Required — Platform Key switching shops
   * must re-configure with the new shopId. Per `sdk-config` capability.
   */
  shopId: string;
  /**
   * API major version sent as `X-API-Version` header by the native SDK.
   * Default `1`. Invalid (0 / negative) values fall back to `1` natively
   * with a debug log. Per api-version-resilience.
   */
  apiVersion?: number;
  lang?: LBLocaleCode;
  user?: Partial<LBUser>;
  /**
   * Auto-enter Picture-in-Picture when a navigation interceptor event (`PRODUCT_CLICK` /
   * `AUTH_REQUIRED` / `INFO_CUSTOMER_SERVICE`) is taken over by the listener; when PiP is not
   * possible the native player pauses instead. **Default `false` on React Native**
   * (resume-after-intercept-rn-core) — the native iOS / Android default is `true`, but the RN
   * bridge always reports those events as taken over (JS cannot answer synchronously), so with
   * `true` every intercepted tap would PiP or pause the player.
   *
   * If you pass `true`, you MUST call {@link LivebuySDK.resumeAfterIntercept} when the viewer
   * returns to the player (e.g. when your product / login / customer-service screen closes), or
   * the player stays in PiP / paused.
   */
  autoPipOnIntercept?: boolean;
  /**
   * Max wait for `/sdk/config` on the no-cache blocking path AND the
   * background-refresh path. Default 5000 ms. Invalid (≤0) values fall back
   * to 5000 natively with a debug log. Per `sdk-config` capability.
   */
  configFetchTimeoutMs?: number;
  /**
   * Opt-in for Meta conversion-attribution context (`conversion-attribution-context`).
   * Default `false`. When enabled, the native SDK injects non-empty
   * `fbp` / `fbc` / `referer` into every backend request (centrally, no per-call
   * site); when disabled nothing is generated, persisted, or injected (ATT /
   * privacy: no silent tracking — host owns ATT / GDPR consent). The SDK never
   * sends `ip` / `agent` and never embeds the Facebook SDK. Feed `fbc` via
   * {@link captureAdClick} / {@link setFbclid}, `referer` via {@link setReferer}.
   */
  enableConversionAttribution?: boolean;
  /**
   * Opt-OUT for thermal-aware power-profile adaptation (`power-profile-adaptation`).
   * Default `true` — as the device heats up the native SDK auto down-scales live
   * playback (lower quality cap + longer poll interval) and restores symmetrically
   * as it cools. Pass `false` to keep the subsystem dormant (fixed behaviour). No
   * effect where the platform thermal API is unavailable (iOS pre-thermal /
   * Android API < 29 → always `full`). The native SDK owns the adaptation; the host
   * can read the current tier via {@link currentPowerProfile} and observe changes via
   * the `POWER_PROFILE_CHANGED` unified event.
   */
  enablePowerProfileAdaptation?: boolean;
  /**
   * Opt-OUT for SDK-native `/stat` telemetry (`sdk-stat-reporting`). Default
   * `true` (on). The native SDK sends `/stat` datapoints (video_pv /
   * video_people / video_share / live_like / bag_click / goods_* + person_time /
   * person_duration watch timers). The `/stat` wire carries only `type` +
   * video/goods `id` + `val`/`link`/`bid`/`len` (no PII, no device id, no ip), so
   * it defaults on — unlike {@link enableConversionAttribution}, which stays
   * opt-in because it carries Meta attribution ids (PII). Pass `false` to fully
   * disable: the native SDK generates no state, persists nothing, and sends
   * nothing (headless; ATT / GDPR consent is the host's responsibility).
   *
   * RN is a pass-through wrapper: this flag is forwarded to the native `configure`
   * and ALL `/stat` sending / timing / dedupe happens in the wrapped iOS / Android
   * native SDK — the JS layer never sends `/stat` itself. Erase persisted state
   * via {@link clearStatContext}.
   */
  enableStatReporting?: boolean;
  /**
   * SDK-wide environment selector (`sdk-stat-endpoint-environment-selection-core` +
   * `sdk-data-api-environment-selection-core` / `android-data-api-environment-selection-core`).
   * Default `'production'`. It now has TWO consumers, both resolved natively:
   *   1. The data API base URL for every `/sdk/*` request: `'develop'` →
   *      `https://develop-admin.livebuy.tv/v1`, `'production'` (or omitted) →
   *      `https://api.livebuy.tv/v1`.
   *   2. The direct-send `/stat` telemetry endpoint: `'develop'` →
   *      `https://develop.livebuy.tv/stat`, `'production'` (or omitted) →
   *      `https://livebuy.tv/stat`.
   * RN is a pass-through wrapper — this flag is forwarded to the native
   * `configure(...environment)`; BOTH the data API base URL selection and the `/stat`
   * endpoint selection (plus all `/stat` sending) happen in the wrapped iOS / Android
   * native SDK, so the JS layer resolves no URL of its own. `environment` switches
   * URLs ONLY, never credentials: develop has its own backend credentials, so a host
   * selecting `'develop'` MUST pass matching dev `apiKey` / `secret` / `shopId`.
   * Orthogonal to {@link enableStatReporting} (that governs whether `/stat` is sent,
   * never which endpoint).
   */
  environment?: LBEnvironment;
  /**
   * Global default for the player's top-right close-button behavior
   * (`rn-player-direct-close-button`). Default `true` (current behavior:
   * tapping the button closes the player directly, single tap, no
   * intermediate step — `rn-player-direct-close-button-default-true`,
   * a deliberate breaking UX change from the prior `false` default). Pass
   * `false` to opt back into the two-step close (tapping the button
   * collapses the player into the bottom-right floating card; the host then
   * dismisses it via the floating card's own × button).
   *
   * **JS-only, NOT forwarded to the native bridge.** Unlike most
   * `LBConfigOptions` flags, this one is never sent to
   * `LivebuyRNBridge.configure(...)` — it only drives which button behavior
   * RN's own `.tsx`-rendered reference-ui components render
   * (`react-native-reference-ui`'s `PlayerHeaderBarView` /
   * `CollapsibleLivebuyPlayer`), which native iOS/Android never sees or
   * needs to know about. iOS/Android carry their own independent core flags
   * for the same UX decision (`player-direct-close-button-core` /
   * `android-player-direct-close-button-core`) — none of the four platforms'
   * core changes depend on each other's choice. Read the current value via
   * {@link LivebuySDK.isDirectCloseButtonEnabled}.
   */
  enableDirectCloseButton?: boolean;
  /**
   * Global default requiring login before add-to-cart
   * (`rn-add-to-cart-login-gate-core`). Default `false` (current behavior: the
   * SDK does not proactively block a guest's add-to-cart; `/sdk/video/addcart`
   * sends normally, and only an empty-`buy_no` backend response passively
   * triggers the existing `cart-needs-login-gate` reference-ui). Pass `true`
   * to require login before add-to-cart.
   *
   * **JS-only, NOT forwarded to the native bridge — and NOT persisted.**
   * Mirrors {@link enableDirectCloseButton}'s rationale (see that field's doc
   * comment): this flag only drives whether RN's own JS add-to-cart logic
   * (`react-native-ui`'s `DefaultTemplate.addToCart()`, a downstream template
   * change) blocks locally before calling
   * {@link LivebuySDK.addToCart} — the native iOS/Android SDK never sees or
   * needs to know about it (each platform carries its own independent core
   * flag for the same UX decision: `add-to-cart-login-gate-core` /
   * `android-add-to-cart-login-gate-core`, which DO forward to their native
   * `configure(...)` and persist to platform storage — unlike this RN flag,
   * which lives only in this module's memory and resets to `false` on every
   * fresh load). Read the current value via
   * {@link LivebuySDK.isRequireLoginForAddToCartEnabled}.
   */
  requireLoginForAddToCart?: boolean;
  /**
   * What the player does when a VOD / 回放 (`liveStatus != 1`) video finishes
   * playing naturally (`vod-end-loop-rn-core`, parity iOS / Android core 4.28.0
   * `configure(..., vodEndBehavior:)`). Default `'loop'`.
   *
   *   • `'loop'` (default) — replay the current video from the start (IG Reels /
   *     TikTok style), whether or not a next video exists. The player state still
   *     surfaces `ended` once (a "finished one loop" signal) before returning to
   *     `playing`; no auto-advance to the next video.
   *   • `'advance'` — the legacy behavior before core 4.28.0: with a next video,
   *     load it directly; without one, stay at `ended`.
   *
   * LIVE (`liveStatus == 1`) end is unaffected by either value.
   *
   * **Behavior change:** hosts that relied on VOD auto-advancing to the next video
   * must now pass `vodEndBehavior: 'advance'` to keep that behavior.
   *
   * RN is a pass-through wrapper: the value is forwarded to the native `configure`
   * (15th positional arg) and the wrapped iOS / Android native player performs the
   * loop / advance. The value is also cached JS-side for a synchronous read via
   * {@link LivebuySDK.getVodEndBehavior} (consumed by `react-native-reference-ui`).
   */
  vodEndBehavior?: LBVodEndBehavior;
  /**
   * Who handles the comment report / block terms-consent dialog
   * (`comment-moderation-terms-mode-rn-core`, parity iOS `configure(moderationTermsMode:)` /
   * Android `moderationTermsMode`). Default `'sdkManaged'`.
   *
   *   • `'sdkManaged'` (default) — the SDK manages terms consent.
   *   • `'hostManaged'` — the SDK never shows the terms dialog and never intercepts
   *     report / block; the user is treated as already consented. Obtaining the user's
   *     consent is the host's compliance responsibility.
   *
   * **JS-only:** the value is stored in JS and read back via
   * {@link LivebuySDK.getModerationTermsMode}; it is NOT forwarded to the native
   * `configure` (the pinned native SDK does not accept this parameter). Unknown values
   * are treated as `'sdkManaged'`. Each `configure()` call overwrites the previous value.
   */
  moderationTermsMode?: LBModerationTermsMode;
}

/**
 * Access-token mode options (sdk-access-token-rn-core): the app holds **no secret**. The
 * SDK calls {@link LBAccessTokenConfigOptions.accessTokenProvider} whenever it needs a
 * token (first request, within 60 s of expiry, after the backend rejects one, and when
 * `login` / `clearUser` change the member); the provider normally asks the host's own
 * server, which calls the Livebuy Open API `POST /v1/open/sdk/token`. Every other
 * option behaves as in {@link LBConfigOptions}.
 */
export interface LBAccessTokenConfigOptions extends Omit<LBConfigOptions, 'apiKey' | 'secret' | 'accessTokenProvider' | 'memberId' | 'memberName'> {
  apiKey?: never;
  secret?: never;
  /**
   * Gets a token for `request.memberId` (`null` = guest). Resolve with the server's
   * `data.token` and `data.expires_at` (Unix seconds). Rejecting fails that SDK call; the
   * SDK never falls back to a secret. Native waits at most 15 s for an answer.
   */
  accessTokenProvider: LBAccessTokenProvider;
  /**
   * Member already logged in at app start: the first token is then requested for this
   * member, and a following `login()` for the same member reuses it. Does not log in by
   * itself. Honored on iOS and Android (native core 4.35.0+).
   */
  memberId?: string;
  memberName?: string;
}

/**
 * sdk-access-token-rn-core — pure: which auth mode `options` selects. Exactly one of
 * `apiKey` + `secret` or `accessTokenProvider` must be given.
 */
export function resolveConfigAuthMode(
  options: LBConfigOptions | LBAccessTokenConfigOptions,
): 'hmac' | 'accessToken' {
  const o = options as { apiKey?: unknown; secret?: unknown; accessTokenProvider?: unknown };
  const hasHmac = o.apiKey !== undefined || o.secret !== undefined;
  const hasProvider = o.accessTokenProvider !== undefined;
  if (hasHmac && hasProvider) {
    throw new Error('LivebuySDK.configure: pass either apiKey + secret or accessTokenProvider, not both');
  }
  if (hasProvider) {
    if (typeof o.accessTokenProvider !== 'function') {
      throw new Error('LivebuySDK.configure: accessTokenProvider must be a function');
    }
    return 'accessToken';
  }
  if (o.apiKey === undefined || o.secret === undefined) {
    throw new Error('LivebuySDK.configure: pass apiKey + secret, or accessTokenProvider');
  }
  return 'hmac';
}

/**
 * VOD / 回放 natural-end behavior — the stable cross-platform **wire string** of the
 * native `LBVodEndBehavior` enum (iOS `.loop` / `.advance`, Android `LOOP` / `ADVANCE`;
 * `vod-end-loop-rn-core`). The native bridge maps `'advance'` → advance and anything
 * else (including omitted) → loop.
 */
export type LBVodEndBehavior = 'loop' | 'advance';

/**
 * vod-end-loop-rn-core — pure mapping from the (possibly omitted / untyped) option
 * value to the wire string forwarded to `LivebuyRNBridge.configure(...)`. Only the
 * exact string `'advance'` selects advance; everything else (omitted, `'loop'`, or a
 * value an untyped caller smuggled in) falls back to the `'loop'` default — the same
 * fallback the native bridges apply on their side.
 */
export function resolveVodEndBehavior(value: unknown): LBVodEndBehavior {
  return value === 'advance' ? 'advance' : 'loop';
}

/**
 * Comment moderation terms-consent mode (`comment-moderation-terms-mode-rn-core`).
 * String values match the iOS `LBModerationTermsMode` case names.
 */
export type LBModerationTermsMode = 'sdkManaged' | 'hostManaged';

/**
 * comment-moderation-terms-mode-rn-core — pure mapping from the (possibly omitted /
 * untyped) option value to the mode. Only the exact string `'hostManaged'` selects
 * host-managed; everything else (omitted, `'sdkManaged'`, unknown, non-string) falls
 * back to `'sdkManaged'` (fail-safe: asking once too often is safer than never asking).
 */
export function resolveModerationTermsMode(value: unknown): LBModerationTermsMode {
  return value === 'hostManaged' ? 'hostManaged' : 'sdkManaged';
}

/**
 * SDK-wide environment — the stable cross-platform **wire string** of the native
 * `LBEnvironment` enum (iOS `.production` / `.develop`, Android `PRODUCTION` /
 * `DEVELOP`). Lowercase values mirror the iOS enum-case spelling; the native bridge
 * maps the string to the native enum (unknown / omitted → `'production'`). Natively
 * selects BOTH the data API base URL (`'develop'` → `https://develop-admin.livebuy.tv/v1`,
 * else `https://api.livebuy.tv/v1`) and the `/stat` endpoint (per
 * `sdk-stat-endpoint-environment-selection-core` +
 * `sdk-data-api-environment-selection-core`). Switches URLs only, never credentials.
 */
export type LBEnvironment = 'production' | 'develop';

/**
 * Product spec (variant) — `LBProduct.specifications[]`. Full 9-field
 * projection aligned to `shared/data-models.md` §LBSpec and the iOS/Android
 * core `LBSpec`. Distinct from `LBBridgeSpec` (the reduced `simulate*` intent
 * shape) — this is the full spec carried inside a productTap payload.
 *
 * Per product-bridge-data-core: wire keys are camelCase.
 */
export interface LBSpec {
  /** Spec encoded ID (String — same JS Number-precision rationale as product id). */
  id: string;
  /** Display name, e.g. "S" / "紅色". */
  name: string;
  /** Spec number. */
  specificationNo: string;
  /** Numeric price as string (§price 精度 — RN host self-parses, e.g. decimal.js). */
  price: string;
  /** Currency-formatted price, e.g. "NT$590" — the primary display source. */
  priceShow: string;
  /** Numeric original price as string; `null` when absent / 0 (no original price). */
  originalPrice: string | null;
  /** Formatted original price ("" = none). */
  originalPriceShow: string;
  /** Spec stock count. */
  stock: number;
  /** Spec image URLs (may be empty). */
  photos: string[];
  /**
   * 規格層搶購關鍵字（`sale_keyword`，live-bid-rn-core，parity iOS / Android `LBSpec.saleKeyword`）。
   * 聊天室下標關鍵字為「商品 `saleKeyword` ＋規格 `saleKeyword`」＋`+數量`；空字串的規格不能用關鍵字
   * 下標。後端只在搶購場的 `/sdk/video/goods` 帶，缺值 / null 由原生 core 解成 `""`。
   *
   * 由新版原生 core（iOS / Android 含 live-bid 的版本）序列化時 bridge **恆帶**此 key（可能為 `""`）。
   * 型別刻意為 optional：理由同 {@link LBProduct.description}——TS 沒有跨模組欄位預設值，設成必填會讓
   * `livebuy-react-native-ui` / `-reference-ui` 手寫的 `LBSpec` literal 全部 typecheck 失敗；舊原生
   * core 或手寫 payload 不帶時讀到 `undefined`，host 自行 `?? ''`。比對關鍵字由原生 core 處理，RN 不重做。
   */
  saleKeyword?: string;
  /**
   * 規格層本人已搶購數量（`buying_num`，flash-sale-goods-fields-rn-core，parity iOS / Android
   * `LBSpec.buyingNum`）。語意同 {@link LBProduct.buyingNum}。新版原生 core 序列化時 bridge 恆帶
   * （缺值時原生為 `0`）；型別為 optional，理由同 {@link LBSpec.saleKeyword}，host 自行 `?? 0`。
   */
  buyingNum?: number;
  /** 規格層全場已搶購合計（`total_buying_num`），語意同 {@link LBProduct.totalBuyingNum}。optional 理由同上。 */
  totalBuyingNum?: number;
  /** 規格層每人限購（`limit_num`，`0` = 不限購），語意同 {@link LBProduct.limitNum}。optional 理由同上。 */
  limitNum?: number;
}

/**
 * Spec dimension tree — `LBProduct.specOptions[]`, used to build the spec
 * selector matrix. Aligned to `shared/data-models.md` §LBSpecOption.
 */
export interface LBSpecOption {
  /** Dimension name, e.g. "尺寸" / "顏色". */
  name: string;
  /** Option values, e.g. ["S", "M", "L"]. */
  child: string[];
}

export interface LBProduct {
  /**
   * Product ID. Spec mandates string (per component-contracts §schema risks):
   * API may return Int, but JS Number precision risk forces SDK to keep it
   * as String. The native bridge coerces before serialization.
   */
  id: string;
  /** Product number (String — API may deliver Int; coerced). */
  goodsNo: string;
  name: string;
  /**
   * Numeric price as string (§price 精度: RN carries `price` as string so the
   * host can self-parse with arbitrary precision). `priceShow` remains the
   * primary display source.
   */
  price: string;
  priceShow: string;
  /**
   * Numeric original price as string. `null` when the product has no original
   * price (§price 精度: `original_price == 0` and absent both mean "no original
   * price").
   */
  originalPrice: string | null;
  /** Formatted original price string ("" = no original price). */
  originalPriceShow: string;
  /**
   * Spec mandates string (same JS Number-precision rationale as `id`).
   * Bridge coerces from Int when API delivers numeric.
   */
  goodsGpn: string;
  /** Stock count. */
  stock: number;
  /** Main product image URL. */
  pic: string;
  /** Additional product image URLs. */
  photos: string[];
  /** Product brief / description. */
  brief: string;
  /**
   * Product introduction text (parallel to, and distinct from, `brief`). Wire key
   * `description` on `/sdk/video` `goods[]` / `other_goods[]` items
   * (add-product-description-core-rn, parity add-product-description-core-ios /
   * -android). Tolerant decode (missing/null/type-mismatch → "") already happened upstream
   * in iOS/Android core; the native bridge event ALWAYS supplies this key with a non-null
   * string.
   *
   * OPTIONAL here regardless (round-2 correction) — same rationale as the
   * goods-conclusion-fields block below: TS has no cross-module field defaults, so marking
   * this required forces every hand-built `LBProduct` object literal across the dependent
   * packages (`livebuy-react-native-ui` / `livebuy-react-native-reference-ui` — demo seeds,
   * test fixtures, and non-test source such as `PlayerShellModel.ts` /
   * `recommendationBreadcrumb.ts`) to add a field they don't use, breaking their typecheck.
   * A legacy / hand-built payload that omits it reads `undefined` → host applies its own
   * fallback (`?? ''`), same pattern as `label?` / `canView?` etc.
   */
  description?: string;
  soldOut: number;        // 0 | 1 — API returns integer, not boolean
  isHot: number;          // 0 | 1
  /** 0 | 1 — about to sell out. */
  isOutSoon: number;
  /** 0 = normal, 2 = host currently narrating this product (live). */
  narrateStatus: number;
  // -- Backend goods conclusion fields (`/sdk/video/goods` mapGoodsItem,
  //    goods-conclusion-fields spec; iOS a9d13a7 / Android 1f5c730) ----------
  //
  // OPTIONAL on the wire — TS has no cross-module field defaults, so making
  // these required would break every `LBProduct` literal in
  // livebuy-react-native-ui / -reference-ui (demo seeds / test helpers). The
  // native bridge ALWAYS supplies them (native LBProduct has non-optional
  // defaulted properties); a legacy / hand-built host payload that omits them
  // reads `undefined` → host applies its own fallback. `narrate_status` is
  // back-filled into [narrateStatus] by the NATIVE core, so RN consumers of
  // `narrateStatus == 2` keep working with no TS change.
  /** 能否看到（恆 true：查詢層已濾刪除/封存/獎品）。缺鍵 → 視為 true。 */
  canView?: boolean;
  /** 能否買（= !sold_out）。缺鍵 → 由 `soldOut` 派生。 */
  canBuy?: boolean;
  /** 是否介紹中（= narrate_status == 2；僅 type=2 有意義）。缺鍵 → 由 `narrateStatus` 派生。 */
  isNarrating?: boolean;
  /** 是否需顯示標籤（sold_out||narrating||out_soon||hot）。缺鍵 → 由四旗標派生。 */
  needLabel?: boolean;
  /** 唯一標籤："sold_out"/"narrating"/"out_soon"/"hot"/""（raw passthrough，不解讀語意）。 */
  label?: string;
  /** 0 | 1 — current user is tracking this product. */
  isAwait: number;
  /** 0 | 1 — current user has set a restock notice. */
  isAwaitNotice: number;
  /** Replay narration segment start seconds; `null` = no record. */
  beginTime: number | null;
  /** Replay narration segment end seconds; `null` = no record. */
  endTime: number | null;
  diversionUrl: string;
  /** Spec (variant) list — empty when the product has no specs. */
  specifications: LBSpec[];
  /** Spec dimension tree for the UI spec selector. */
  specOptions: LBSpecOption[];
  /**
   * Cross-video product reference (component-contracts §"other_goods 含
   * video_id 欄位"). Set only on items sourced from `LBChannel.other_goods[]`
   * (lets a host jump-to-video via `player.load(videoId)` for a recommended
   * product that belongs to a different video); `undefined` on items sourced
   * from `LBChannel.goods[]` — the native bridge OMITS this key rather than
   * sending `null` (optional, not nullable — add-product-video-id-core-rn).
   */
  videoId?: string;
  /**
   * 搶購關鍵字（`sale_keyword`，live-bid-rn-core，parity iOS / Android `LBProduct.saleKeyword`）——
   * 聊天室打「關鍵字＋數量」下標用；有規格的商品，關鍵字為「商品關鍵字＋規格關鍵字」（見
   * {@link LBSpec.saleKeyword}）。後端只在搶購場的 `/sdk/video/goods` 帶，缺值 / null 由原生 core
   * 解成 `""`。聊天關鍵字比對與自動下標都在原生 core 內完成，RN 不需重做。
   *
   * 新版原生 core 序列化時 bridge **恆帶**此 key（可能為 `""`）；型別刻意為 optional，理由同
   * {@link LBProduct.description}（避免依賴套件手寫 literal 全部 typecheck 失敗）。
   */
  saleKeyword?: string;
  /**
   * 本人對這個商品已搶購數量（`buying_num`，flash-sale-goods-fields-rn-core，parity iOS / Android
   * `LBProduct.buyingNum`）。後端只在搶購場直播中帶，缺值由原生 core 解成 `0`；`> 0` 時網頁在選規格
   * 面板顯示「正在等待結果...」。新版原生 core 序列化時 bridge **恆帶**此 key；型別刻意為 optional，
   * 理由同 {@link LBProduct.saleKeyword}，舊原生 core 或手寫 payload 不帶時讀到 `undefined`，host 自行 `?? 0`。
   * SDK 不依此欄位改變任何行為。
   */
  buyingNum?: number;
  /** 全場已搶購合計（`total_buying_num`），只在搶購場直播中帶，缺值為 `0`。optional 理由同 {@link LBProduct.buyingNum}。 */
  totalBuyingNum?: number;
  /** 每人限購數量（`limit_num`），`0` 代表不限購；只在搶購場直播中且有設限購時帶。optional 理由同 {@link LBProduct.buyingNum}。 */
  limitNum?: number;
}

export interface LBPollResponse {
  /**
   * Poll cursor. API returns a float (e.g. 11988703.261723042), not a string.
   * poll-comments-decode-robustness-core §7.1: the native side tolerates an
   * empty cursor (`last: []` / null / number) and normalises it to a `0`
   * sentinel meaning "no new cursor — do not regress". JS therefore always
   * receives a number; `0` indicates the empty-cursor case.
   */
  last: number;
  liveEnd?: number;
}

/**
 * Award payload carried by `ActivityNotificationView.showWin` and surfaced
 * through `LBWin` events. Per spec §ActivityNotification 元件契約.
 */
export interface LBAward {
  /** "product" or "discount". */
  type: string;
  /** Backend code (discount code / product SKU pointer). */
  code: string;
  /** Pre-i18n'd human-readable award name. */
  name: string;
}

export interface LBWinner {
  id: string;
  eventId: number;
  title: string;
  award: LBAward;
}

/**
 * A single in-progress live event (直播抽獎「進行中活動」), returned by the
 * imperative accessor {@link LivebuyPlayerCoreRef.activeEvents} as a read-only
 * snapshot of what the latest `POST /sdk/video/goods` `event[]` cached natively
 * (active-event-accessor-rn-core). Lets a「中途進場」host — one that installed its
 * listener AFTER an event started and therefore missed the fire-once
 * `ACTIVE_EVENT_STARTED` notification — pull the current state, closing the
 * push-event late-subscriber blind spot. Mirrors iOS/Android public `LBActiveEvent`.
 *
 * Flat wire shape (same as {@link LBActiveEventStartedParams}, the
 * `ACTIVE_EVENT_STARTED` event params):
 * - `keyword`「加入活動」口令 is OPTIONAL — native omits the key when null/empty
 *   (host reads `undefined` → 純活動公告、無「加入活動」CTA).
 * - `surplus` is the remaining-seconds SNAPSHOT at query time; host推算即時倒數
 *   with `duration` + wall-clock (the SDK does not push per-second updates).
 * - `award` reuses the existing {@link LBAward} `{ type, code, name }` structure.
 *
 * NOTE: intentionally EXCLUDES `stayTime` (the turnkey internal dwell threshold —
 * native excludes it from the accessor wire serialization, not host UI info).
 */
export interface LBActiveEvent {
  /** `live_event_id` of this active event. */
  id: number;
  /** Event title (e.g. "週年慶抽獎"). */
  title: string;
  /** 「加入活動」join keyword; omitted when native has none (絕不空字串占位). */
  keyword?: string;
  /** Total activity duration in seconds. */
  duration: number;
  /** Remaining seconds snapshot at query time; host self-counts down. */
  surplus: number;
  /** Award list; each `{ type, code, name }` (reuses the winner award structure). */
  award: LBAward[];
}

/**
 * Contact info the host collects (e.g. in `LBWinSheet`) before claiming an
 * award. `email` is required and MUST be trimmed by the host before passing;
 * both award types (`product` / `discount`) only need an email — there is no
 * shipping address field. Forwarded to the native `requestAwardClaim` call.
 */
export interface LBAwardClaimInput {
  email: string;
}

/**
 * Award-claim status reported back through `AWARD_CLAIM_RESULT`. The backend
 * is the source of truth (code-as-truth): inner `code: 200` → `'claimed'`,
 * inner `code: 500` → `'failed'`. Any other code is surfaced verbatim as an
 * `unknown_<code>` string (e.g. `'unknown_403'`) for forward-compatibility —
 * the `(string & {})` arm keeps autocomplete on the two known literals while
 * still admitting those open strings.
 *
 * `status` is only ONE of the ten keys the notification carries: on success
 * `AWARD_CLAIM_RESULT` also brings the full award + activity info (award name /
 * image / stock / discount code + expiration / event id + title / winner ticket
 * id) so the host can handle the follow-up itself. The SDK does NOT navigate and
 * renders nothing; a **discount** award is never added to a cart. A **product**
 * award is the one deliberate exception (`award-product-auto-cart`): native core
 * auto-adds it to the backend checkout list and fires a second notification,
 * `CART_ADD_REQUEST`, carrying `award_winner_id` (=== this event's `winner_id`).
 * Do NOT add it again from the host — that would double-add. On failure only the
 * in-memory keys are present.
 * Full field contract: see `LBAwardClaimResultParams` and the award-cart marker
 * `LBCartAddRequestParams.award_winner_id` (both in `./LivebuyEvents`).
 */
export type LBAwardClaimStatus = 'claimed' | 'failed' | (string & {});

/**
 * Event metadata fields on push messages (per spec §LBPushMsg event 欄位).
 * Surfaced through the unified event listener when a chat push row carries
 * an event payload. Use `isEventBegin` / `isEventEnd` helpers in TS.
 */
export interface LBPushMsgEventMeta {
  eid?: number;
  ek?: string;
  /** "begin" or "end" — explicit server signal. */
  at?: string;
  ct?: string;
  p?: string;
}

export type LBPlayerState =
  | 'loading'
  | 'buffering'
  | 'playing'
  | 'paused'
  | 'ended'
  | 'error'
  // decouple-ui-from-logic sub-states (per spec §Player States).
  | 'awaitingLive'
  | 'startScreenPlaying'
  | 'endScreenShown';

/**
 * 後端回應頂層 `error_code` 的原始字串（`backend-error-code-rn-core`，後端錯誤代碼目錄，例如
 * `out_of_stock` / `spec_required` / `login_required`；不認得的代碼原樣透傳）。只出現在「可能由後端回應產生」的
 * {@link LBError} 成員上，且**有值才帶**：錯誤非來自後端回應、舊後端（不回 `error_code`），或 RN core 2.12.0 及更早
 * （bridge 原生碼尚未轉送）時為 `undefined`。
 *
 * 來源（`rn-bridge-forward-backend-error-code-and-replay-raw-core`，RN core 2.12.1 起）：native bridge 在 catch 當下
 * 讀原生 core 的 `LBError.backendErrorCode`（iOS / Android 4.30.0），非空才轉送——Promise reject 放在
 * `userInfo.backendErrorCode`（見 {@link pickBackendErrorCode}），`onError`（`LBError` 事件）放在事件物件頂層的
 * `backendErrorCode`。
 */
export interface LBBackendErrorCodeField {
  backendErrorCode?: string;
}

export type LBError =
  | { type: 'restricted' }
  | { type: 'videoNotFound' }
  | { type: 'invalidSignature' }
  | ({ type: 'chatRateLimited' } & LBBackendErrorCodeField)
  // commentsub-checkname-contract-core §7.1: chat business errors. The native
  // bridge emits these camelCase `type` strings (consistent with the existing
  // RN convention, e.g. videoNotFound), mapped from core LBError
  // guestNameTaken (403) / chatRequiresLogin (401) / notLive (404).
  | ({ type: 'guestNameTaken' } & LBBackendErrorCodeField)
  | ({ type: 'chatRequiresLogin' } & LBBackendErrorCodeField)
  | ({ type: 'notLive' } & LBBackendErrorCodeField)
  | { type: 'networkError'; message: string }
  | ({ type: 'serverError'; code: number; message: string } & LBBackendErrorCodeField)
  /**
   * Add-to-cart 30s 防重複建單 dedupe 命中（cart-add-tier2-unify）：同
   * `(goodsId, videoId)` 30 秒內已加購過，`addToCart` MUST NOT 重打 addcart。host /
   * drop-in template 應視為「已加入購物車」而非失敗。Mirrors native
   * `LBError.cartAddDeduplicated`.
   */
  | { type: 'cartAddDeduplicated' }
  /**
   * Backend inner code 426 — this SDK version is no longer accepted.
   * Raised per-API-call (no dedup); see `shared/error-codes.md`.
   */
  | ({ type: 'sdk_version_unsupported' } & LBBackendErrorCodeField);

/**
 * 從 native bridge 的 Promise reject 物件取出後端原始 `error_code`（`backend-error-code-rn-core`）。
 * 讀 `raw.userInfo.backendErrorCode`（RN 把 reject 的 userInfo 掛在 JS error 的 `userInfo`）；只在值為
 * **非空字串**時回傳，缺鍵、`null`、非字串、空字串一律回 `undefined`。純函式，無副作用。
 */
export function pickBackendErrorCode(raw: unknown): string | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const userInfo = (raw as { userInfo?: unknown }).userInfo;
  if (userInfo === null || typeof userInfo !== 'object') return undefined;
  const value = (userInfo as { backendErrorCode?: unknown }).backendErrorCode;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

// MARK: - fetchLatestLive types

/**
 * Linked/featured product preview shown beneath a video thumbnail in a widget
 * carousel card (`LBVideoItem.goods`, video-linked-goods-core-rn). Wire key
 * `goods` on `/sdk/widget` / `/sdk/widget/live` — parity with iOS/Android
 * native `LBFeaturedGood` struct/data-class (see `widget-decode-robustness`
 * §goods 欄位容忍四型態 / §RN LBVideoItem.goods 完整欄位形狀與原生 bridge 序列化慣例).
 * `name`/`pic`/`price`/`originalPrice` are raw-passthrough strings (already
 * currency-formatted by the backend where applicable); `soldOut`/`stock`/
 * `status` are raw Int flags — the SDK does not interpret their semantics.
 */
export interface LBFeaturedGood {
  name: string;
  pic: string;
  price: string;
  originalPrice: string;
  soldOut: number;
  stock: number;
  status: number;
}

export interface LBVideoItem {
  id: string;
  type: number;
  title: string;
  sessionName?: string;
  cover: string;
  preview: string;
  duration: number;
  publishAt: string;
  watchNum: number;
  pvNum: number;
  liveStatus: number;
  pin: number;
  showPvNum: number;
  liveurl: string;
  playbackurl: string;
  previewTime: string;
  showStock: boolean;
  /**
   * Linked/featured product preview (video-linked-goods-core-rn). `undefined`
   * when the video has no linked product — the native bridge OMITS this key
   * rather than sending `null` (same "nullable field, key omitted" convention
   * as `LBProduct.videoId`), so a legacy/older native binary that never sends
   * this key reads `undefined` here, not a crash.
   */
  goods?: LBFeaturedGood;
}

/**
 * Tolerantly re-shape a native-bridge `goods` value into `LBFeaturedGood |
 * undefined` (video-linked-goods-core-rn). The native bridge OMITS the
 * `goods` key entirely when the video has no linked product (see
 * `serializeVideoItem`'s `LBProduct.videoId`-style omit-when-nil convention)
 * — this function additionally tolerates an explicit `null` and any
 * malformed/mistyped shape (older native binary, unexpected payload) by
 * treating them the same as "no linked product" rather than throwing,
 * mirroring the SDK-wide JSON-decoder-fallback tolerance invariant (CLAUDE.md
 * §JSON decoder fallback) even though the true decode boundary here is the
 * native bridge, not JSON. Exported for testing — parity with
 * `mapPlayerChannelInfo` / `mapPlaybackProgress` (the native bridge
 * `.swift`/`.kt` does not compile in this repo, so this pure mapper is the
 * acceptance gate for the wire → host shape).
 */
export function mapFeaturedGood(wire: unknown): LBFeaturedGood | undefined {
  if (wire == null || typeof wire !== 'object') return undefined;
  const w = wire as Record<string, unknown>;
  const { name, pic, price, originalPrice, soldOut, stock, status } = w;
  if (
    typeof name !== 'string' ||
    typeof pic !== 'string' ||
    typeof price !== 'string' ||
    typeof originalPrice !== 'string' ||
    typeof soldOut !== 'number' ||
    typeof stock !== 'number' ||
    typeof status !== 'number'
  ) {
    return undefined;
  }
  return { name, pic, price, originalPrice, soldOut, stock, status };
}

/**
 * A single next-video navigation entry (`LBChannel.next[]`, native `LBNavItem`),
 * forwarded over `LBPlayerChannelInfo.next` (rn-endscreen-next-bridge-core). Feeds
 * the EndScreen「倒數播放下一支」variant. Only the EndScreen-consumed subset of the
 * native `LBNavItem` shape is carried here — `preview` (short preview-loop URL) is
 * deliberately NOT forwarded (no consumer for it yet). `channel.hot[]`/`channel.prev[]`
 * are likewise NOT forwarded (EndScreen no longer consumes `hot[]`; `prev[]` has no
 * known consumer).
 */
export interface LBNavItem {
  /** Video id (`LBNavItem.id`). */
  id: string;
  /** Video cover URL (`LBNavItem.cover`). `""` when absent. */
  cover: string;
  /**
   * Video title (`LBNavItem.title`). `String?` on the native model (absent in
   * `prev[]`, present in `next[]` per LBModels.swift/.kt) — kept as `string | null`
   * here (NOT coerced to `""`) so a genuinely title-less entry stays distinguishable
   * from "field missing on the wire".
   */
  title: string | null;
  /** Video duration in seconds (`LBNavItem.duration`). `0` when absent/unparseable. */
  duration: number;
  /** Shop display name (`LBNavItem.shopName`, wire key `shop_name`). `""` when absent. */
  shopName: string;
}

// MARK: - Player channel info (upcoming-intro-core-rn — channel 轉發 bridge)

/**
 * A LIGHTWEIGHT projection of the player's loaded `LBChannel`, forwarded from the
 * native player view to the JS host via the `onChannelChange` prop
 * (upcoming-intro-core-rn). It carries ONLY the fields the player-side upcoming
 * (直播預告) chrome needs — it is NOT the full core `LBChannel` (no goods / nav /
 * spec; `shop` is represented ONLY by the single `serviceLink` field below — no
 * other shop fields, dropin-service-link-default-browser-core-rn). The host feeds
 * these into the `react-native-ui` template's upcoming view-model (後續
 * `upcoming-intro-template-rn`):
 *
 *   • `publishAt`   — scheduled start (UTC+8 `"yyyy-MM-dd HH:mm:ss"`). Feeds
 *                     `DefaultUpcomingState.scheduledStartAt`.
 *   • `cover`       — video cover URL. The upcoming countdown background.
 *   • `start`       — opening MP4 (intro) URL (`channel.start`). Non-empty drives
 *                     the StartScreen splash + the upcoming `introPlaying` gate.
 *   • `liveStatus`  — `0` = upcoming (直播預告), `1` = live, other = VOD. `-1` =
 *                     unknown (field absent) — NOT upcoming.
 *   • `title`       — channel title (informational; the header chrome already has
 *                     its own host-fed source).
 *   • `serviceLink` — shop customer-service link (`channel.shop.serviceLink`).
 *                     Lets a host/reference-ui-rn layer open a default in-app
 *                     browser (via {@link LivebuySDK.openInAppBrowser}) when it
 *                     doesn't handle the「聯絡商家」confirm CTA itself
 *                     (dropin-service-link-default-browser-core-rn). This SDK does
 *                     NOT open any browser itself — see that change's design.md
 *                     for why RN can't reuse the iOS/Android
 *                     intercepted-Bool-passthrough approach for this decision.
 *   • `subtitleUrl`  — VTT caption file URL (`channel.subtitle_url`). `""` when
 *                     absent (no subtitle file).
 *   • `isSubtitle`   — whether the channel has a subtitle track available
 *                     (`channel.is_subtitle`, `0`/`1`). Kept as a raw `number`
 *                     (not coerced to `boolean`), mirroring the existing
 *                     `LBProduct.isHot`/`isOutSoon` 0/1-Int-flag convention.
 *                     `subtitleUrl`/`isSubtitle` are purely additive
 *                     (rb-react-native-subtitle-channel-info-bridge-core) — data
 *                     plumbing only; VTT parsing / CC toggle wiring / rendering
 *                     is a separate downstream reference-ui change. Consumers
 *                     should gate on BOTH fields (`isSubtitle === 1 &&
 *                     subtitleUrl.trim() !== ''`), mirroring the iOS
 *                     `channelHasFetchableSubtitle` pure-function gate.
 *
 * `upcoming.active` itself does NOT need this projection — it is derivable from the
 * already-forwarded player state (`"awaitingLive"`); this projection supplies the
 * REMAINING upcoming inputs (`scheduledStartAt` / `cover` / `introPlaying` /
 * `hasStart`) that the player state alone cannot carry.
 */
export interface LBPlayerChannelInfo {
  /** Scheduled start (`channel.publish_at`, UTC+8). `""` when absent. */
  publishAt: string;
  /** Video cover URL (`channel.cover`). `""` when absent. */
  cover: string;
  /** Opening MP4 (intro) URL (`channel.start`). `""` when absent (no intro). */
  start: string;
  /** Live status: `0` = upcoming, `1` = live, other = VOD. `-1` = unknown. */
  liveStatus: number;
  /** Channel title (`channel.title`). `""` when absent. Informational. */
  title: string;
  /**
   * Shop customer-service link (`channel.shop.serviceLink`). `""` when the shop
   * has none configured (dropin-service-link-default-browser-core-rn).
   */
  serviceLink: string;
  /**
   * VTT caption file URL (`channel.subtitle_url`). `""` when absent (no
   * subtitle file). Purely additive data plumbing
   * (rb-react-native-subtitle-channel-info-bridge-core) — VTT parsing / CC
   * toggle wiring / rendering is a separate downstream reference-ui change.
   */
  subtitleUrl: string;
  /**
   * Whether the channel has a subtitle track available (`channel.is_subtitle`,
   * `0`/`1`). Kept as a raw `number` (not coerced to `boolean`), mirroring the
   * existing `LBProduct.isHot`/`isOutSoon` 0/1-Int-flag convention. `0` when
   * absent / unparseable (conservative default: assume no subtitle — unlike
   * `liveStatus`, this field has no "unknown" tri-state need).
   */
  isSubtitle: number;
  /**
   * Shop display name (`channel.shop.name`). `""` when absent. Feeds the
   * player header chrome's title (parity with iOS/Android view-model layer's
   * `ingestChannel` auto-feed — RN has no such automatic path, hence this
   * bridge projection — player-channel-chrome-fields-core-rn).
   */
  shopName: string;
  /**
   * Shop logo URL (`channel.shop.logo`). `""` when absent. Feeds the player
   * header chrome's avatar (player-channel-chrome-fields-core-rn).
   */
  shopLogo: string;
  /**
   * Share URL for the channel (`channel.shareUrl`). `""` when absent. Feeds
   * the player header chrome's share action (player-channel-chrome-fields-core-rn).
   */
  shareUrl: string;
  /**
   * Channel type (`channel.type`): `1` = VOD, `2` = live (upcoming + in-progress),
   * `3` = finished-live replay. `-1` = unknown (the field was absent on the wire).
   * Feeds `isFinishedLiveReplay(type, liveStatus)` (from `livebuy-react-native-ui`)
   * downstream — this field alone carries no rendering meaning
   * (channel-type-bridge-core-rn).
   */
  type: number;
  /**
   * Shop introduction text (`channel.shop.intro`). `""` when absent. Feeds the
   * player's shop-intro text block (parity with iOS/Android view-model layer's
   * `ingestChannel` auto-feed — RN has no such automatic path, hence this
   * bridge projection — channel-shop-intro-bridge-core-rn).
   */
  shopIntro: string;
  /**
   * The channel's merchant id (`channel.shop.id`, wire key `shop_id`). Kept as a
   * `string` (parity with `LBShop.id` on iOS / Android and the SDK-wide
   * "ids are strings" convention). `""` when absent (older native binary).
   * Lets the drop-in use the playing video's shop as the add-to-cart `shopId`
   * instead of the `configure` shop id (channel-shop-id-bridge-core-rn).
   */
  shopId: string;
  /**
   * Whether the channel is a flash sale (`channel.isFlashSale`, wire key
   * `is_flash_sale` — a top-level `LBChannel` field, NOT nested under
   * `channel.shop`). Semantics: `= upstream sale_type==2`, always present on
   * the wire, independent of `type` / `liveStatus`. `false` when absent
   * (channel-flash-sale-flag-core-rn).
   */
  isFlashSale: boolean;
  /**
   * 搶購場商品是否必須有搶購關鍵字才能下標（`channel.saleKeywordRequired`，wire key
   * `sale_keyword_required` — a top-level `LBChannel` field, parity iOS / Android
   * `LBChannel.saleKeywordRequired`）。直播管家搶購場為 `true`，此時 `saleKeyword` 為空的商品
   * 應隱藏加購／搶購鈕（同網頁；由下游畫面層決定，SDK 不據此改變行為）。缺值 → `false`
   * (flash-sale-goods-fields-rn-core) — see {@link coerceSaleKeywordRequired}.
   */
  saleKeywordRequired: boolean;
  /**
   * Guest-comment send gate (`channel.guestComment`, wire key `guest_comment`
   * — a top-level `LBChannel` field). `0`/`1`, REVERSE semantics: `0` =
   * comments restricted to logged-in members / guests blocked, `1` = guests
   * may comment. Feeds `chatEnabled`/`guestEditAvailable` derivation
   * downstream (`rn-guest-comment-channel-bridge-core`) — mirrors iOS/Android
   * core's own synchronous `chatEnabled` derivation
   * (`liveStatus==1 && !(isGuest && guestComment==0)`, `OperationPanelView`).
   * This field is a raw passthrough only — the SDK does not derive the
   * boolean gate itself. `1` (fail-open — guest comments assumed OPEN, NOT
   * restricted) when absent / unparseable — this is a DELIBERATE divergence
   * from `isSubtitle`'s `0` conservative default and `type`/`liveStatus`'s
   * `-1` unknown sentinel: `guest_comment` already has an SDK-wide
   * established fail-open default of `1` (see CLAUDE.md §Key Invariants), so
   * this bridge stays consistent with every other `guest_comment` read path
   * in the SDK rather than introducing a THIRD "missing" convention here.
   */
  guestComment: number;
  /**
   * Live-updating products list (`rn-moment-products-bridge-core`). UNLIKE every field
   * above, this is NOT derived from `channel` (which only has the load-time-static
   * `channel.goods`) — the native bridge sources it from the `onMomentStateChange`
   * callback's own moment-state argument, so this re-emits on every native goods-poll
   * tick (5–15s cadence), not just on channel load. `[]` when absent (older native
   * binary, or genuinely empty).
   */
  products: LBProduct[];
  /**
   * The single representative `narrate_status == 2` product, if any (`rn-moment-products-bridge-core`).
   * Same moment-state-sourced data path as {@link products}. `null` when none is
   * currently being narrated, or when absent (older native binary).
   */
  narratingProduct: LBProduct | null;
  /**
   * Live-updating viewer count (`rn-viewer-count-bridge-core`). Same moment-state-sourced
   * data path as {@link products}/{@link narratingProduct} (NOT derived from `channel` —
   * read off the `onMomentStateChange` callback's own moment-state argument, which native
   * core already computes as `channel?.watchNum ?? momentState.viewerCount`). `0` when
   * absent (older native binary, or genuinely zero). Does NOT carry the separate,
   * orthogonal `viewerCountVisible` display-gate flag — this is a raw count only.
   */
  viewerCount: number;
  /**
   * How many seconds this LIVE has played so far, RAW seconds, NOT formatted
   * (`rb-rn-endscreen-live-duration`). Same moment-state-sourced data path as
   * {@link products}/{@link narratingProduct}/{@link viewerCount} above (NOT derived
   * from `channel` — read off the `onMomentStateChange` callback's own moment-state
   * argument, which native core computes as `StatContextStore.liveTime(videoId:)` /
   * `StatReporter.liveTime(...)`, source `/sdk/video/goods` response `live_time`).
   * `null` when no goods poll has landed yet for this video, or the native binary is
   * older than `endscreen-live-duration-ios-core`/`endscreen-live-duration-android-core`
   * — distinct from a genuine `0`. This layer does NOT format this into `"HH:MM:SS"` —
   * that is a reference-ui concern (mirrors `next[].duration`'s raw-seconds convention).
   */
  liveDurationSeconds: number | null;
  /**
   * Next-video navigation entries (`channel.next[]`, wire key `next`) — feeds the
   * EndScreen「倒數播放下一支」variant (rn-endscreen-next-bridge-core). `[]` when
   * absent / the channel has no next video. UNLIKE {@link products}/
   * {@link narratingProduct} above, this IS channel-sourced (same data path as every
   * field above it, e.g. `shopName`/`type`) — raw passthrough of the native
   * `LBNavItem` shape's EndScreen-consumed subset (`id`/`cover`/`title`/`duration`/
   * `shopName` only — `preview` is NOT forwarded; `channel.hot[]`/`channel.prev[]`
   * are likewise NOT forwarded, EndScreen no longer consumes `hot[]`).
   */
  next: LBNavItem[];
  /**
   * Cross-video「更多商品」products (`channel.other_goods[]`, wire key `other_goods`) —
   * rn-other-goods-channel-bridge-core. Channel-sourced (load-time), full `LBProduct`
   * shape (specifications / specOptions / stock / videoId), the SAME product wire shape as
   * {@link products}. Lets reference-ui open a tapped recommendation with the REAL product
   * (parity iOS / Android / Flutter). `[]` when absent.
   */
  otherGoods: LBProduct[];
  /**
   * Channel announcement text (`channel.notice`, wire key `notice`). `""` when
   * absent. A top-level `LBChannel` field (NOT nested under `channel.shop`). Raw
   * passthrough — the SDK does not interpret or render this text; feeds a
   * downstream announcement-banner reference-ui change. Previously the only way
   * the host received this value was the delayed `POLL_RECEIVED` event (which
   * needs native `PollManager` to be running, i.e. only after `.playing`); this
   * field reaches the host at channel-load time instead (rn-channel-notice-bridge-core).
   */
  notice: string;
  /**
   * System announcement text (`channel.sysNotice`, wire key `sys_notice`). `""`
   * when absent. Same top-level `LBChannel` field shape, load-time delivery, and
   * raw-passthrough semantics as {@link notice} (rn-channel-notice-bridge-core).
   */
  sysNotice: string;
}

/**
 * Maps the native player-view snake_case wire payload to the host-facing camelCase
 * `LBPlayerChannelInfo` (upcoming-intro-core-rn). Exported for testing — the native
 * bridge `.swift`/`.kt` does not compile in this repo, so this pure mapper is the
 * acceptance gate for the wire → host shape (parity with {@link mapWidgetColors}).
 *
 * Wire contract (raw passthrough, SDK does not interpret):
 *   - string fields (`publish_at` / `cover` / `start` / `title` / `service_link` /
 *     `subtitle_url` / `shop_name` / `shop_logo` / `share_url` / `shop_intro` /
 *     `notice` / `sys_notice`): missing / null → `""`.
 *   - `shop_id`: a string passes through; a finite Number is tolerated and turned
 *     into its decimal string; missing / null / anything else → `""` — see
 *     {@link coerceShopId} (channel-shop-id-bridge-core-rn).
 *   - `live_status`: Number OR a stringified Int is tolerated; missing → `-1` (unknown).
 *   - `is_subtitle`: Number OR a stringified Int is tolerated; missing / unparseable →
 *     `0` (no subtitle) — see {@link coerceIsSubtitle}.
 *   - `is_flash_sale`: boolean (documented wire shape) OR Number 0/1 OR a
 *     stringified boolean/Int is tolerated; missing / unparseable → `false` —
 *     see {@link coerceIsFlashSale}.
 *   - `sale_keyword_required`: same tolerance as `is_flash_sale`; missing / unparseable →
 *     `false` — see {@link coerceSaleKeywordRequired} (flash-sale-goods-fields-rn-core).
 *   - `guest_comment`: Number OR a stringified Int is tolerated; missing /
 *     unparseable → `1` (fail-open — NOT `-1` unknown like `live_status`/
 *     `type`, NOT `0` conservative like `is_subtitle`) — see
 *     {@link coerceGuestComment}.
 *   - `products`: missing / null / non-Array → `[]` (mirrors {@link mapPlaybackProgress}'s
 *     `products` handling — the native bridge is the acceptance gate for each individual
 *     `LBProduct`'s full field set, per the `RN/Flutter bridge LBProduct 完整欄位投影`
 *     contract; this mapper only guards top-level presence, same as every other
 *     `LBProduct[]`-typed wire field in this file).
 *   - `narrating_product`: missing / null / non-object → `null`.
 *   - `viewer_count`: Number OR a stringified Int is tolerated; missing / unparseable →
 *     `0` (conservative default — a plain counter, not a tri-state flag, so there is no
 *     `-1` unknown-sentinel need) — see {@link coerceViewerCount}
 *     (rn-viewer-count-bridge-core).
 *   - `live_duration_seconds`: Number OR a stringified Int is tolerated; missing / null /
 *     unparseable → `null` (distinct from a genuine `0` — mirrors core's own `nil`
 *     semantics, NOT `viewer_count`'s `0` conservative-counter convention) — see
 *     {@link coerceLiveDurationSeconds} (rb-rn-endscreen-live-duration).
 *   - `next`: missing / null / non-Array → `[]` (rn-endscreen-next-bridge-core). UNLIKE
 *     `products`/`narrating_product` above, this field IS channel-sourced (same data
 *     path as every string/number field above it). Per-entry tolerance: an entry
 *     missing/mistyped `id` is dropped entirely (not just defaulted); `cover`/
 *     `shop_name` missing/mistyped → `""`; `title` missing/mistyped → `null` (NOT
 *     `""` — preserves the native `String?` optional semantics); `duration`
 *     missing/mistyped/non-finite → `0`. See {@link mapNavItem}.
 *   - `other_goods`: missing / null / non-Array → `[]` (rn-other-goods-channel-bridge-core;
 *     same top-level-only guard as `products`).
 */
export function mapPlayerChannelInfo(wire: {
  publish_at?: string | null;
  cover?: string | null;
  start?: string | null;
  live_status?: number | string | null;
  title?: string | null;
  service_link?: string | null;
  subtitle_url?: string | null;
  is_subtitle?: number | string | null;
  shop_name?: string | null;
  shop_logo?: string | null;
  share_url?: string | null;
  type?: number | string | null;
  shop_intro?: string | null;
  shop_id?: string | number | null;
  is_flash_sale?: boolean | number | string | null;
  sale_keyword_required?: boolean | number | string | null;
  guest_comment?: number | string | null;
  products?: LBProduct[] | null;
  narrating_product?: LBProduct | null;
  viewer_count?: number | string | null;
  live_duration_seconds?: number | string | null;
  next?: unknown;
  other_goods?: LBProduct[] | null;
  notice?: string | null;
  sys_notice?: string | null;
}): LBPlayerChannelInfo {
  return {
    publishAt: wire.publish_at ?? '',
    cover: wire.cover ?? '',
    start: wire.start ?? '',
    liveStatus: coerceLiveStatus(wire.live_status),
    title: wire.title ?? '',
    serviceLink: wire.service_link ?? '',
    subtitleUrl: wire.subtitle_url ?? '',
    isSubtitle: coerceIsSubtitle(wire.is_subtitle),
    shopName: wire.shop_name ?? '',
    shopLogo: wire.shop_logo ?? '',
    shareUrl: wire.share_url ?? '',
    type: coerceChannelType(wire.type),
    shopIntro: wire.shop_intro ?? '',
    shopId: coerceShopId(wire.shop_id),
    isFlashSale: coerceIsFlashSale(wire.is_flash_sale),
    saleKeywordRequired: coerceSaleKeywordRequired(wire.sale_keyword_required),
    guestComment: coerceGuestComment(wire.guest_comment),
    products: Array.isArray(wire.products) ? wire.products : [],
    narratingProduct: wire.narrating_product ?? null,
    viewerCount: coerceViewerCount(wire.viewer_count),
    liveDurationSeconds: coerceLiveDurationSeconds(wire.live_duration_seconds),
    next: mapNavItems(wire.next),
    otherGoods: Array.isArray(wire.other_goods) ? wire.other_goods : [],
    notice: wire.notice ?? '',
    sysNotice: wire.sys_notice ?? '',
  };
}

/**
 * Coerce a single wire `next[]` entry to `LBNavItem` (rn-endscreen-next-bridge-core).
 * Mirrors {@link mapFeaturedGood}'s per-field tolerant style — even though the
 * near-term producer (the native bridge) is well-typed, malformed / missing fields
 * are defensively defaulted rather than allowed to propagate `undefined`/wrong
 * types into host code. An entry missing (or non-string) `id` is dropped entirely
 * (returns `undefined`) — every other `LBNavItem` field has a safe default, but an
 * item with no identity has no safe stand-in.
 */
function mapNavItem(wire: unknown): LBNavItem | undefined {
  if (wire == null || typeof wire !== 'object') return undefined;
  const w = wire as Record<string, unknown>;
  if (typeof w.id !== 'string') return undefined;
  return {
    id: w.id,
    cover: typeof w.cover === 'string' ? w.cover : '',
    title: typeof w.title === 'string' ? w.title : null,
    duration: typeof w.duration === 'number' && Number.isFinite(w.duration) ? w.duration : 0,
    shopName: typeof w.shop_name === 'string' ? w.shop_name : '',
  };
}

/**
 * Coerce a wire `next` field to `LBNavItem[]` (rn-endscreen-next-bridge-core).
 * Missing / null / non-Array → `[]`; each entry is mapped via {@link mapNavItem},
 * with entries that fail (no valid `id`) filtered out rather than propagated as
 * `undefined` gaps in the array.
 */
function mapNavItems(wire: unknown): LBNavItem[] {
  if (!Array.isArray(wire)) return [];
  return wire.map(mapNavItem).filter((item): item is LBNavItem => item !== undefined);
}

/**
 * Coerce a wire `live_status` to a number. Absent / unparseable → `-1` (unknown).
 * Tolerates a Number (native emit) OR a stringified Int (defensive).
 */
function coerceLiveStatus(value: number | string | null | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number.parseInt(value, 10);
    return Number.isNaN(n) ? -1 : n;
  }
  return -1;
}

/**
 * Coerce a wire `is_subtitle` 0/1 flag to a number. Absent / unparseable → `0`
 * (no subtitle) — a conservative default, NOT the `-1` "unknown" sentinel
 * `coerceLiveStatus` uses (`is_subtitle` has no unknown tri-state need).
 * Tolerates a Number (native emit) OR a stringified Int (defensive), mirroring
 * `coerceLiveStatus`.
 */
function coerceIsSubtitle(value: number | string | null | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number.parseInt(value, 10);
    return Number.isNaN(n) ? 0 : n;
  }
  return 0;
}

/**
 * Coerce a wire `type` to a number. Absent / unparseable → `-1` (unknown).
 * Tolerates a Number (native emit) OR a stringified Int (defensive). Mirrors
 * `coerceLiveStatus`'s shape, but kept as an independent function — `type` and
 * `live_status` are separate wire fields with independent semantics
 * (channel-type-bridge-core-rn), not a shared coerce implementation.
 */
function coerceChannelType(value: number | string | null | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number.parseInt(value, 10);
    return Number.isNaN(n) ? -1 : n;
  }
  return -1;
}

/**
 * Coerce a wire `shop_id` to a string (channel-shop-id-bridge-core-rn). Both
 * native bridges emit `LBShop.id` as a String; a finite Number is tolerated
 * defensively (in case a numeric id ever reaches the wire) and turned into its
 * decimal string. Missing / null / anything else → `""`.
 */
function coerceShopId(value: string | number | null | undefined): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/**
 * Coerce a wire `is_flash_sale` flag to a boolean. Absent / unparseable →
 * `false` (channel-flash-sale-flag-core-rn). The documented wire shape is a
 * JSON boolean, but — mirroring this repo's usual "never assume the wire
 * matches the docs" tolerance (see `coerceLiveStatus` / `coerceIsSubtitle` /
 * `coerceChannelType`) — a Number (`0`/`1`) or a stringified boolean/Int is
 * also tolerated. Kept as an independent function, not shared with the other
 * `coerce*` helpers: this field's target type is `boolean`, not `number`, and
 * its semantics (`= upstream sale_type==2`) are unrelated to `liveStatus` /
 * `type` / `isSubtitle`.
 */
function coerceIsFlashSale(
  value: boolean | number | string | null | undefined
): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
    return false;
  }
  return false;
}

/**
 * Coerce a wire `sale_keyword_required` flag to a boolean
 * (flash-sale-goods-fields-rn-core). Same tolerance as {@link coerceIsFlashSale}
 * (boolean / Number 0/1 / stringified boolean or Int); absent / unparseable →
 * `false`. Kept as its own function because the two flags have unrelated semantics.
 */
function coerceSaleKeywordRequired(
  value: boolean | number | string | null | undefined
): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === 'true' || normalized === '1';
  }
  return false;
}

/**
 * Coerce a wire `guest_comment` 0/1 flag to a number. Absent / unparseable →
 * `1` (fail-open — guest comments assumed OPEN, `rn-guest-comment-channel-bridge-core`).
 * Tolerates a Number (native emit) OR a stringified Int (defensive), mirroring
 * `coerceIsSubtitle`'s shape — but kept as an INDEPENDENT function, not a
 * reuse of `coerceIsSubtitle` (whose fallback is `0`) or `coerceLiveStatus`/
 * `coerceChannelType` (whose fallback is `-1`, an "unknown" sentinel).
 * `guest_comment` is different: this exact field already has an SDK-wide
 * established fail-open default of `1` baked into both native SDKs' own
 * decode paths (iOS `LBChannelDTO.swift`, Android `ChannelMapper.kt`)
 * specifically because a missing/dropped `guest_comment` was once a live
 * regression that silently disabled guest chat entirely (REVERSE semantics:
 * `0` = restricted). Reusing `coerceIsSubtitle`'s `0` default here would
 * resurface exactly that class of bug on the RN bridge.
 */
function coerceGuestComment(value: number | string | null | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number.parseInt(value, 10);
    return Number.isNaN(n) ? 1 : n;
  }
  return 1;
}

/**
 * Coerce a wire `viewer_count` to a number. Absent / unparseable → `0` (a
 * conservative default — this is a plain counter, not a tri-state flag, so
 * there is no "unknown" sentinel need like `coerceLiveStatus`/`coerceChannelType`
 * use). Tolerates a Number (native emit) OR a stringified Int (defensive),
 * mirroring `coerceIsSubtitle`'s shape (rn-viewer-count-bridge-core). Sourced
 * from the `onMomentStateChange` callback's own moment-state argument (NOT
 * `channel`) — mirrors `products`/`narratingProduct`'s data-source split.
 */
function coerceViewerCount(value: number | string | null | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number.parseInt(value, 10);
    return Number.isNaN(n) ? 0 : n;
  }
  return 0;
}

/**
 * Coerce a wire `live_duration_seconds` to a nullable number. Absent / null /
 * unparseable → `null` (rb-rn-endscreen-live-duration) — UNLIKE
 * {@link coerceViewerCount}'s `0` conservative-counter default, this field
 * distinguishes "no value yet" from a genuine `0` (mirrors core's own
 * `LBPlayerMomentState.liveDurationSeconds: Int?` `nil` semantics). Tolerates a
 * Number (native emit) OR a stringified Int (defensive), mirroring
 * `coerceViewerCount`'s shape. Sourced from the `onMomentStateChange` callback's
 * own moment-state argument (NOT `channel`) — mirrors `products`/`narratingProduct`/
 * `viewerCount`'s data-source split.
 */
function coerceLiveDurationSeconds(value: number | string | null | undefined): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number.parseInt(value, 10);
    return Number.isNaN(n) ? null : n;
  }
  return null;
}

// MARK: - VOD playback progress (rn-vod-playback-progress-core)

/**
 * VOD playback progress, published on a DEDICATED channel
 * (`LivebuyPlayerCoreProps.onPlaybackProgressChange`) — intentionally NOT part
 * of the player-state surface, mirroring iOS `LBPlaybackProgress` /
 * `Player.playbackProgress` + `onPlaybackProgressChange` and Android
 * `LivebuyPlayerView.playbackProgress` + `onPlaybackProgressChange`
 * (component-contracts §Player VOD playback-progress 頻道與控制出口 /
 * §Player（Android）VOD playback-progress 頻道 — isReplay slice parity).
 *
 * `duration === 0` ⇒ live (no scrubbable timeline). `isReplay` = a LIVE stream
 * scrubbed behind the live edge (only ever `true` while `liveStatus === 1`).
 */
export interface LBPlaybackProgress {
  /** Current playhead, seconds. Sanitized to a finite, non-negative value. */
  position: number;
  /** Total duration, seconds (`0` for an indefinite live stream). Sanitized to
   *  a finite, non-negative value. */
  duration: number;
  /** Whether the active engine is playing right now. */
  isPlaying: boolean;
  /** LIVE stream scrubbed behind the live edge (`liveStatus === 1` only). */
  isReplay: boolean;
  /**
   * vod-narrating-products-core-rn — products whose replay narration window
   * `[beginTime, endTime)` (seconds, begin inclusive / end exclusive) contains
   * this SAME snapshot's `position`. Products missing `beginTime`/`endTime`
   * are excluded. May contain multiple entries when windows overlap; ordered
   * by `beginTime` ascending. Computed UNCONDITIONALLY (not gated on
   * `liveStatus`) — mirrors iOS `LBPlaybackProgress.vodActiveProducts` /
   * Android `LBPlaybackProgress.vodActiveProducts`
   * (component-contracts §Player VOD playback-progress 頻道與控制出口 /
   * §Player（RN）VOD playback-progress 頻道與控制出口 — core bridge parity).
   * Default `[]`.
   */
  vodActiveProducts: LBProduct[];
}

/**
 * vod-narrating-products-core-rn — pure filter mirroring iOS
 * `LivebuyPlayerViewController.vodActiveProducts(products:position:)` /
 * Android `LivebuyPlayerView.vodActiveProducts(products:position:)`:
 * products whose `[beginTime, endTime)` window (seconds, begin inclusive /
 * end exclusive) contains `position`. Products missing `beginTime`/`endTime`
 * are excluded. May return multiple entries (overlapping windows); ordered by
 * `beginTime` ascending — `Array#sort` has been spec-guaranteed stable since
 * ES2019, matching Swift's `sorted(by:)` / Kotlin's `sortedBy` stability.
 *
 * Exported for testing and reused by `mapPlaybackProgress` below — a genuine
 * JS-side computation (not a passthrough of a native-computed value), so
 * this repo's own test suite exercises the boundary/overlap/sort semantics
 * directly (same rationale as `vodScrubAllowed` in `LivebuyPlayer.tsx`).
 */
export function vodActiveProducts(products: LBProduct[], position: number): LBProduct[] {
  return products
    .filter(
      (p): p is LBProduct & { beginTime: number; endTime: number } =>
        p.beginTime != null && p.endTime != null && p.beginTime <= position && position < p.endTime,
    )
    .sort((a, b) => a.beginTime - b.beginTime);
}

/**
 * Maps the native player-view playback-progress wire payload to the
 * host-facing `LBPlaybackProgress` (rn-vod-playback-progress-core). Exported
 * for testing — the native bridge `.swift`/`.kt` does not compile in this
 * repo, so this pure mapper is the acceptance gate for the wire → host shape,
 * same pattern as `mapPlayerChannelInfo` / `mapWidgetColors`.
 *
 * Unlike `mapPlayerChannelInfo`, the wire is sent **camelCase directly**
 * (`{ position, duration, isPlaying, isReplay }`, mirroring `emitPollReceived`'s
 * style) — `LBPlaybackProgress` is an SDK-internal value type, never decoded
 * from API JSON, so there is no snake_case wire convention to bridge.
 *
 * `position` / `duration`: missing, non-finite, or negative → sanitized to `0`
 * (mirrors iOS/Android core's own NaN-sanitize contract). `isPlaying` /
 * `isReplay`: missing/null → `false`.
 *
 * vod-narrating-products-core-rn: `products` — the raw, UNFILTERED products
 * snapshot the native bridge forwards alongside the rest of this event
 * (`channel.goods`, the same source iOS/Android core's own
 * `vodActiveProducts(products:position:)` reads) — missing/`null` → `[]`
 * (backward compatible with an older native binary that doesn't yet send
 * this key). Fed, together with this SAME call's sanitized `position`, into
 * {@link vodActiveProducts} to produce the `vodActiveProducts` field.
 */
export function mapPlaybackProgress(wire: {
  position?: number | null;
  duration?: number | null;
  isPlaying?: boolean | null;
  isReplay?: boolean | null;
  products?: LBProduct[] | null;
}): LBPlaybackProgress {
  const position = sanitizeNonNegativeFinite(wire.position);
  return {
    position,
    duration: sanitizeNonNegativeFinite(wire.duration),
    isPlaying: wire.isPlaying ?? false,
    isReplay: wire.isReplay ?? false,
    vodActiveProducts: vodActiveProducts(wire.products ?? [], position),
  };
}

/** Coerce a raw wire number to a finite, non-negative value. Missing / NaN /
 *  Infinity / negative → `0`. */
function sanitizeNonNegativeFinite(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return value;
}

// MARK: - addToCart types (video-addcart-endpoint-core, 路線 B)
//
// NOTE: this is DISTINCT from `LBCartResult` in LivebuyEvents.ts — that union
// is the host's *response* to a route-A CART_ADD_REQUEST callback. This is the
// SDK-driven route-B online add-to-cart *result* (mirrors native LBCartResult
// { goodsNo, specificationNo, buyNo }); named LBAddToCartResult here to avoid
// colliding with the pre-existing route-A export.

export interface LBAddToCartOptions {
  /** Shop ID (required). */
  shopId: string;
  goodsId?: number;
  num?: number;
  specificationId?: number;
  /**
   * @deprecated (`deprecate-cart-purchase-ids-mode`) Cart-purchase
   * (`user_carts.id` array) mode. No reference-ui / template / example caller
   * has ever passed a non-empty `ids` since this method was introduced, and
   * the backend's own "what PHP actually returns today" wire contract
   * (`docs/backend/go-rewrite-wire-contract.md` §2.7) only documents the
   * direct-purchase fields — `ids` support against the current backend has
   * never been verified. Behaviour is unchanged for now (a non-empty `ids`
   * is still forwarded as-is); this field will be removed in the next major.
   */
  ids?: number[];
  live?: number;
  isLive?: number;
  isWidget?: number;
  inDomain?: number;
  userid?: string;
  thirdpartyUserId?: string;
  buyingId?: number;
  eventId?: number;
  guestName?: string;
  dbsc?: string;
  /**
   * 當前影片短碼（cart-add-tier2-unify）。透傳給 native `addToCart(videoId:)`，使後續
   * `CART_ADD_REQUEST.video_id` 為當前影片（而非 `""`）。Mirrors native `videoId`.
   */
  videoId?: string;
}

// MARK: - addcart track (addcart-track ④, parity iOS core-addcart-track)
//
// 後端 addcart 回應的導購歸因指令（雙向錨）。`mode` 決定 host 如何套用；RAW PASSTHROUGH——
// SDK 不解讀語意，host 依 mode 決定行為。對齊 native `LBCartTrack` / `LBCartTrackMode`。

/**
 * `track.mode`：`'attribute'` → 把 `fields` 原樣寫進自家購物車（`level` 決定掛 line_item / order）；
 * `'token'` → 結帳前 MUST 呼叫 {@link LivebuySDK.reportCartTrack} 回報自家 cart token；
 * `'unsupported'` → 不支援歸因。未知 mode 以 raw 字串直通（future-proof，對齊 native `.unknown(raw)`）。
 */
export type LBCartTrackMode = 'attribute' | 'token' | 'unsupported' | string;

/** 單一歸因欄位。`value` 已由後端組好（raw passthrough，host 原樣套用）。 */
export interface LBCartTrackField {
  key: string;
  value: string;
}

/**
 * addcart 回應的導購歸因指令。`mode` 決定 host 如何套用；`fields` 的 `value` 已由後端組好。
 * `level`（如 `'line_item'` / `'order'`）僅 attribute mode 有意義（缺 → undefined）。
 */
export interface LBCartTrack {
  mode: LBCartTrackMode;
  level?: string;
  fields: LBCartTrackField[];
}

/**
 * Typed convenience accessor (event-payload-typed-accessors-rn-core, parity with iOS/Android
 * `LBCartTrack.attributeFields`). Flattens `track.fields` into a `key → value` map when
 * `track.mode === 'attribute'` and `fields` is non-empty; otherwise returns `undefined`. Pure
 * function — does not mutate `track` or change any bridge / event-dispatch behavior.
 */
export function cartTrackAttributeFields(
  track: LBCartTrack | undefined
): Record<string, string> | undefined {
  if (track?.mode !== 'attribute' || track.fields.length === 0) {
    return undefined;
  }
  const result: Record<string, string> = {};
  for (const field of track.fields) {
    result[field.key] = field.value;
  }
  return result;
}

export interface LBAddToCartResult {
  goodsNo: string;
  specificationNo: string;
  /** Backend checkout-list id; usable as notifyCheckoutCompleted(orderId). */
  buyNo: string;
  /**
   * 導購歸因指令（addcart-track ④）。後端回應含 `track` 時附帶（`{mode, level?, fields}`）；
   * 缺 → undefined（四欄向後相容）。host 依 `mode` 套用：attribute → 寫 fields；token → 結帳前
   * 呼叫 {@link LivebuySDK.reportCartTrack}。
   */
  track?: LBCartTrack;
}

// MARK: - Flash-sale bid types (live-bid-rn-core, parity iOS / Android live-bid core)
//
// 搶購場「先下標、得標才成單」流程（比照網頁、配合後端 sdk-live-bid）。RN 只是 bridge：
//   1. host 呼叫 {@link LivebuySDK.placeBid} → 原生 core 打 `POST /sdk/video/bid`，並派通知型事件
//      `BID_PLACE_RESULT`（見 `LBBidPlaceResultParams`）。
//   2. 得標後由原生 Player 自動取單（`bidorder`），派 `CART_ADD_REQUEST`（`cart_origin='bid_won'`）
//      與 `BID_WON`——RN 不需任何程式碼，事件經統一 listener 泛型透傳。
//   3. 觀眾確認後 host 呼叫 {@link LivebuySDK.confirmBidWin}（`POST /sdk/video/bidconfirm`）。
// 聊天室「關鍵字＋數量」自動下標也在原生 core 內，RN 不重做。

/** {@link LivebuySDK.placeBid} 的參數（對齊原生 `placeBid(videoId:goodsId:specificationId:num:)`）。 */
export interface LBPlaceBidOptions {
  /** 當前影片短碼。 */
  videoId: string;
  /** 商品 id（`LBProduct.id` 的數字值）。 */
  goodsId: number;
  /** 規格 id；無規格商品省略（原生端不送 `specification_id`）。 */
  specificationId?: number;
  /** 下標數量（正整數）。 */
  num: number;
}

/**
 * {@link LivebuySDK.placeBid} 成功的回傳值（對齊原生 `LBBidResult`）。`buyingId` 是這筆搶購登記的識別碼，
 * 之後 `BID_WON.buying_id`、`CART_ADD_REQUEST.buying_id`（事件中為字串）與 {@link LivebuySDK.confirmBidWin}
 * 都以它對應。同一人對同一商品規格再下標時，後端累加數量並回同一個 `buyingId`。
 */
export interface LBBidResult {
  buyingId: number;
  goodsId: number;
  /** 無具名規格時為 `0`。 */
  specificationId: number;
  /** 本次下標數量。 */
  num: number;
}

/**
 * {@link LivebuySDK.confirmBidWin} 每筆結果（對齊原生 `LBBidConfirmItem`）。`errorCode` 為 `null` 代表成功
 * （含「已確認過」）；失敗值為後端原樣字串，例如 `bid_not_found`。
 */
export interface LBBidConfirmItem {
  buyingId: number;
  errorCode: string | null;
}

// MARK: - Comment moderation (sdk-comment-moderation-rn-core)
//
// 留言檢舉 / 封鎖（App Store Guideline 1.2）。四個動作全部委派原生 core（iOS `Livebuy.reportComment` /
// `blockUser` / `unblockUser` / `fetchBlockedUsers`、Android 同名 `LivebuySDK` suspend fun），RN 不自建 HTTP、
// 不做參數檢查（`reason` 的 1..5 範圍由原生本機檢查，單一來源）。`commentId` / `blockId` 在 JS 一律是 string，
// 與原生一致。

/** {@link LivebuySDK.reportComment} 的參數（對齊原生 `reportComment(videoId:commentId:reason:note:)`）。 */
export interface LBReportCommentOptions {
  videoId: string;
  commentId: string;
  /** 檢舉理由 id（1..5，與 `sdkConfig.moderation.reportReasons[].id` 同源）；範圍外由原生本機失敗。 */
  reason: number;
  /** 補充說明（選填，原生截斷到 200 字）；省略時 bridge 不帶此 key。 */
  note?: string;
}

/** {@link LivebuySDK.blockUser} 的參數（對齊原生 `blockUser(videoId:commentId:)`）。 */
export interface LBBlockUserOptions {
  videoId: string;
  commentId: string;
}

/**
 * {@link LivebuySDK.blockUser} 的回傳（對齊原生 `LBBlockResult`）。`authors` 是被封鎖者的作者鍵（可能為空），
 * host 據此清掉畫面上 `author` 相符的留言；對自動留言封鎖時 `blockId === '0'`、`authors` 為空。
 */
export interface LBBlockResult {
  blockId: string;
  authors: string[];
}

/** {@link LivebuySDK.fetchBlockedUsers} 的單筆（對齊原生 `LBBlockedUser`）。`time` 為後端原樣 `Y-m-d H:i:s`。 */
export interface LBBlockedUser {
  blockId: string;
  name: string;
  time: string;
}

/**
 * live-bid-rn-core — {@link LivebuySDK.confirmBidWin} 的 id 正規化（純函式，無副作用）。對齊原生
 * `confirmBidWin(videoId:buyingIds:[String])` 便利 overload 的「無法轉成整數的值略過」：
 * - number：只收安全整數（`Number.isSafeInteger`），其餘（小數、NaN、Infinity）略過；
 * - string：只收全為十進位數字（可帶一個 `+` / `-` 號）且轉出為安全整數者，其餘（`"x"`、`""`、`"1.5"`、
 *   前後空白）略過；
 * - 其他型別略過。順序保留。
 */
export function normalizeBuyingIds(buyingIds: ReadonlyArray<number | string>): number[] {
  const ids: number[] = [];
  for (const raw of buyingIds) {
    if (typeof raw === 'number') {
      if (Number.isSafeInteger(raw)) ids.push(raw);
    } else if (typeof raw === 'string' && /^[+-]?\d+$/.test(raw)) {
      const n = Number(raw);
      if (Number.isSafeInteger(n)) ids.push(n);
    }
  }
  return ids;
}

/**
 * 共用的原生 reject → typed {@link LBError} 轉換（`addToCart` / `placeBid` / `confirmBidWin`）：
 * - reject code `cart_add_deduplicated` → `{ type: 'cartAddDeduplicated' }`；
 * - 數字 reject code（原生 `serverError` 的 inner code，例如 `401`／`500`）→ `{ type: 'serverError', code,
 *   message }`，`userInfo.backendErrorCode` 為非空字串時另帶 `backendErrorCode`（backend-error-code-rn-core）；
 * - 其他（`NOT_CONFIGURED`、`LB_ERROR`、非物件）原樣回傳。
 * 回傳要丟出的值；呼叫端負責 `throw`。
 */
function toTypedBridgeRejection(e: unknown): unknown {
  const raw = e as { code?: string; message?: string } | null;
  if (raw?.code === 'cart_add_deduplicated') {
    const typed: LBError = { type: 'cartAddDeduplicated' };
    return typed;
  }
  const code = Number(raw?.code);
  if (Number.isInteger(code)) {
    const typed: LBError = { type: 'serverError', code, message: raw?.message ?? '' };
    const backendErrorCode = pickBackendErrorCode(e);
    if (backendErrorCode !== undefined) typed.backendErrorCode = backendErrorCode;
    return typed;
  }
  return e;
}

// MARK: - Widget colors (widget-bridge-color-core)
//
// Web-embed widget colors carried on the root of the `POST /sdk/widget`
// response. Surfaced host-readable through the RN bridge — see
// `LivebuyWidgetCoreProps.onWidgetResponse` in LivebuyPlayer.tsx.
//
// RAW PASSTHROUGH: the SDK does NOT interpret the color semantics (1=black /
// 2=white text; bgcolor "1"=transparent / hex). The host / template decides
// how to render them. STRICTLY SEPARATE from `sdkConfig.theme.primaryColor`
// (the native SDK global theme from `/sdk/config`) — the two are different
// concepts and MUST NOT be merged or cross-converted (CLAUDE.md invariant).
export interface LBWidgetColors {
  /**
   * Web-embed text color. `1` = black, `2` = white. Missing field defaults to
   * `1` (aligned to the native decode default). Raw passthrough — SDK does not
   * interpret.
   */
  widgetColor: number;
  /**
   * Web-embed background color. Mixed Int/String at the backend (Int `1` =
   * transparent, otherwise a hex String) — on the bridge it is ALWAYS a
   * `string | null`: backend Int `1` → `"1"`, hex → raw, missing field → `null`
   * (aligned to the native `decodeStringOrInt` raw passthrough). Raw
   * passthrough — SDK does not interpret.
   */
  widgetBgcolor: string | null;
}

// MARK: - Widget root settings (widget-product-card-bridge-rn)
//
// Everything `LBWidgetColors` carries, plus the carousel product-card display
// mode. A SEPARATE type rather than an extra field on `LBWidgetColors`: that type
// is named for — and documented as — the web-embed colors, and the reference-ui
// layer builds this subtype as an OBJECT LITERAL (currently
// `buildWidgetSettings()` in `react-native-reference-ui`, returning the three keys
// below). Growing `LBWidgetColors` would break that literal — in a package this
// (core-layer) one must not reach into.
//
// RAW PASSTHROUGH throughout, exactly like `LBWidgetColors`. STRICTLY SEPARATE
// from `sdkConfig` / `sdkConfig.theme` (a different endpoint and a different
// concept — CLAUDE.md invariant).
export interface LBWidgetSettings extends LBWidgetColors {
  /**
   * Carousel product-card display mode, from the `/sdk/widget` response root
   * (`product_card`). Backend domain `'below'` / `'inside'` / `'hidden'`; the
   * backend's own default is `'inside'`.
   *
   * `null` means THE BACKEND SENT NOTHING (the linetv branch omits this field) —
   * it is NOT the same as the backend sending `'inside'`, and the SDK
   * deliberately does not collapse the two: no layer of the bridge substitutes
   * the backend default. A host that wants a default applies it itself.
   *
   * Typed `string | null` rather than a union of the three known values: raw
   * passthrough means an unrecognized value reaches the host verbatim rather than
   * being normalized away. The SDK never interprets the semantics.
   */
  productCard: string | null;
}

// MARK: - setLanguage / checkout / flush types (Task 4.14)

export type LBLocaleCode = 'zh-TW' | 'zh-CN' | 'en' | 'ms-MY' | 'id-ID' | 'th-TH';

export interface LBCheckoutItem {
  productId: string;
  quantity: number;
  /** ISO 4217 currency code; undefined inherits widget setting (iOS only — Android ignores). */
  currency?: string;
  /** Unit price including tax; undefined = not disclosed. */
  price?: number;
  /** Android-only fields (ignored on iOS). */
  goodsGpn?: string;
  sdkTrackCode?: string;
}

export type LBFlushStatus = 'completed' | 'partial' | 'network_unavailable' | 'timeout' | 'no_pending';

export interface LBFlushResult {
  status: LBFlushStatus;
  uploadedCount: number;
  remainingCount: number;
  elapsedMs: number;
}

// MARK: - Power profile (power-profile-adaptation, RN bridge — 第 5 支 parity)

/**
 * Thermal-aware power-profile tier — the stable cross-platform **wire name** of the
 * native `LBPowerProfile` enum (iOS/Android), surfaced by {@link currentPowerProfile}
 * and carried as the `profile` param of the `POWER_PROFILE_CHANGED` unified event.
 * Cool → hot:
 *
 *   • `'full'`         — no down-scaling (device cool / adaptation off / dormant).
 *   • `'reduced'`      — mild reduction.
 *   • `'conservative'` — stronger reduction.
 *   • `'survival'`     — maximum reduction (still NEVER stops playback).
 *
 * The native SDK owns the adaptation; the RN bridge is a read-only passthrough of the
 * wire name (no rawValue / enum crosses the bridge).
 */
export type LBPowerProfile = 'full' | 'reduced' | 'conservative' | 'survival';

// MARK: - Public API

/**
 * rn-player-direct-close-button — JS-only module state for
 * `LBConfigOptions.enableDirectCloseButton`. Deliberately NOT forwarded to
 * `LivebuyRNBridge.configure(...)`: the native SDK never renders RN's own
 * `.tsx` reference-ui, so there is nothing for it to consume. Written by
 * `configure()`, read synchronously by `isDirectCloseButtonEnabled()`.
 * Every `configure()` call re-derives this from `options.enableDirectCloseButton
 * ?? true` (default flipped `false` → `true` by
 * `rn-player-direct-close-button-default-true`), so a later call always wins
 * over an earlier one (no separate `_resetForTesting` hook needed — tests
 * call `configure()` fresh each time). The initial value below (before any
 * `configure()` call) is kept in sync with that same default.
 */
let directCloseButtonEnabled = true;

/**
 * rn-add-to-cart-login-gate-core — JS-only module state for
 * `LBConfigOptions.requireLoginForAddToCart`. Deliberately NOT forwarded to
 * `LivebuyRNBridge.configure(...)` — mirrors `directCloseButtonEnabled`'s
 * rationale: this flag only affects RN's own `addToCart()` gating logic
 * (`react-native-ui`'s `DefaultTemplate`, downstream change), not any native
 * behavior. Default `false` (unlike `directCloseButtonEnabled`'s `true`) —
 * unchanged existing behavior: the SDK does not proactively block a guest's
 * add-to-cart. Written by `configure()`, read synchronously by
 * `isRequireLoginForAddToCartEnabled()`. Every `configure()` call re-derives
 * this from `options.requireLoginForAddToCart ?? false`, so a later call
 * always wins over an earlier one (no `_resetForTesting` hook needed).
 */
let requireLoginForAddToCart = false;

/**
 * rn-live-now-pill-auto-shopid-turnkey-core — JS-only module state caching
 * the `shopId` last passed to `configure()`. Unlike `directCloseButtonEnabled`,
 * the underlying `shopId` value IS still forwarded to
 * `LivebuyRNBridge.configure(...)` as before (3rd positional arg) — this is a
 * PARALLEL JS-side echo of that same input, not a replacement of the native
 * forward. Written by `configure()` synchronously, before the bridge call's
 * returned Promise settles either way, so a subsequent rejection (e.g.
 * `NOT_CONFIGURED` on an HMAC failure) does not un-record the attempted value.
 * Read synchronously by `currentShopId()`. `undefined` before `configure()`
 * has ever been called. Every `configure()` call unconditionally re-derives
 * this from `options.shopId`, so a later call always wins over an earlier one
 * (no separate `_resetForTesting` hook needed, mirroring
 * `directCloseButtonEnabled`'s own no-reset-hook rationale above).
 */
let configuredShopId: string | undefined;

/**
 * vod-end-loop-rn-core — JS-side echo of the `vodEndBehavior` last passed to
 * `configure()`. Unlike `directCloseButtonEnabled`, the value IS forwarded to
 * `LivebuyRNBridge.configure(...)` (15th positional arg) — this is a parallel cache
 * for a synchronous read by `getVodEndBehavior()` (no native round-trip). Every
 * `configure()` call re-derives it via `resolveVodEndBehavior(options.vodEndBehavior)`
 * (omitted → `'loop'`), so a later call always wins (no `_resetForTesting` hook,
 * mirroring `directCloseButtonEnabled`). Initial value `'loop'` matches the native
 * default before any `configure()`.
 */
let vodEndBehavior: LBVodEndBehavior = 'loop';

/**
 * comment-moderation-terms-mode-rn-core — JS-only echo of the `moderationTermsMode` last
 * passed to `configure()`. Deliberately NOT forwarded to `LivebuyRNBridge.configure(...)`
 * (the pinned native SDK has no such parameter) and not persisted. Every `configure()`
 * call re-derives it (omitted → `'sdkManaged'`); like `vodEndBehavior` it is updated
 * right after option validation, before the native call, so a native reject does not
 * roll it back. Initial value `'sdkManaged'`.
 */
let moderationTermsMode: LBModerationTermsMode = 'sdkManaged';

/**
 * i18n-language-source-rn-core — JS-side synchronous cache of the native core's current
 * language (see `languageCache.ts` for the race rule). Initial value `'en'` (= the native
 * core's final fallback, `i18n-fallback-en-rn-core`); refreshed
 * by a native read at module init, after every `configure()` settles and after every
 * `setLanguage()`, and updated from every unified `LANGUAGE_CHANGED` event's `params.to`.
 */
const languageCache = createLanguageCache({ fetch: () => LivebuyRNBridge.getLanguage() });

function refreshLanguageSilently(): void {
  languageCache.refresh().catch(() => {
    // Native read failed (bridge not ready / unexpected value) — keep the cached value.
  });
}

/**
 * Module init: subscribe the cache to `onSdkEvent` on the shared emitter (its own
 * subscription — NOT `registerListener`, which would replace the host's handler) and do
 * one native read. Note: native only forwards unified events while a native listener is
 * installed (host `registerListener` / drop-in container); the native reads after
 * `configure()` / `setLanguage()` cover the JS-initiated changes regardless.
 */
function initLanguageCache(): void {
  if (!LivebuyRNBridge) return; // native module not linked — keep the fallback, never crash at import
  try {
    getSdkEventEmitter().addListener('onSdkEvent', (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return;
      const event = raw as { eventName?: unknown; params?: { to?: unknown } | null };
      if (event.eventName !== 'LANGUAGE_CHANGED') return;
      languageCache.applyEvent(event.params?.to);
    });
  } catch {
    // Emitter unavailable — the cache still refreshes via native reads.
  }
  refreshLanguageSilently();
}

initLanguageCache();

/** HMAC mode: forwards 15 positional args to the native `configure`. */
function configureWithSecret(options: LBConfigOptions, vodEndBehavior: LBVodEndBehavior): Promise<void> {
  return LivebuyRNBridge.configure(
    // Defensive stringification at the bridge chokepoint: the native side (Android
    // `LivebuyRNModule.configure(apiKey: String, ...)`) requires a string — a JS number here
    // serializes as a native Double and crashes on the other side's `getString()`. Guard
    // regardless of what an untyped/bypassing caller actually passes.
    String(options.apiKey),
    options.secret,
    options.shopId,
    // Explicit null rather than undefined: the RN bridge coerces both, but null signals deliberate omission.
    options.lang ?? null,
    options.user?.displayName ?? null,
    options.user?.avatarUrl ?? null,
    // configure-time external member-id binding (rn-configure-external-user-id-parity): RN
    // previously dropped this typed field; mirrors setUser() + Flutter configure.
    options.user?.externalUserId ?? null,
    // resume-after-intercept-rn-core: RN default is false (native default is true) — the bridge
    // reports every sync interceptor as handled, so `true` would PiP / pause on every tap.
    options.autoPipOnIntercept ?? false,
    options.apiVersion ?? 1,
    options.configFetchTimeoutMs ?? 5000,
    options.enableConversionAttribution ?? false,
    // power-profile-adaptation (第 5 支 parity): opt-out, default true — 12th positional arg,
    // forwarded to native configure(...enablePowerProfileAdaptation). Native owns the adaptation.
    options.enablePowerProfileAdaptation ?? true,
    // sdk-stat-reporting (stat-reporting-default-on-core): opt-OUT, default true — 13th positional
    // arg, forwarded to native configure(...enableStatReporting). Native owns all /stat sending;
    // RN never sends /stat itself. Pass enableStatReporting: false to opt out.
    options.enableStatReporting ?? true,
    // sdk-stat-endpoint-environment-selection-core (rn-stat-environment-forward-core) +
    // sdk-data-api-environment-selection-core: SDK-wide environment, default 'production' — 14th
    // positional arg, forwarded to native configure(...environment). Native maps the string →
    // LBEnvironment (unknown → production) and selects BOTH the data API base URL and the /stat
    // endpoint; RN never resolves a URL itself.
    options.environment ?? 'production',
    // vod-end-loop-rn-core: VOD / 回放 natural-end behavior, default 'loop' — 15th positional
    // arg, forwarded to native configure(...vodEndBehavior). Native maps the string →
    // LBVodEndBehavior ('advance' → advance, anything else → loop) and performs the loop /
    // advance itself.
    vodEndBehavior,
  );
}

/**
 * Access-token mode (sdk-access-token-rn-core): forwards the same options minus apiKey /
 * secret, plus `memberId` / `memberName`, to the native `configureWithAccessToken`.
 * Tokens reach native through the relay installed by `configure()`.
 */
function configureWithAccessToken(
  options: LBAccessTokenConfigOptions,
  vodEndBehavior: LBVodEndBehavior,
): Promise<void> {
  return LivebuyRNBridge.configureWithAccessToken(
    options.shopId,
    options.memberId ?? null,
    options.memberName ?? null,
    options.lang ?? null,
    options.user?.displayName ?? null,
    options.user?.avatarUrl ?? null,
    options.user?.externalUserId ?? null,
    options.autoPipOnIntercept ?? false,
    options.apiVersion ?? 1,
    options.configFetchTimeoutMs ?? 5000,
    options.enableConversionAttribution ?? false,
    options.enablePowerProfileAdaptation ?? true,
    options.enableStatReporting ?? true,
    options.environment ?? 'production',
    vodEndBehavior,
  );
}

const LivebuySDK = {
  /**
   * Initialize the SDK. Now returns a Promise — under the hood the native
   * side awaits `/sdk/config` per the stale-while-revalidate policy
   * (per `sdk-config` capability). On HMAC failure the promise rejects with
   * `NOT_CONFIGURED`; all other transport failures emit
   * `SDK_CONFIG_LOAD_FAILED` and resolve successfully with the SDK fallback
   * default value.
   *
   * Pass either `apiKey` + `secret` ({@link LBConfigOptions}) or `accessTokenProvider`
   * ({@link LBAccessTokenConfigOptions}, sdk-access-token-rn-core); both or neither
   * rejects without calling native.
   */
  configure(options: LBConfigOptions | LBAccessTokenConfigOptions): Promise<void> {
    // sdk-access-token-rn-core: validate before touching any state.
    let authMode: 'hmac' | 'accessToken';
    try {
      authMode = resolveConfigAuthMode(options);
    } catch (error) {
      return Promise.reject(error);
    }
    // rn-player-direct-close-button: JS-only state, deliberately NOT included
    // in the LivebuyRNBridge.configure(...) positional-argument list below —
    // see the module-level `directCloseButtonEnabled` doc comment for why.
    directCloseButtonEnabled = options.enableDirectCloseButton ?? true;
    // rn-add-to-cart-login-gate-core: JS-only state, deliberately NOT included
    // in the LivebuyRNBridge.configure(...) positional-argument list below —
    // see the module-level `requireLoginForAddToCart` doc comment for why.
    requireLoginForAddToCart = options.requireLoginForAddToCart ?? false;
    // rn-live-now-pill-auto-shopid-turnkey-core: JS-only cache of the same
    // shopId value still forwarded below — see the module-level
    // `configuredShopId` doc comment for why.
    configuredShopId = options.shopId;
    // vod-end-loop-rn-core: JS-side cache of the same value forwarded below (15th arg).
    vodEndBehavior = resolveVodEndBehavior(options.vodEndBehavior);
    // comment-moderation-terms-mode-rn-core: JS-only, deliberately NOT forwarded to native
    // (see the module-level `moderationTermsMode` doc comment).
    moderationTermsMode = resolveModerationTermsMode(options.moderationTermsMode);
    // sdk-access-token-rn-core: every configure replaces the token relay (none in HMAC mode).
    installAccessTokenRelay(
      getSdkEventEmitter(),
      LivebuyRNBridge,
      authMode === 'accessToken' ? (options as LBAccessTokenConfigOptions).accessTokenProvider : null,
    );
    const result = authMode === 'accessToken'
      ? configureWithAccessToken(options as LBAccessTokenConfigOptions, vodEndBehavior)
      : configureWithSecret(options as LBConfigOptions, vodEndBehavior);
    // i18n-language-source-rn-core: once native configure settles (either way — configure
    // re-samples the system language and applies `lang` before resolving), re-read the
    // current language into the JS cache. The returned value is unchanged.
    Promise.resolve(result).then(refreshLanguageSilently, refreshLanguageSilently);
    return result;
  },

  /**
   * Synchronous read of the `vodEndBehavior` most recently passed to {@link configure}
   * (`vod-end-loop-rn-core`). Default `'loop'` — including before `configure()` has
   * ever been called, and whenever a `configure()` call omits the option.
   *
   * **No native round-trip.** The value is a JS-side cache of what `configure()` also
   * forwarded to the native SDK, mirroring `isDirectCloseButtonEnabled()`'s
   * synchronous-read pattern.
   *
   * Intended consumer: `react-native-reference-ui`'s drop-in player decides whether a
   * VOD `ended` with no next video should close the player (`'advance'`) or not
   * (`'loop'` — the native player is about to replay).
   */
  getVodEndBehavior(): LBVodEndBehavior {
    return vodEndBehavior;
  },

  /**
   * Synchronous read of the `moderationTermsMode` most recently passed to
   * {@link configure} (`comment-moderation-terms-mode-rn-core`). `'sdkManaged'` before
   * `configure()` has ever been called and whenever a call omits the option. No native
   * round-trip; not persisted.
   */
  getModerationTermsMode(): LBModerationTermsMode {
    return moderationTermsMode;
  },

  /**
   * Synchronous read of the current `enableDirectCloseButton` global default
   * (`rn-player-direct-close-button`), most recently set by {@link configure}
   * (default `true` — including before `configure()` has ever been called;
   * flipped from `false` by `rn-player-direct-close-button-default-true`).
   *
   * **JS-only — never calls the native bridge.** The value lives entirely in
   * this module's memory; there is no native-side state to query, so unlike
   * {@link getSdkConfig} / {@link currentPowerProfile} / {@link currentFbc}
   * this resolves synchronously rather than returning a `Promise`.
   *
   * Intended consumer: `react-native-reference-ui`'s player-header component
   * reads this to decide whether the top-right button collapses the player
   * (`false`) or closes it directly (`true`).
   */
  isDirectCloseButtonEnabled(): boolean {
    return directCloseButtonEnabled;
  },

  /**
   * Synchronous read of the current `requireLoginForAddToCart` global default
   * (`rn-add-to-cart-login-gate-core`), most recently set by {@link configure}
   * (default `false` — including before `configure()` has ever been called).
   *
   * **JS-only — never calls the native bridge.**
   *
   * Intended consumer: `react-native-ui`'s `DefaultTemplate.addToCart()` reads
   * this (downstream change `rn-add-to-cart-login-gate-template`) to decide
   * whether to block locally when the viewer is not logged in.
   */
  isRequireLoginForAddToCartEnabled(): boolean {
    return requireLoginForAddToCart;
  },

  /**
   * Read back the `shopId` last passed to {@link configure}
   * (`rn-live-now-pill-auto-shopid-turnkey-core`). Mirrors
   * `isDirectCloseButtonEnabled()`'s JS-only-cache pattern — synchronous,
   * side-effect-free, no native bridge round-trip. `undefined` before
   * `configure()` has ever been called.
   *
   * Unlike `isDirectCloseButtonEnabled()`, the cached value here is NOT
   * JS-only state: `shopId` is still forwarded to `LivebuyRNBridge.configure(...)`
   * exactly as before — this getter is a parallel JS-side echo of that same
   * input, not a replacement.
   *
   * Lets a reference-ui drop-in surface (e.g. `LivebuyPlayerConfig`'s
   * 「現正直播」pill, via `useLiveNowPoll`) default to the configured shop
   * instead of requiring the host to re-supply a value it already gave
   * `configure()`.
   */
  currentShopId(): string | undefined {
    return configuredShopId;
  },

  /**
   * Read the current merchant-configured SDKConfig snapshot. Resolves with
   * the in-memory value (cache hit / server response / fallback default).
   * Rejects with `NOT_CONFIGURED` if [configure] has not yet resolved.
   *
   * Cache is owned by the native side — JS receives a read-only snapshot.
   */
  getSdkConfig(): Promise<SDKConfig> {
    return Promise.resolve(LivebuyRNBridge.getSdkConfig()).then(withModeration);
  },

  /**
   * Force a fresh `/sdk/config` fetch. Per `sdk-config/spec.md`:
   * - Success + value differs → emits `SDK_CONFIG_REFRESHED` (source: "refresh").
   * - Success + value same → no event.
   * - Failure → emits `SDK_CONFIG_LOAD_FAILED` (source: "refresh"), preserves
   *   prior value (no fallback downgrade).
   *
   * Concurrent calls de-dup with any in-flight cold-start background refresh.
   */
  refreshConfig(): Promise<void> {
    return LivebuyRNBridge.refreshConfig();
  },

  /**
   * Restore the player after an intercepted navigation event (`resume-after-intercept-rn-core`).
   * Forwards to the native global entry (iOS `Livebuy.resumeAfterIntercept()` / Android
   * `LivebuySDK.resumeAfterIntercept()`), which acts on the player most recently sent into
   * auto-PiP (or paused by the PiP fallback) by an intercepted `PRODUCT_CLICK` /
   * `AUTH_REQUIRED` / `INFO_CUSTOMER_SERVICE`:
   * - in PiP → leaves PiP (back to full screen);
   * - paused by the fallback while it was playing → resumes playback;
   * - otherwise (no record, player released, or the viewer paused it) → does nothing.
   *
   * Only needed when `configure({ autoPipOnIntercept: true })`; call it when the viewer returns
   * to the player. Runs on the native main thread; the promise resolves after the native call.
   */
  resumeAfterIntercept(): Promise<void> {
    return LivebuyRNBridge.resumeAfterIntercept();
  },

  setUser(user: LBUser): void {
    LivebuyRNBridge.setUser({
      displayName: user.displayName,
      avatarUrl: user.avatarUrl ?? null,
      externalUserId: user.externalUserId ?? null,
    });
  },

  clearUser(): void {
    clearJsPendingRetries();
    LivebuyRNBridge.clearUser();
  },

  // MARK: - Conversion attribution (opt-in, conversion-attribution-context)

  /**
   * Capture a Meta-ad deep link so the native SDK can derive `fbc` (the ad-click
   * id). Pass the launch / universal-link URL; the SDK extracts `fbclid`, formats
   * `fb.1.<ms>.<fbclid>` and persists it. No-op when conversion attribution is
   * disabled or the URL carries no `fbclid` (an absent `fbclid` does NOT overwrite
   * an existing `fbc`). The SDK does not intercept deep links — only the host
   * receives them.
   */
  captureAdClick(url: string): void {
    LivebuyRNBridge.captureAdClick(url);
  },

  /**
   * Feed an already-extracted `fbclid` directly (host parsed the deep link
   * itself). Persists a formatted `fbc`. No-op when disabled or blank.
   */
  setFbclid(fbclid: string): void {
    LivebuyRNBridge.setFbclid(fbclid);
  },

  /**
   * Set (or clear, with `null`) the `referer` source-page string injected into
   * requests. In-memory; update per page. No-op when disabled.
   */
  setReferer(referer: string | null): void {
    LivebuyRNBridge.setReferer(referer ?? null);
  },

  /**
   * Erase attribution identifiers (`fbc` / `referer` / `fbp`) for a host privacy /
   * erasure request. A still-enabled subsystem mints a fresh `fbp` on next need.
   */
  clearAttributionContext(): void {
    LivebuyRNBridge.clearAttributionContext();
  },

  // MARK: - Stat reporting (opt-in, sdk-stat-reporting)

  /**
   * Erase the persisted SDK-native `/stat` state (the `video_people` per-day
   * dedupe set + in-memory retention) for a host privacy / erasure request.
   * Forwarded to the native `clearStatContext()` (iOS `Livebuy.clearStatContext()`
   * / Android `LivebuySDK.clearStatContext()`); the JS layer holds no `/stat`
   * state of its own. Mirrors {@link clearAttributionContext}.
   */
  clearStatContext(): void {
    LivebuyRNBridge.clearStatContext();
  },

  /**
   * Read the current `fbc` (Option C: hosts running their own Facebook SDK can
   * forward it). Resolves `null` when disabled or no ad click captured.
   */
  currentFbc(): Promise<string | null> {
    return LivebuyRNBridge.currentFbc();
  },

  /**
   * Read the current `fbp` (Option C). Mints one on first read when enabled.
   * Resolves `null` when conversion attribution is disabled.
   */
  currentFbp(): Promise<string | null> {
    return LivebuyRNBridge.currentFbp();
  },

  // MARK: - Power profile (power-profile-adaptation, 第 5 支 parity)

  /**
   * Read the current thermal power-profile tier (`power-profile-adaptation`). Late
   * subscribers (e.g. a reference-ui animation throttle) can pull the current tier
   * here; the `POWER_PROFILE_CHANGED` unified event pushes changes. Resolves the
   * native `wireName` (`'full'` / `'reduced'` / `'conservative'` / `'survival'`).
   *
   * NEVER `null` (unlike {@link currentFbc}): the native getter returns `full` when
   * adaptation is disabled / the subsystem is dormant / the thermal API is
   * unavailable (Android API < 29). Mirrors iOS `Livebuy.currentPowerProfile` /
   * Android `LivebuySDK.currentPowerProfile()`.
   */
  currentPowerProfile(): Promise<LBPowerProfile> {
    return LivebuyRNBridge.currentPowerProfile();
  },

  /**
   * Read-only auth-state query (auth-bind-session-ergonomics). Resolves `true` when a
   * login session token is present (anchored on the token set by {@link login} /
   * {@link bindSession}), `false` otherwise. {@link clearUser} flips it back to `false`;
   * {@link setUser} / {@link setGuestNickname} do NOT change it (naming yourself as a
   * guest is not authenticating). Use this for host re-bridge or login-gate gating
   * instead of mirroring a host-side flag.
   */
  isLoggedIn(): Promise<boolean> {
    return LivebuyRNBridge.isLoggedIn();
  },

  /**
   * Read-only bound-identity query (bind-session-transition-idempotent-rn-core). Resolves the
   * `externalUserId` currently bound via {@link login} / {@link bindSession}, or `null` when
   * unbound (never logged in, or after {@link clearUser}). Companion to {@link isLoggedIn};
   * transitions (idempotent re-bind of the same memberId, or clearUser+login when switching
   * memberId) are handled entirely natively — this bridge is a plain forwarding query.
   */
  boundMemberId(): Promise<string | null> {
    return LivebuyRNBridge.boundMemberId();
  },

  /**
   * Set the GUEST's 留言暱稱 WITHOUT logging in (guest-nickname capability). Use this — NOT
   * {@link setUser} — for the 設定暱稱 flow when the user is only naming themselves to comment,
   * not authenticating. Unlike setUser, the user stays a GUEST, no pending AUTH_REQUIRED action
   * is replayed, and the dispatched `AUTH_STATE_CHANGED` carries a `guest` state (not
   * `logged_in`). The name is persisted natively and surfaces via the chat display name. Blank
   * names are a no-op.
   */
  setGuestNickname(name: string): void {
    LivebuyRNBridge.setGuestNickname(name);
  },

  /**
   * Log in a member to obtain a login session token (login-session-token-core).
   * `memberId` is required; `memberName` optional. No token is sent on the
   * request; the resulting session token is stored natively (JS never sees the
   * raw token). Rejects with a login-specific error (native `loginFailed`,
   * surfaced as serverError) on inner `code != 200`. clearUser() clears it;
   * setUser() does NOT.
   */
  login(memberId: string, memberName?: string): Promise<void> {
    return LivebuyRNBridge.login(memberId, memberName ?? null);
  },

  /**
   * One-line member login (auth-bind-session-ergonomics). The THIRD identity entry
   * point alongside {@link login} + {@link setUser} — it logs in AND sets the member
   * identity in a single call, so an authenticated member never lingers as
   * `Guest_XXXX` in chat from a forgotten setUser(). Identity is set ONLY when login
   * succeeds; on failure it rejects and leaves no identity (no half-bound state). When
   * `memberName` is omitted the native side falls back to the guest display name (never
   * a blank name). To switch accounts call {@link clearUser} first. `memberId` is
   * required; `memberName` / `avatarUrl` optional. The session token is stored natively
   * (JS never sees the raw token); clearUser() clears it, setUser() does NOT.
   */
  bindSession(
    memberId: string,
    memberName?: string,
    avatarUrl?: string,
  ): Promise<void> {
    return LivebuyRNBridge.bindSession(
      memberId,
      memberName ?? null,
      avatarUrl ?? null,
    );
  },

  /**
   * Tell the native SDK the host's language. Native decides whether it takes effect
   * (unsupported values are rejected natively) and dispatches `LANGUAGE_CHANGED` only when
   * the current language actually changes. The JS cache ({@link currentLanguage}) is
   * re-read from native right after (bridge calls run in order on the native module queue).
   */
  setLanguage(lang: LBLocaleCode): void {
    LivebuyRNBridge.setLanguage(lang);
    refreshLanguageSilently();
  },

  /**
   * Async read of the native core's current language (`i18n-language-source-rn-core`):
   * iOS `Livebuy.currentLanguage` / Android `LivebuySDK.currentLanguage`. Always one of
   * the 5 supported codes. Priority (decided natively): `configure({ lang })` /
   * {@link setLanguage} > device system language (when it maps to a supported code) >
   * API `lang` > `'en'`. Safe before {@link configure}. Also refreshes the
   * synchronous {@link currentLanguage} cache (unless a newer `LANGUAGE_CHANGED` event or
   * a newer read superseded this one — the resolved value is still the native value).
   */
  getLanguage(): Promise<LBLocaleCode> {
    return languageCache.refresh();
  },

  /**
   * Synchronous snapshot of the current language (`i18n-language-source-rn-core`).
   * `'en'` (the native final fallback) until the first native read lands; then kept up to date by native reads
   * (module init, after {@link configure}, after {@link setLanguage}) and by every
   * unified `LANGUAGE_CHANGED` event (`params.to`). Intended for render-time reads by
   * `react-native-reference-ui`'s string tables.
   *
   * Caveat: language changes that originate natively (API `lang`, Android runtime
   * system-language change) reach JS via `LANGUAGE_CHANGED`, which the native bridge
   * forwards only while a native listener is installed ({@link registerListener} or a
   * drop-in container); call {@link getLanguage} to force a re-read.
   */
  get currentLanguage(): LBLocaleCode {
    return languageCache.current;
  },

  /**
   * Subscribe to changes of {@link currentLanguage} (`i18n-language-source-rn-core`).
   * The callback fires only when the cached value actually changes (same value → no
   * call), with the new code. Multiple subscribers are supported (unlike
   * `registerListener`, which keeps a single handler). Returns an unsubscribe function.
   */
  addLanguageListener(listener: LBLanguageListener): () => void {
    return languageCache.addListener(listener);
  },

  /**
   * Open a URL in an in-app browser (iOS `SFSafariViewController` / Android
   * Chrome Custom Tabs) without ejecting to the system browser. A navigation
   * tool for the Default UI template (`livebuy-react-native-ui`) to handle
   * `diversion == 1` products when the host has not intercepted `productTap`.
   *
   * Headless contract: the SDK core never calls this itself. Only `http` /
   * `https` URLs with a host are forwarded to the native bridge; empty /
   * blank / malformed URLs and every other scheme (`mailto:` / `tel:` /
   * `intent:` / custom app schemes, …) are a safe no-op here, and the native
   * side applies the same check again. Per `rn-inapp-browser` capability
   * (`rn-open-in-app-browser-scheme-guard-core`).
   */
  openInAppBrowser(url: string): void {
    if (!isInAppBrowsableUrl(url)) return;
    LivebuyRNBridge.openInAppBrowser(url);
  },

  notifyCheckoutCompleted(
    orderId: string,
    sdkTrackCodes: string[],
    items?: LBCheckoutItem[],
  ): void {
    LivebuyRNBridge.notifyCheckoutCompleted(orderId, sdkTrackCodes, items ?? null);
  },

  flushPendingEvents(): Promise<LBFlushResult> {
    return LivebuyRNBridge.flushPendingEvents();
  },

  /**
   * Query whether a live broadcast is currently in progress for widget `id`.
   * `id` is required; `ty` is OPTIONAL and OMITTED by default — `fetchLatestLive(id)`
   * sends no `ty` so the backend returns the current `live_status == 1` live. Pass
   * `ty` only for specific other needs. Returns the live item when one exists, or
   * `null` when `data.video` is null. Rejects with `NOT_CONFIGURED` if [configure]
   * has not yet resolved.
   *
   * video-linked-goods-core-rn: the resolved item's `goods` sub-field is
   * tolerantly re-shaped via {@link mapFeaturedGood} (missing / `null` /
   * malformed → `undefined`, never throws); every other field is forwarded
   * as-is. The native call is wrapped in `Promise.resolve(...)` (rather than
   * calling `.then` directly on its return value) so a bare mock/stub that
   * synchronously returns `undefined` — as pre-existing tests do — still
   * resolves safely instead of throwing on `undefined.then`.
   */
  fetchLatestLive(id: string, ty?: string): Promise<LBVideoItem | null> {
    return Promise.resolve(LivebuyRNBridge.fetchLatestLive(id, ty ?? null)).then(
      (item: LBVideoItem | null) =>
        item == null
          ? null
          : { ...item, goods: mapFeaturedGood((item as unknown as { goods?: unknown }).goods) },
    );
  },

  /**
   * Headless one-shot fetch of widget content (`POST /sdk/widget`, carousel /
   * grid page) for the RN drop-in widget container — without instantiating the
   * native widget view. Resolves with a raw snake_case wire map: `videos`
   * (camelCase `LBVideoItem` objects), `current_page`, `last_page` — exactly the
   * keys `react-native-ui` `decodeWidgetSnapshot` reads — plus the web-embed
   * colors `widget_color` (number) and `widget_bgcolor` (string; ABSENT when the
   * backend omits it), plus `product_card` (string; likewise
   * ABSENT when the backend omits it — NEVER filled in with the backend default
   * `'inside'`, see {@link LBWidgetSettings.productCard}). Those three root keys
   * are what the reference-ui container composes into one {@link LBWidgetSettings}
   * root-settings snapshot and forwards via `handleWidgetColors` (the view-model
   * method name predates the widened payload and is unchanged). The SDK does NO
   * semantic transform here (raw passthrough). `shopId` required; `page`
   * defaults to 1. Rejects with
   * `NOT_CONFIGURED` if [configure] has not yet resolved. Parity with the
   * `fetchLatestLive` one-shot precedent for `/sdk/widget/live`.
   *
   * NOTE: `mode` (carousel / grid) is NOT in this payload — the container knows
   * its own mode and injects it when forwarding to `handleWidgetSnapshot`.
   */
  fetchWidget(shopId: string, page: number = 1): Promise<Record<string, unknown>> {
    return LivebuyRNBridge.fetchWidget(shopId, page);
  },

  /**
   * Unified Tier 2 add-to-cart (cart-add-tier2-unify). The native SDK calls
   * `POST /sdk/video/addcart` and, on success, dispatches `CART_ADD_REQUEST` as a
   * notification (no callback) carrying `buy_no` / `track` / `sdk_track_code` /
   * `video_id` so the host adds the item to its own cart and (best-effort) reports
   * the cart token via {@link LivebuySDK.reportCartTrack}. Resolves with the result.
   *
   * Rejection mapping: a 30s 重複加購 dedupe-hit rejects with code
   * `cart_add_deduplicated` → typed `{ type: 'cartAddDeduplicated' }` (host treats as
   *「已加入購物車」). An empty-`buy_no` popup-login boundary rejects with serverError
   * code `401` → `{ type: 'serverError', code: 401 }` (needs-login). Other numeric
   * codes map to `serverError`; non-numeric rejections keep their raw shape.
   * backend-error-code-rn-core: a numeric-code rejection whose `userInfo.backendErrorCode` is a
   * non-empty string also carries `backendErrorCode` (e.g. `out_of_stock` / `spec_required` /
   * `goods_unavailable`); absent otherwise. The native bridge attaches it from RN core 2.12.1
   * (rn-bridge-forward-backend-error-code-and-replay-raw-core); RN core 2.12.0 and earlier never do.
   */
  addToCart(options: LBAddToCartOptions): Promise<LBAddToCartResult> {
    // cart-add-tier2-unify: a dedupe-hit reject code → typed cartAddDeduplicated; a numeric code
    // (e.g. "401" for an empty buy_no) → typed serverError so the requester can branch needs-login
    // (401) vs a genuine failure (cart-needs-login-vs-failure); backend-error-code-rn-core keeps the
    // backend's raw error_code only when the bridge attached a non-empty string. Shared with
    // placeBid / confirmBidWin via toTypedBridgeRejection (live-bid-rn-core; behavior unchanged).
    return LivebuyRNBridge.addToCart(options).catch((e: unknown) => {
      throw toTypedBridgeRejection(e);
    });
  },

  /**
   * 搶購場下標（live-bid-rn-core，parity iOS `Livebuy.placeBid` / Android `LivebuySDK.placeBid`）。
   * 委派原生 core 打 `POST /sdk/video/bid`（RN 不自建 HTTP），成功 resolve {@link LBBidResult}。
   * 原生 core 送出請求後一律派通知型事件 `BID_PLACE_RESULT`（`placed` / `failed`，見
   * `LBBidPlaceResultParams`）。
   *
   * - 需要登入：訪客不送請求，原生派 `AUTH_REQUIRED`（`trigger_action='bid_place'`，帶 `video_id`、
   *   `retry_token`），再 reject `{ type: 'serverError', code: 401 }`；此時不派 `BID_PLACE_RESULT`。
   * - 同一組 `(videoId, goodsId, specificationId)` 的下標仍在進行中時，reject
   *   `{ type: 'cartAddDeduplicated' }`（防連點把數量加倍），不送請求、不派 `BID_PLACE_RESULT`。
   * - 後端業務錯誤 reject `{ type: 'serverError', code, message, backendErrorCode? }`，例如
   *   `out_of_stock` / `purchase_limit_exceeded`（限購數量在 `BID_PLACE_RESULT` 的 `limit_num` /
   *   `buying_num`）。
   * - `configure` 尚未完成：reject code `NOT_CONFIGURED`（原樣，不轉 typed）。
   * - 不呼叫 addcart、不占用 30 秒加購防重複時窗、不送 `goods_cart` 埋點。
   *
   * `specificationId` 省略時 bridge 不帶此 key（原生端不送 `specification_id`）。
   */
  placeBid(options: LBPlaceBidOptions): Promise<LBBidResult> {
    const args: Record<string, string | number> = {
      videoId: options.videoId,
      goodsId: options.goodsId,
      num: options.num,
    };
    if (typeof options.specificationId === 'number') args.specificationId = options.specificationId;
    return Promise.resolve(LivebuyRNBridge.placeBid(args)).catch((e: unknown) => {
      throw toTypedBridgeRejection(e);
    });
  },

  /**
   * 得標確認（live-bid-rn-core，parity iOS `Livebuy.confirmBidWin` / Android `LivebuySDK.confirmBidWin`）。
   * 觀眾看過「恭喜搶購成功」並按下確認後由 host 呼叫（必須在收到 `BID_WON` 之後）；委派原生 core 打
   * `POST /sdk/video/bidconfirm`，只把紀錄標成已讀。此方法不派任何事件。`shop_cart_synced === true`
   * （168money／直播管家）的得標，原生 core 取單成功後已自動確認（bid-won-auto-confirm-synced-core），
   * host 再呼叫也無妨（後端對已確認紀錄回成功）；`shop_cart_synced === false`（168+EC）仍須由 host 呼叫。
   *
   * `buyingIds` 可放數字或字串（`BID_WON.buying_id` 是字串）：先經 {@link normalizeBuyingIds} 略過無法
   * 轉成整數的值（對齊原生 String overload）；全部略過時**不呼叫原生、直接 resolve `[]`**。
   *
   * resolve 每筆 {@link LBBidConfirmItem}，順序同後端回應；單筆失敗（如 `bid_not_found`）只反映在該筆
   * `errorCode`，不 reject。訪客 reject `{ type: 'serverError', code: 401 }`（不送請求、不派
   * `AUTH_REQUIRED`）；整個請求失敗時 reject typed serverError（可帶 `backendErrorCode`）。
   */
  confirmBidWin(videoId: string, buyingIds: ReadonlyArray<number | string>): Promise<LBBidConfirmItem[]> {
    const ids = normalizeBuyingIds(buyingIds);
    if (ids.length === 0) return Promise.resolve([]);
    return Promise.resolve(LivebuyRNBridge.confirmBidWin(videoId, ids)).catch((e: unknown) => {
      throw toTypedBridgeRejection(e);
    });
  },

  /**
   * 檢舉一則留言（sdk-comment-moderation-rn-core，parity iOS `Livebuy.reportComment` / Android
   * `LivebuySDK.reportComment`；`POST /sdk/video/comment/report`，訪客可用）。成功 resolve `void`；重複檢舉
   * 後端也回成功（冪等）。
   *
   * JS 只轉送參數：`note` 省略時 bridge 不帶 key；`reason` 不在 JS 檢查——範圍外（非 1..5）由原生本機以
   * `serverError(400)` 失敗，reject `{ type: 'serverError', code: 400, message }`，不送請求。後端非 200 reject
   * `{ type: 'serverError', code, message, backendErrorCode? }`（`comment_not_found` / `report_not_allowed`）。
   * 被限流（`rate_limited`）原生沿用「聊天限流」錯誤，bridge 以 `LB_ERROR` reject（原樣丟出），host 以
   * `userInfo.backendErrorCode === 'rate_limited'` 辨識。`configure` 尚未完成：reject `NOT_CONFIGURED`。
   */
  reportComment(options: LBReportCommentOptions): Promise<void> {
    const args: Record<string, string | number> = {
      videoId: options.videoId,
      commentId: options.commentId,
      reason: options.reason,
    };
    if (typeof options.note === 'string') args.note = options.note;
    return Promise.resolve(LivebuyRNBridge.reportComment(args))
      .then(() => undefined)
      .catch((e: unknown) => {
        throw toTypedBridgeRejection(e);
      });
  },

  /**
   * 封鎖留言作者（sdk-comment-moderation-rn-core，parity iOS `Livebuy.blockUser` / Android
   * `LivebuySDK.blockUser`；`POST /sdk/user/block`，訪客可用）。作者由伺服器從留言反查，只影響自己的畫面。
   * resolve {@link LBBlockResult}；reject 規則同 {@link reportComment}（`block_not_allowed` /
   * `comment_not_found` 等見 `backendErrorCode`）。
   */
  blockUser(options: LBBlockUserOptions): Promise<LBBlockResult> {
    return Promise.resolve(
      LivebuyRNBridge.blockUser({ videoId: options.videoId, commentId: options.commentId }),
    ).catch((e: unknown) => {
      throw toTypedBridgeRejection(e);
    });
  },

  /**
   * 解除封鎖（sdk-comment-moderation-rn-core，parity iOS `Livebuy.unblockUser` / Android
   * `LivebuySDK.unblockUser`；`POST /sdk/user/unblock`）。`blockId` 來自 {@link blockUser} /
   * {@link fetchBlockedUsers}；不存在、已解除或屬於他人 → reject `serverError` 且
   * `backendErrorCode === 'block_not_found'`。
   */
  unblockUser(blockId: string): Promise<void> {
    return Promise.resolve(LivebuyRNBridge.unblockUser(blockId))
      .then(() => undefined)
      .catch((e: unknown) => {
        throw toTypedBridgeRejection(e);
      });
  },

  /**
   * 我在某商家的封鎖名單（sdk-comment-moderation-rn-core，parity iOS `Livebuy.fetchBlockedUsers` / Android
   * `LivebuySDK.fetchBlockedUsers`；`POST /sdk/user/blocks`，新到舊、最多 500 筆）。空名單 resolve `[]`。
   */
  fetchBlockedUsers(shopId: string): Promise<LBBlockedUser[]> {
    return Promise.resolve(LivebuyRNBridge.fetchBlockedUsers(shopId)).catch((e: unknown) => {
      throw toTypedBridgeRejection(e);
    });
  },

  /**
   * 這個作者鍵是不是「自己」送出的留言（comment-own-author-key-rn-core；parity iOS `Livebuy.isOwnAuthorKey` /
   * Android `LivebuySDK.isOwnAuthorKey`，原生 `4.36.0` 起）。
   *
   * 送出留言發生在原生播放器內，作者鍵由原生 core 在「自己送出留言成功」時記在記憶體；JS 只轉送查詢。
   * `null` / `undefined` / 空字串 / 純空白 → 直接 resolve `false`，不進 bridge。
   * 只有原生回 `true` 才 resolve `true`；bridge 缺此方法（舊原生模組）、原生 reject、或回非布林 → resolve `false`
   * （降級＝行為等同沒有此功能），不會 reject。尚未 `configure` 時原生回 `false`。
   * 純記憶體：app 重啟後、送出任何留言之前，自己的舊留言比對不到（已知限制）；{@link clearUser} 會清空。
   */
  isOwnAuthorKey(author: string | null | undefined): Promise<boolean> {
    if (typeof author !== 'string' || author.trim() === '') return Promise.resolve(false);
    const bridge = (LivebuyRNBridge ?? {}) as { isOwnAuthorKey?: (author: string) => unknown };
    if (typeof bridge.isOwnAuthorKey !== 'function') return Promise.resolve(false);
    try {
      return Promise.resolve(bridge.isOwnAuthorKey(author))
        .then((v: unknown) => v === true)
        .catch(() => false);
    } catch {
      return Promise.resolve(false);
    }
  },

  /**
   * 使用者是否已同意留言檢舉與封鎖條款（moderation-terms-persistence-rn-core；與 iOS view-model
   * `UserDefaultsModerationTermsStore.isAccepted` / Android `SharedPrefsModerationTermsStore.isAccepted`
   * 讀同一個位置，key `lb_moderation_terms_accepted`）。只存裝置、後端不記錄。
   *
   * 裝置層級偏好：**不需要 `configure`**（未 configure 也不會 reject `NOT_CONFIGURED`），
   * 且 {@link clearUser} **不會清除**。沒有已存的值 → `false`；只有原生回 `true` 才 resolve `true`。
   */
  getModerationTermsAccepted(): Promise<boolean> {
    return Promise.resolve(LivebuyRNBridge.getModerationTermsAccepted())
      .then((v: unknown) => v === true)
      .catch((e: unknown) => {
        throw toTypedBridgeRejection(e);
      });
  },

  /**
   * 記下使用者是否同意留言檢舉與封鎖條款（對應 view-model `ModerationTermsStore.markAccepted()` 即
   * `setModerationTermsAccepted(true)`）。同 {@link getModerationTermsAccepted}：裝置層級、不需 `configure`、
   * {@link clearUser} 不清除。成功 resolve `undefined`；原生寫入失敗 reject `LB_ERROR`。
   */
  setModerationTermsAccepted(accepted: boolean): Promise<void> {
    return Promise.resolve(LivebuyRNBridge.setModerationTermsAccepted(accepted))
      .then(() => undefined)
      .catch((e: unknown) => {
        throw toTypedBridgeRejection(e);
      });
  },

  /**
   * Report a cart token for a `track.mode === 'token'` platform (addcart-track ④,
   * `POST /sdk/video/addcart/track`). Call BEFORE checkout when an {@link
   * LBAddToCartResult.track} (or CART_ADD_REQUEST `track`) carries `mode === 'token'`;
   * `trackId` is the host's own cart token, `buyNo` the prior add-to-cart result's
   * buy_no. Conditional token (logged in → injected; guest → omitted). Delegates to
   * native `reportCartTrack(shopId:buyNo:trackId:)` (no JS-built HTTP). Resolves on
   * body `code==200`; rejects with serverError on cross-tenant / failure.
   */
  reportCartTrack(shopId: string, buyNo: string, trackId: string): Promise<void> {
    return LivebuyRNBridge.reportCartTrack(shopId, buyNo, trackId);
  },

  /**
   * Re-run the action that an `AUTH_REQUIRED` event blocked (auth-required-pending-action-retry).
   * Call after the user has logged in, with the `retry_token` from the event params.
   * One-shot; no time limit; `clearUser()` wipes pending actions; `setUser()` never auto-fires.
   * Resolves `true` if the pending action was found and re-invoked, `false` for an unknown /
   * already-consumed / discarded token (never rejects for that). A non-string / empty token
   * resolves `false` without touching native.
   */
  async retryPendingAction(token: string): Promise<boolean> {
    if (typeof token !== 'string' || token.length === 0) return false;
    const jsAction = takeJsPendingRetry(token);
    if (jsAction) {
      try {
        jsAction();
      } catch (e) {
        if ((globalThis as { __DEV__?: boolean }).__DEV__) console.debug('[Livebuy] pending retry threw', e);
      }
      return true;
    }
    return (await LivebuyRNBridge.retryPendingAction(token)) === true;
  },

  /**
   * Drop the pending action for `token` WITHOUT running it (user gave up logging in).
   * Unknown token is a safe no-op. A non-string / empty token is ignored. A JS-registered
   * token ({@link registerPendingRetry}) is removed locally without touching native.
   */
  async discardPendingAction(token: string): Promise<void> {
    if (typeof token !== 'string' || token.length === 0) return;
    if (discardJsPendingRetry(token)) return;
    await LivebuyRNBridge.discardPendingAction(token);
  },

  /**
   * Register a JS closure for an explicit "retry after login" and get an opaque `js-` prefixed
   * token (rn-dispatch-auth-required-js-pending-retry-core). Native closures cannot cross the
   * bridge, so this registry lives in JS and is only for RN-side template / host closures; it never
   * touches native. Feed the token into {@link dispatchAuthRequired}'s `retryToken`; on the host's
   * {@link retryPendingAction}(token) the closure runs once. `clearUser()` wipes it; `setUser()`
   * never auto-fires it.
   */
  registerPendingRetry(action: () => void): string {
    return registerJsPendingRetry(action);
  },

  /**
   * Dispatch the unified `AUTH_REQUIRED` event from JS (e.g. the drop-in proactive cart gate).
   * Delegates to native `dispatchAuthRequired`; resolves `true` if the host intercepted it
   * (returned true from its listener). Only non-empty fields are sent — missing keys are omitted,
   * never empty string / 0. Before `configure` native is a safe no-op and resolves `false`.
   */
  async dispatchAuthRequired(
    triggerAction: string,
    opts?: { videoId?: string; productId?: string; retryToken?: string; position?: number },
  ): Promise<boolean> {
    const params: Record<string, string | number> = {};
    if (opts?.videoId) params.videoId = opts.videoId;
    if (opts?.productId) params.productId = opts.productId;
    if (opts?.retryToken) params.retryToken = opts.retryToken;
    if (typeof opts?.position === 'number' && Number.isFinite(opts.position)) params.position = opts.position;
    return (await LivebuyRNBridge.dispatchAuthRequired(triggerAction, params)) === true;
  },

  /**
   * Toggle restock-arrival tracking for a product (goods-await-notice §5.2,
   * `POST /sdk/goods/await`). Login-required; `enabled=true` tracks, `false`
   * cancels. On success the native side dispatches AWAIT_GOODS_CHANGED.
   * Independent of [setNoticeGoods] (separate backend row — not mutually
   * exclusive). Rejects with serverError(401) when not logged in.
   */
  setAwaitGoods(goodsGpn: string, enabled: boolean): Promise<void> {
    return LivebuyRNBridge.setAwaitGoods(goodsGpn, enabled);
  },

  /**
   * Toggle restock-notice for a product (goods-await-notice §5.2,
   * `POST /sdk/goods/notice`). Same wire/login contract as [setAwaitGoods];
   * on success dispatches NOTICE_GOODS_CHANGED. Independent of [setAwaitGoods].
   */
  setNoticeGoods(goodsGpn: string, enabled: boolean): Promise<void> {
    return LivebuyRNBridge.setNoticeGoods(goodsGpn, enabled);
  },
};

export default LivebuySDK;
