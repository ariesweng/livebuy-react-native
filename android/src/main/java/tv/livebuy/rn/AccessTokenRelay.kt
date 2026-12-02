package tv.livebuy.rn

import java.util.concurrent.ConcurrentHashMap

// MARK: - Access-token relay helpers (sdk-access-token-rn-core)
//
// The native SDK asks for an access token through a `suspend` provider, but the host's
// provider is a JS function and RN's native↔JS bridge is fire-and-forget. So
// LivebuyRNModule gives each native request a `requestId`, sends it to JS as an
// `LBAccessTokenRequest` event and waits (15 s limit) for `resolveAccessToken` /
// `rejectAccessToken`. This file holds the import-free parts so the pure-JVM test
// project (../jvm-test) can run them: the waiting-request table and the wire mapping.

/** Thrown to the native SDK when the JS provider fails, times out or is superseded. */
internal class AccessTokenRelayException(message: String) : Exception(message)

internal object AccessTokenWire {
    const val TIMEOUT_MS = 15_000L
    const val EVENT_NAME = "LBAccessTokenRequest"

    /** Native `LBAccessTokenRequest.Reason` name → wire string shared with iOS / JS. */
    fun reasonWire(reasonName: String): String = when (reasonName) {
        "INITIAL" -> "initial"
        "EXPIRING" -> "expiring"
        "REJECTED" -> "rejected"
        "USER_CHANGED" -> "userChanged"
        else -> reasonName.lowercase()
    }

    /** Whether a JS answer can become a token: non-empty token and a finite expiry. */
    fun isUsable(token: String, expiresAt: Double): Boolean = token.isNotEmpty() && expiresAt.isFinite()
}

/**
 * Requests waiting for the JS provider, keyed by `requestId`. Each entry completes at
 * most once: the first of resolve / reject / timeout / [failAll] wins, later answers
 * for the same id are ignored.
 */
internal class AccessTokenPendingTable<T> {
    private val pending = ConcurrentHashMap<String, (Result<T>) -> Unit>()

    val size: Int get() = pending.size

    fun register(requestId: String, complete: (Result<T>) -> Unit) {
        pending[requestId] = complete
    }

    /** Completes and forgets [requestId]; returns false when it is no longer waiting. */
    fun complete(requestId: String, result: Result<T>): Boolean {
        val complete = pending.remove(requestId) ?: return false
        complete(result)
        return true
    }

    fun remove(requestId: String) {
        pending.remove(requestId)
    }

    /** Fails every request still waiting (called on re-configure). */
    fun failAll(error: Throwable) {
        for (id in pending.keys.toList()) complete(id, Result.failure(error))
    }
}
