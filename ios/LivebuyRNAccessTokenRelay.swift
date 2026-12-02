import Foundation
import LivebuySDK

// MARK: - Access-token relay (sdk-access-token-rn-core)
//
// The native SDK asks for an access token through an `async` provider, but the host's
// provider is a JS function and RN's native↔JS bridge is fire-and-forget. So each native
// request gets a generated `requestId`, is sent to JS as an `LBAccessTokenRequest` event,
// and waits until JS answers through `resolveAccessToken` / `rejectAccessToken`, or until
// `timeout` (15 s) passes. Re-configuring fails every request still waiting.

enum LivebuyRNAccessTokenRelayError: LocalizedError {
    case timeout
    case rejected(String)
    case superseded
    case invalidToken

    var errorDescription: String? {
        switch self {
        case .timeout: return "access token provider did not answer within 15 s"
        case .rejected(let message): return "access token provider failed: \(message)"
        case .superseded: return "access token request superseded by a new configure()"
        case .invalidToken: return "access token provider returned an empty token"
        }
    }
}

final class LivebuyRNAccessTokenRelay: @unchecked Sendable {

    static let timeout: TimeInterval = 15

    private let lock = NSLock()
    private var pending: [String: CheckedContinuation<LBAccessToken, Error>] = [:]
    private let timeoutInterval: TimeInterval

    init(timeout: TimeInterval = LivebuyRNAccessTokenRelay.timeout) {
        self.timeoutInterval = timeout
    }

    /// The JS event body for one native token request.
    static func eventBody(requestId: String, request: LBAccessTokenRequest) -> [String: Any] {
        return [
            "requestId": requestId,
            "shopId": request.shopId,
            "memberId": request.memberId ?? NSNull(),
            "memberName": request.memberName ?? NSNull(),
            "reason": request.reason.rawValue,
        ]
    }

    /// Sends `request` to JS through `emit` and waits for the JS answer.
    func request(_ request: LBAccessTokenRequest,
                 emit: @escaping ([String: Any]) -> Void) async throws -> LBAccessToken {
        let requestId = UUID().uuidString
        return try await withCheckedThrowingContinuation { continuation in
            lock.lock()
            pending[requestId] = continuation
            lock.unlock()
            DispatchQueue.global().asyncAfter(deadline: .now() + timeoutInterval) { [weak self] in
                self?.finish(requestId, .failure(LivebuyRNAccessTokenRelayError.timeout))
            }
            emit(Self.eventBody(requestId: requestId, request: request))
        }
    }

    func resolve(requestId: String, token: String, expiresAt: Double) {
        // Range-check before Int(): an out-of-range Double traps instead of failing.
        guard !token.isEmpty, expiresAt.isFinite, expiresAt >= 0, expiresAt < Double(Int.max) else {
            finish(requestId, .failure(LivebuyRNAccessTokenRelayError.invalidToken))
            return
        }
        finish(requestId, .success(LBAccessToken(token: token, expiresAtUnixSeconds: Int(expiresAt))))
    }

    func reject(requestId: String, message: String) {
        finish(requestId, .failure(LivebuyRNAccessTokenRelayError.rejected(message)))
    }

    /// Fails every request still waiting (called on re-configure).
    func failAll() {
        lock.lock()
        let waiting = pending
        pending.removeAll()
        lock.unlock()
        for continuation in waiting.values {
            continuation.resume(throwing: LivebuyRNAccessTokenRelayError.superseded)
        }
    }

    var pendingCount: Int {
        lock.lock(); defer { lock.unlock() }
        return pending.count
    }

    /// Resumes and forgets `requestId` once; later answers for it are ignored.
    private func finish(_ requestId: String, _ result: Result<LBAccessToken, Error>) {
        lock.lock()
        let continuation = pending.removeValue(forKey: requestId)
        lock.unlock()
        continuation?.resume(with: result)
    }
}
