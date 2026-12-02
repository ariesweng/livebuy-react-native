// sdk-access-token-rn-core — JS side of the access-token relay.
//
// In access-token mode the native SDK asks for a token through its provider. The RN bridge
// turns each ask into an `LBAccessTokenRequest` event carrying a `requestId`; this module
// calls the host's JS provider and answers through `resolveAccessToken` /
// `rejectAccessToken`. Native waits at most 15 s and fails requests still waiting when
// `configure()` runs again.

export const ACCESS_TOKEN_REQUEST_EVENT = 'LBAccessTokenRequest';

/** Why the SDK needs a token. Same strings as the native `LBAccessTokenRequest.Reason`. */
export type LBAccessTokenRequestReason = 'initial' | 'expiring' | 'rejected' | 'userChanged';

export interface LBAccessTokenRequest {
  shopId: string;
  /** Member to bind the token to; `null` = guest token. */
  memberId: string | null;
  memberName: string | null;
  reason: LBAccessTokenRequestReason;
}

export interface LBAccessTokenResult {
  /** The token from `POST /api/v1/open/sdk/token` (`data.token`). */
  token: string;
  /** Expiry as Unix seconds (`data.expires_at`). */
  expiresAt: number;
}

/**
 * Host-supplied function that gets a token, normally from the host's own server (which
 * calls the Livebuy Open API). The SDK calls it, caches the result and refreshes it.
 */
export type LBAccessTokenProvider = (request: LBAccessTokenRequest) => Promise<LBAccessTokenResult>;

export interface AccessTokenRelayBridge {
  resolveAccessToken(requestId: string, token: string, expiresAt: number): void;
  rejectAccessToken(requestId: string, message: string): void;
}

export interface AccessTokenRelayEmitter {
  addListener(event: string, handler: (payload: unknown) => void): { remove(): void };
}

const REASONS: readonly LBAccessTokenRequestReason[] = ['initial', 'expiring', 'rejected', 'userChanged'];

/** Pure: the native event payload → `{ requestId, request }`, or `null` when unusable. */
export function parseAccessTokenRequest(
  raw: unknown,
): { requestId: string; request: LBAccessTokenRequest } | null {
  if (!raw || typeof raw !== 'object') return null;
  const event = raw as Record<string, unknown>;
  if (typeof event.requestId !== 'string' || event.requestId === '') return null;
  const reason = REASONS.includes(event.reason as LBAccessTokenRequestReason)
    ? (event.reason as LBAccessTokenRequestReason)
    : 'initial';
  return {
    requestId: event.requestId,
    request: {
      shopId: typeof event.shopId === 'string' ? event.shopId : '',
      memberId: typeof event.memberId === 'string' ? event.memberId : null,
      memberName: typeof event.memberName === 'string' ? event.memberName : null,
      reason,
    },
  };
}

/** Pure: whether a provider result can be handed to native. */
export function isUsableAccessToken(result: unknown): result is LBAccessTokenResult {
  if (!result || typeof result !== 'object') return false;
  const r = result as Record<string, unknown>;
  return typeof r.token === 'string' && r.token !== '' &&
    typeof r.expiresAt === 'number' && Number.isFinite(r.expiresAt);
}

/** Calls the provider for one native request and answers native. Never throws. */
export async function answerAccessTokenRequest(
  raw: unknown,
  provider: LBAccessTokenProvider,
  bridge: AccessTokenRelayBridge,
): Promise<void> {
  const parsed = parseAccessTokenRequest(raw);
  if (!parsed) return;
  const { requestId, request } = parsed;
  let result: unknown;
  try {
    result = await provider(request);
  } catch (error) {
    bridge.rejectAccessToken(requestId, error instanceof Error ? error.message : String(error));
    return;
  }
  if (!isUsableAccessToken(result)) {
    bridge.rejectAccessToken(requestId, 'accessTokenProvider must resolve { token: non-empty string, expiresAt: Unix seconds }');
    return;
  }
  bridge.resolveAccessToken(requestId, result.token, result.expiresAt);
}

let subscription: { remove(): void } | null = null;

/**
 * Replaces the active relay: removes the previous listener, then (when `provider` is given)
 * answers every `LBAccessTokenRequest` with it. Called by every `configure()`.
 */
export function installAccessTokenRelay(
  emitter: AccessTokenRelayEmitter,
  bridge: AccessTokenRelayBridge,
  provider: LBAccessTokenProvider | null,
): void {
  subscription?.remove();
  subscription = null;
  if (!provider) return;
  subscription = emitter.addListener(ACCESS_TOKEN_REQUEST_EVENT, (raw) => {
    void answerAccessTokenRequest(raw, provider, bridge);
  });
}
