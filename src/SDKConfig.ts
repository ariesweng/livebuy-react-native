// Type definitions for SDKConfig, mirroring `openspec/specs/sdk-config/spec.md`
// §"SDKConfig DTO 結構". The native side (iOS / Android) owns the cache and
// SWR logic; JS only receives serialized snapshots via `getSdkConfig()` /
// the `SDK_CONFIG_REFRESHED` / `SDK_CONFIG_LOAD_FAILED` event payloads.

export interface LBSdkVisibility {
  chat: boolean | null;
  productOverlay: boolean | null;
  activityNotification: boolean | null;
  endScreen: boolean | null;
  videoInfoPanel: boolean | null;
}

export interface LBSdkTheme {
  primaryColor: string | null;
  fontScale: number | null;
}

// Schema v1 reserves `behavior` empty — host should not put anything in it.
export type LBSdkBehavior = Record<string, never>;

/**
 * Opaque layout settings for the `livebuy-ui` template layer.
 * SDK core does NOT interpret or validate the map contents — values are
 * passed through as-is to the template layer at Widget/Player instantiate time.
 */
export interface LBSdkTemplateLayout {
  player: Record<string, unknown> | null;
  widget: Record<string, unknown> | null;
}

/** 單一檢舉理由（`sdkConfig.moderation.reportReasons[]`）。 */
export interface LBModerationReportReason {
  id: number;
  label: string;
}

/**
 * `/sdk/config` `data.extensions.moderation` 的型別化讀取（sdk-comment-moderation-rn-core，對齊原生
 * `SDKConfig.moderation`）。商家是否開啟檢舉／封鎖入口由 host / UI 決定，SDK 不因 `enabled === false`
 * 而拒絕呼叫任何端點。`contactEmail` / `termsUrl` 缺值時 absent。
 */
export interface LBModerationConfig {
  enabled: boolean;
  contactEmail?: string;
  termsUrl?: string;
  /** 缺 / null / 非陣列 → `[]`；壞掉的單筆略過。 */
  reportReasons: LBModerationReportReason[];
}

export interface SDKConfig {
  schemaVersion: number;
  visibility: LBSdkVisibility | null;
  theme: LBSdkTheme | null;
  behavior: LBSdkBehavior | null;
  layout: LBSdkTemplateLayout | null;
  extensions: Record<string, unknown>;
  /**
   * `extensions.moderation` 的型別化視圖；`extensions` 原樣保留。後端沒送（舊後端）時 absent（`undefined`）。只有 `getSdkConfig()` 的回傳會補上此欄位；`SDK_CONFIG_REFRESHED` 事件 payload 的 `previous`／`current` 不含，host 可對它們呼叫 {@link withModeration}。
   * 由 {@link parseModerationConfig} 在 JS 端自 `extensions` 衍生（兩端原生 bridge 都原樣帶 `extensions`）。
   */
  moderation?: LBModerationConfig;
}

function lenientInt(raw: unknown): number | undefined {
  if (typeof raw === 'number') return Number.isInteger(raw) ? raw : undefined;
  if (typeof raw === 'string' && /^\s*[+-]?\d+\s*$/.test(raw)) return Number.parseInt(raw.trim(), 10);
  return undefined;
}

function lenientBool(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  const n = lenientInt(raw);
  return n !== undefined && n !== 0;
}

function parseReportReason(raw: unknown): LBModerationReportReason | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const id = lenientInt(obj.id);
  if (id === undefined || typeof obj.label !== 'string') return undefined;
  return { id, label: obj.label };
}

/**
 * 純函式：raw `extensions.moderation`（wire snake_case）→ {@link LBModerationConfig}；缺 / 非物件 → `undefined`。
 * `enabled` 容忍 Bool / Int 0·1 / 數字字串（缺值為 `false`）；`report_reasons` 缺 / null / 非陣列 → `[]`，
 * 壞掉的單筆略過、不使整份失敗。與原生 `SDKConfig.moderation` 的解碼規則一致。
 */
export function parseModerationConfig(raw: unknown): LBModerationConfig | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const reasons = Array.isArray(obj.report_reasons) ? obj.report_reasons : [];
  const out: LBModerationConfig = {
    enabled: lenientBool(obj.enabled),
    reportReasons: reasons.map(parseReportReason).filter((r): r is LBModerationReportReason => r !== undefined),
  };
  if (typeof obj.contact_email === 'string') out.contactEmail = obj.contact_email;
  if (typeof obj.terms_url === 'string') out.termsUrl = obj.terms_url;
  return out;
}

/**
 * 純函式：在原生 bridge 回傳的 config 快照上補 `moderation`（自 `extensions.moderation` 衍生）；
 * `extensions` 原樣保留；沒有 moderation 時不新增 key。
 */
export function withModeration(config: SDKConfig): SDKConfig {
  const moderation = parseModerationConfig(config?.extensions?.moderation);
  return moderation === undefined ? config : { ...config, moderation };
}

// Event payload types for the unified event listener (per
// `event-interceptor/spec.md` §"SDK_CONFIG_LOAD_FAILED 事件" / §"SDK_CONFIG_REFRESHED 事件").

export type LBSdkConfigLoadFailedSource =
  | 'configure'
  | 'background_refresh'
  | 'refresh'
  | 'cache_corrupted';

export interface LBSdkConfigLoadFailedParams {
  source: LBSdkConfigLoadFailedSource;
  fell_back_to_default: boolean;
  error_code: string;
  /**
   * 後端回應頂層 `error_code` 的原始字串（`backend-error-code-rn-core`，後端錯誤代碼目錄，例如
   * `shop_not_found` / `shop_disabled` / `unknown_error`）。**有值才帶**：只在 config 抓取失敗來自後端回應、
   * 且該回應帶 `error_code` 時出現；網路失敗、快取損毀、舊後端（不回 `error_code`）或 RN 包的原生 core
   * 不含 backend-error-code（iOS / Android core 4.29.0 及更早；需 4.29.0 之後的下一版）時整個省略（`undefined`）。
   * 與上方 `error_code`（SDK 公開穩定字串）是兩個不同的鍵，`error_code` 的值不變。
   * native bridge 對事件 params 整包泛型透傳，bridge 的原生 pin 升版後此鍵自動到達 JS。
   */
  backend_error_code?: string;
}

export type LBSdkConfigRefreshedSource = 'background_refresh' | 'refresh';

export interface LBSdkConfigRefreshedParams {
  source: LBSdkConfigRefreshedSource;
  /**
   * Snapshot of `sdkConfig` immediately before the refresh. `null` only in
   * the (currently unreachable) edge case where refresh is dispatched
   * without a prior cached value — kept nullable for spec-schema symmetry.
   */
  previous: SDKConfig | null;
  /** Snapshot of `sdkConfig` after the refresh — the new value. */
  current: SDKConfig;
}
