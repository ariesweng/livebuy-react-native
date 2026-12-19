import Foundation
import React
import SafariServices
import UIKit
import LivebuySDK

// MARK: - LivebuyRNBridge — RCTEventEmitter module

@objc(LivebuyRNBridge)
final class LivebuyRNBridge: RCTEventEmitter {

    // Weak prevents a retain cycle: RCT bridge holds a strong ref to this module, so self must not hold back.
    @objc static weak var shared: LivebuyRNBridge?

    // sdk-access-token-rn-core: native token requests waiting for the JS provider.
    private let accessTokenRelay = LivebuyRNAccessTokenRelay()

    // MARK: - Cart callback pool (Task 4.2 / 4.4)
    //
    // RN's native↔JS bridge is fire-and-forget — there's no way to await a JS return value from native.
    // So cart events get a generated callbackId; JS replies via `resolveCartRequest:`.
    private struct PoolEntry {
        let callback: LBCartResultCallback
        let timer: DispatchSourceTimer
    }
    private var cartCallbackPool: [String: PoolEntry] = [:]
    private var poolOrder: [String] = []
    private let poolQueue = DispatchQueue(label: "tv.livebuy.rn.cartpool")

    fileprivate static let maxPoolSize = 100
    fileprivate static let callbackTtl: DispatchTimeInterval = .seconds(5)
    fileprivate static let syncInterceptorEvents: Set<String> = [
        LBEvent.authRequired,
        LBEvent.productClick,
        LBEvent.infoCustomerService,
        LBEvent.videoShareRequest,
        // rn-sync-interceptor-events-parity: mirror the native EventTypeRegistry (9 events).
        LBEvent.dismissRequest,
        LBEvent.serviceLinkRequest,
        LBEvent.guestNameEditRequest,
        LBEvent.eventJoinIntent,
        LBEvent.awardClaimIntent,
    ]

    override init() {
        super.init()
        LivebuyRNBridge.shared = self
    }

    override func supportedEvents() -> [String]! {
        return [
            "LBPlayerStateChange", "LBProductTap", "LBPollReceived", "LBError",
            "onSdkEvent", "LBMetric",
            // widget-bridge-color-core (HAND-ALIGNED — file does not compile here).
            // Carousel/grid widget web-embed colors (snake_case payload).
            "LBWidgetResponse",
            // upcoming-intro-core-rn (HAND-ALIGNED — file does not compile here).
            // Player channel-info projection for the upcoming chrome data source
            // (snake_case payload `{ publish_at, cover, start, live_status, title }`).
            "LBPlayerChannelInfo",
            // fix-rn-bridge-unregistered-events: rn-vod-playback-progress-core's
            // `sendEvent(withName: "LBPlaybackProgressChange", ...)` (below) and
            // fix-rn-replay-chat-progressive-reveal-core's
            // `sendEvent(withName: "LBReplayChatRevealed", ...)` were both added without
            // a matching entry here — RCTEventEmitter hard-crashes (redbox) the FIRST
            // time either actually fires, since an unregistered event name is a hard
            // error, not a silent no-op. Discovered while manually verifying the app-root
            // player mount (rn-sample-carousel-mall-feature-parity's own verification —
            // unrelated to that change's own code, a pre-existing bridge-registration gap).
            "LBPlaybackProgressChange",
            "LBReplayChatRevealed",
            // sdk-access-token-rn-core: native → JS access-token request (answered through
            // resolveAccessToken / rejectAccessToken).
            "LBAccessTokenRequest",
        ]
    }

    override static func requiresMainQueueSetup() -> Bool { return true }

    // MARK: - Module methods (called from JS)

    @objc func configure(
        // rn-ios-bridge-arg-types-core: `String`, matching the `.m` `NSString *` declaration and
        // what JS actually sends (`String(options.apiKey)`).
        _ apiKey: String, secret: String, shopId: String, lang: String?,
        displayName: String?, avatarUrl: String?, externalUserId: String?,
        autoPipOnIntercept: Bool,
        apiVersion: NSNumber, configFetchTimeoutMs: NSNumber,
        enableConversionAttribution: Bool,
        // power-profile-adaptation (第 5 支 parity): opt-out, default true — 12th positional arg
        // from JS, forwarded to Livebuy.configure(...enablePowerProfileAdaptation:). Native owns adaptation.
        enablePowerProfileAdaptation: Bool,
        // sdk-stat-reporting (rn-stat-reporting-core): opt-in, default false — 13th positional arg
        // from JS, forwarded to Livebuy.configure(...enableStatReporting:). Native owns all /stat sending.
        enableStatReporting: Bool,
        // sdk-stat-endpoint-environment-selection-core (rn-stat-environment-forward-core)
        // + sdk-data-api-environment-selection-core: SDK-wide environment wire string,
        // default "production" — 14th positional arg from JS. Mapped to the native
        // LBEnvironment (unknown / anything but "develop" → .production) and forwarded to
        // Livebuy.configure(...environment:); native selects BOTH the data API base URL and
        // the /stat endpoint. RN never resolves a URL itself.
        environment: String,
        // vod-end-loop-rn-core: VOD / 回放 natural-end behavior wire string, default "loop" —
        // 15th positional arg from JS. Mapped via `vodEndBehaviorFromWire` ("advance" → .advance,
        // anything else → .loop) and forwarded to Livebuy.configure(...vodEndBehavior:)
        // (iOS SDK 4.28.0+). The native player performs the loop / advance.
        vodEndBehavior: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        // rn-configure-external-user-id-parity: include externalUserId so configure-time member-id
        // binding reaches parity with iOS/Android/Flutter (mirrors setUser). Gate widened so a user
        // carrying ONLY an externalUserId still constructs an LBUser.
        let user: LBUser? = (displayName != nil || avatarUrl != nil || externalUserId != nil)
            ? LBUser(displayName: displayName ?? "", avatarUrl: avatarUrl, externalUserId: externalUserId)
            : nil
        // rn-stat-environment-forward-core: map the JS wire string → native LBEnvironment.
        // Unknown / anything but "develop" falls back to .production (source-compatible safe default).
        let env: LBEnvironment = (environment == "develop") ? .develop : .production
        let vodEnd = LivebuyRNBridge.vodEndBehaviorFromWire(vodEndBehavior)
        // sdk-access-token-rn-core: switching back to HMAC ends any token request still waiting.
        accessTokenRelay.failAll()
        Task {
            do {
                try await Livebuy.configure(
                    // apiKey: String on all four platforms, RN bridge included — JS sends
                    // `String(options.apiKey)`, so it is passed straight through.
                    apiKey: apiKey, secret: secret, shopId: shopId, lang: lang,
                    user: user, autoPipOnIntercept: autoPipOnIntercept,
                    apiVersion: apiVersion.intValue,
                    configFetchTimeoutMs: configFetchTimeoutMs.intValue,
                    enableConversionAttribution: enableConversionAttribution,
                    enablePowerProfileAdaptation: enablePowerProfileAdaptation,
                    enableStatReporting: enableStatReporting,
                    environment: env,
                    vodEndBehavior: vodEnd
                )
                resolve(nil)
            } catch LBSDKError.notConfigured {
                reject("NOT_CONFIGURED", "HMAC / apiKey rejected by server", nil)
            } catch {
                reject("CONFIGURE_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    /// Access-token mode (sdk-access-token-rn-core): same arguments as `configure` minus
    /// apiKey / secret, plus `memberId` / `memberName` for a user already logged in at app
    /// start. The native provider relays each token request to JS (`LBAccessTokenRequest`
    /// event) and waits for `resolveAccessToken` / `rejectAccessToken` (15 s limit).
    @objc func configureWithAccessToken(
        _ shopId: String, memberId: String?, memberName: String?, lang: String?,
        displayName: String?, avatarUrl: String?, externalUserId: String?,
        autoPipOnIntercept: Bool,
        apiVersion: NSNumber, configFetchTimeoutMs: NSNumber,
        enableConversionAttribution: Bool,
        enablePowerProfileAdaptation: Bool,
        enableStatReporting: Bool,
        environment: String,
        vodEndBehavior: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let user: LBUser? = (displayName != nil || avatarUrl != nil || externalUserId != nil)
            ? LBUser(displayName: displayName ?? "", avatarUrl: avatarUrl, externalUserId: externalUserId)
            : nil
        let env: LBEnvironment = (environment == "develop") ? .develop : .production
        let vodEnd = LivebuyRNBridge.vodEndBehaviorFromWire(vodEndBehavior)
        let relay = accessTokenRelay
        relay.failAll()
        let provider: LBAccessTokenProvider = { [weak self] request in
            try await relay.request(request) { body in
                self?.sendEvent(withName: "LBAccessTokenRequest", body: body)
            }
        }
        Task {
            do {
                try await Livebuy.configure(
                    accessTokenProvider: provider, shopId: shopId,
                    memberId: memberId, memberName: memberName, lang: lang,
                    user: user, autoPipOnIntercept: autoPipOnIntercept,
                    apiVersion: apiVersion.intValue,
                    configFetchTimeoutMs: configFetchTimeoutMs.intValue,
                    enableConversionAttribution: enableConversionAttribution,
                    enablePowerProfileAdaptation: enablePowerProfileAdaptation,
                    enableStatReporting: enableStatReporting,
                    environment: env,
                    vodEndBehavior: vodEnd
                )
                resolve(nil)
            } catch LBSDKError.notConfigured {
                reject("NOT_CONFIGURED", "access token rejected by server", nil)
            } catch {
                reject("CONFIGURE_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    @objc func resolveAccessToken(_ requestId: String, token: String, expiresAt: NSNumber) {
        accessTokenRelay.resolve(requestId: requestId, token: token, expiresAt: expiresAt.doubleValue)
    }

    @objc func rejectAccessToken(_ requestId: String, message: String) {
        accessTokenRelay.reject(requestId: requestId, message: message)
    }

    /// vod-end-loop-rn-core — pure JS wire string → native `LBVodEndBehavior` mapping.
    /// Only the exact string "advance" selects `.advance`; anything else (incl. "loop" or an
    /// unknown value) falls back to the `.loop` default — same fallback as the JS-side
    /// `resolveVodEndBehavior` and the Android bridge's `VodEndBehaviorWire`.
    static func vodEndBehaviorFromWire(_ wire: String?) -> LBVodEndBehavior {
        return wire == "advance" ? .advance : .loop
    }

    // MARK: - Conversion attribution bridge (conversion-attribution-context-rn)

    @objc func captureAdClick(_ url: String) {
        guard let parsed = URL(string: url) else { return }
        Livebuy.captureAdClick(url: parsed)
    }

    @objc func setFbclid(_ fbclid: String) {
        Livebuy.setFbclid(fbclid)
    }

    @objc func setReferer(_ referer: String?) {
        Livebuy.setReferer(referer)
    }

    @objc func clearAttributionContext() {
        Livebuy.clearAttributionContext()
    }

    // MARK: - Stat reporting bridge (sdk-stat-reporting, rn-stat-reporting-core)

    // Erase persisted `/stat` state (video_people per-day dedupe + in-memory retention)
    // for a host privacy / erasure request. Native owns all /stat state; mirrors
    // clearAttributionContext.
    @objc func clearStatContext() {
        Livebuy.clearStatContext()
    }

    // MARK: - Resume after intercept (resume-after-intercept-rn-core)

    // Restore the player most recently sent into auto-PiP (or paused by its fallback) by an
    // intercepted PRODUCT_CLICK / AUTH_REQUIRED / INFO_CUSTOMER_SERVICE. The RN bridge always
    // reports those sync interceptors as handled (JS cannot answer synchronously), so a host that
    // opts into `autoPipOnIntercept: true` calls this when it returns to the player. Runs on the
    // main thread and resolves after the native call, so the promise settles once the action ran.
    @objc func resumeAfterIntercept(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async {
            Livebuy.resumeAfterIntercept()
            resolve(nil)
        }
    }

    @objc func currentFbc(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        resolve(Livebuy.currentFbc())
    }

    @objc func currentFbp(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        resolve(Livebuy.currentFbp())
    }

    // MARK: - Power profile (power-profile-adaptation, 第 5 支 parity)

    // Read the current thermal power-profile tier. Resolves the native wire name
    // (`full` / `reduced` / `conservative` / `survival`); never null (native getter
    // returns `.full` when adaptation is disabled / dormant). Mirrors currentFbp.
    @objc func currentPowerProfile(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        resolve(Livebuy.currentPowerProfile.wireName)
    }

    @objc func isLoggedIn(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        resolve(Livebuy.isLoggedIn)
    }

    // MARK: - boundMemberId (bind-session-transition-idempotent-rn-core)

    @objc func boundMemberId(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        resolve(Livebuy.boundMemberId)
    }

    // MARK: - activeEvents accessor (active-event-accessor-rn-core)
    //
    // View-scoped Promise accessor: read-only snapshot of the current in-progress
    // live events for the player addressed by `reactTag`. Unlike the fire-and-forget
    // simulate*/command paths (dispatchViewManagerCommand → ViewManager), an accessor
    // needs a return value, so it is a Promise-returning module method keyed by
    // reactTag. Resolves the wrapped VC's `activeEvents()` snapshot serialized to the
    // wire shape below; view gone / wrong type → resolve `[]`. Mirrors the ViewManager's
    // `withView` bridge.uiManager lookup (UIKit view access must run on the main thread).
    @objc func activeEvents(
        _ reactTag: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async {
            guard let view = self.bridge?.uiManager?.view(forReactTag: reactTag) as? LivebuyPlayerRNView else {
                resolve([])
                return
            }
            resolve(view.activeEvents().map { LivebuyRNBridge.activeEventBody($0) })
        }
    }

    // MARK: - isMuted accessor (mute-preference-persist-across-session-rn-core)
    //
    // View-scoped Promise accessor: current actual mute state of the player
    // addressed by `reactTag`, mirroring iOS/Android core's public read-only
    // `isMuted` getter (mute-preference-persist-across-session-{ios,android}-core).
    // Lets host/template code query the REAL current state at Player attach time
    // to seed its own mute icon, instead of hardcoding an unmuted default — closing
    // the gap the core-side getters exist to fix but this bridge did not yet expose.
    // Same shape as `activeEvents` above (READ, not WRITE): view gone / wrong type /
    // no core player created yet (load() not called) all resolve `false` — a
    // truthful "nothing indicates it is muted" rather than reject, since there is
    // nothing actionable a caller could do differently on any of those three cases.
    @objc func isMuted(
        _ reactTag: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async {
            guard let view = self.bridge?.uiManager?.view(forReactTag: reactTag) as? LivebuyPlayerRNView else {
                resolve(false)
                return
            }
            resolve(view.isMuted())
        }
    }

    // MARK: - setGuestNicknameVerified bridge (guest-nickname-checkname-on-set-rn
    //         + guest-nickname-verified-fails-loudly-rn)
    //
    // Promise-returning parity of core's `LivebuyPlayerViewController.setGuestNicknameVerified(_:)`
    // (guest-nickname-checkname-on-set-core). Unlike the existing fire-and-forget
    // `setGuestNickname` (module method below, unverified — calls `Livebuy.setGuestNickname`
    // directly, no player context, no validation), this is a View-scoped Promise accessor
    // keyed by reactTag (same shape as `activeEvents` above) because the caller needs a
    // differentiated result: success / taken / never-sent / other error.
    //
    // guest-nickname-verified-fails-loudly-rn: RESOLVE ⟺ THE NICKNAME WAS COMMITTED.
    // Every path that did not complete the commit rejects — there is deliberately no
    // path that resolves without having persisted + broadcast, because resolve is the
    // caller's ONLY success signal (the turnkey container dismisses the nickname modal,
    // opens the composer and completes a pending「加入活動」join on it).
    //
    // Four reject codes:
    //   • "guestNameTaken" reuses the EXACT wire spelling already used for this
    //     identical underlying core error on the existing `LBError` chat-error EVENT
    //     channel (`emitError`'s `case .guestNameTaken: body = ["type": "guestNameTaken"]`)
    //     — same error, different transport.
    //   • "nicknameSetPreconditionFailed" mirrors core's `LBError.nicknameSetPreconditionFailed`
    //     (blank name / no video loaded — checkName was NEVER SENT) and ALSO covers the
    //     two bridging cases core cannot see: the reactTag resolves to no view / a wrong
    //     type, and the resolved view has no `playerVC` yet. ONE code for all of them:
    //     the caller's REMEDY is identical (nothing sent, no server ruling, nothing
    //     committed, and retrying blind will not help). NOT because every one of those
    //     conditions is observable by the caller — `playerVC` is private and built
    //     lazily in `load()`, and an unresolvable reactTag is a pure native-side race.
    //     Which one it was goes in the MESSAGE (free text, not contract).
    //   • "NOT_CONFIGURED" mirrors core's `LBSDKError.notConfigured`, reusing the
    //     spelling this file ALREADY uses for that same error on five other Promise
    //     methods (configure / getSdkConfig / refreshConfig / fetchLatestLive /
    //     fetchWidget) — deliberately NOT a new lowerCamel synonym for an error that
    //     already has one authoritative wire string here.
    //   • "LB_ERROR" is this file's existing dominant fallback reject code (login /
    //     bindSession / reportCartTrack / setAwaitGoods / …) for anything else.
    //
    // View not found → REJECT (it used to `resolve(nil)`). This deliberately does NOT
    // mirror `activeEvents`'s `resolve([])` fallback any more: `activeEvents` is a READ,
    // where an empty snapshot is a truthful answer, whereas setting a nickname is a
    // WRITE — a write that did not happen must not be reported as success. Do not
    // "restore consistency" by making them the same shape again.
    @objc func setGuestNicknameVerified(
        _ reactTag: NSNumber,
        name: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async {
            guard let view = self.bridge?.uiManager?.view(forReactTag: reactTag) as? LivebuyPlayerRNView else {
                reject("nicknameSetPreconditionFailed",
                       "setGuestNicknameVerified: the reactTag does not resolve to a mounted Livebuy player view — nothing was submitted.",
                       nil)
                return
            }
            Task {
                do {
                    try await view.setGuestNicknameVerified(name)
                    resolve(nil)
                } catch LBError.guestNameTaken {
                    // rn-bridge-forward-backend-error-code-and-replay-raw-core: the code is keyed by
                    // the error value, so reading it off `.guestNameTaken` here is the caught error's code.
                    reject("guestNameTaken", "Nickname is already taken",
                           Self.rejectionError(nil, backendErrorCode: LBError.guestNameTaken.backendErrorCode))
                } catch LBError.nicknameSetPreconditionFailed {
                    reject("nicknameSetPreconditionFailed",
                           "setGuestNicknameVerified: a precondition was not met (blank name, or no video loaded yet) — checkName was never sent.",
                           nil)
                } catch LBSDKError.notConfigured {
                    reject("NOT_CONFIGURED", "configure() not yet called", nil)
                } catch {
                    reject("LB_ERROR", error.localizedDescription, Self.rejectionError(error))
                }
            }
        }
    }

    /// Serialize an `LBActiveEvent` to the RN bridge wire dict — EQUIVALENT to the SDK's
    /// internal `LivebuyPlayerViewController.activeEventParams(_:)` (that helper is `internal`,
    /// so it is not reachable from this separate bridge module). `keyword` is OMITTED when nil
    /// or empty (「無可參加 keyword」); `stayTime` is EXCLUDED (turnkey internal dwell gate, not
    /// host UI info). `award` reuses the `{type,name,code}` winner-award structure.
    private static func activeEventBody(_ event: LBActiveEvent) -> [String: Any] {
        var body: [String: Any] = [
            "id": event.id,
            "title": event.title,
            "duration": event.duration,
            "surplus": event.surplus,
            "award": event.award.map { ["type": $0.type, "name": $0.name, "code": $0.code] },
        ]
        if let keyword = event.keyword, !keyword.isEmpty { body["keyword"] = keyword }
        return body
    }

    // MARK: - sdk-config bridge (add-sdk-config-transport, task 3.2)

    @objc func getSdkConfig(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        do {
            let config = try Livebuy.sdkConfig()
            resolve(config.toEventDict())
        } catch LBSDKError.notConfigured {
            reject("NOT_CONFIGURED", "configure() not yet called", nil)
        } catch {
            reject("GET_CONFIG_ERROR", error.localizedDescription, Self.rejectionError(error))
        }
    }

    @objc func refreshConfig(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Task {
            do {
                try await Livebuy.refreshConfig()
                resolve(nil)
            } catch LBSDKError.notConfigured {
                reject("NOT_CONFIGURED", "configure() not yet called", nil)
            } catch {
                reject("REFRESH_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    @objc func registerListener() {
        Livebuy.setEventListener(BridgeListener.shared)
    }

    @objc func unregisterListener() {
        Livebuy.setEventListener(nil)
    }

    // MARK: - In-app browser (fix-ui-template-default-parity-core)
    //
    // Navigation tool for the template layer (`livebuy-react-native-ui`). Presents an
    // SFSafariViewController over the top-most VC so the user stays in-app (the live
    // keeps playing behind it; the user can swipe back). Headless contract: SDK core
    // MUST NOT call this itself — only the UI template does, and only when the host
    // has not intercepted `productTap`. Empty / malformed URLs are a safe no-op.
    @objc func openInAppBrowser(_ url: String) {
        // URL(string:) returns nil for empty / malformed input — safe no-op (spec rn-inapp-browser).
        guard let parsed = URL(string: url) else { return }
        // SFSafariViewController raises NSInvalidArgumentException (not catchable from
        // Swift → host crash) for any scheme other than http / https, so non-web or host-less
        // URLs are a safe no-op too (rn-open-in-app-browser-scheme-guard-core).
        guard LivebuyRNBridge.isInAppBrowsableURL(parsed) else { return }
        DispatchQueue.main.async {
            guard let presenter = LivebuyRNBridge.topMostViewController() else { return }
            presenter.present(SFSafariViewController(url: parsed), animated: true)
        }
    }

    /// True only for http / https URLs (scheme case-insensitive) with a non-empty host — the
    /// URLs `SFSafariViewController` accepts. Same rule as the Android bridge's
    /// `InAppBrowserUrlPolicy` and the JS wrapper's `isInAppBrowsableUrl`.
    static func isInAppBrowsableURL(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
            return false
        }
        guard let host = url.host, !host.isEmpty else { return false }
        return true
    }

    /// Walks from the key window's root VC down the presentation chain to the VC that
    /// should present the in-app browser. Returns nil when there is no key window.
    private static func topMostViewController() -> UIViewController? {
        let keyWindow = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first { $0.isKeyWindow }
        var top = keyWindow?.rootViewController
        while let presented = top?.presentedViewController {
            top = presented
        }
        return top
    }

    @objc func clearUser() {
        Livebuy.clearUser()
    }

    @objc func setUser(_ map: NSDictionary) {
        guard let displayName = map["displayName"] as? String else { return }
        let avatarUrl = map["avatarUrl"] as? String
        let externalUserId = map["externalUserId"] as? String
        Livebuy.setUser(LBUser(displayName: displayName, avatarUrl: avatarUrl, externalUserId: externalUserId))
    }

    // Set the GUEST's 留言暱稱 WITHOUT logging in (guest-nickname capability; parity native iOS).
    @objc func setGuestNickname(_ name: String) {
        Livebuy.setGuestNickname(name)
    }

    @objc func setLanguage(_ lang: String) {
        Livebuy.setLanguage(lang)
    }

    // MARK: - currentLanguage accessor (i18n-language-source-rn-core)
    //
    // Resolves core `Livebuy.currentLanguage` (i18n-language-source-ios-core): always one
    // of zh-TW / zh-CN / en / ms-MY / id-ID / th-TH, safe before configure (never throws). Needs a
    // native LivebuySDK that ships `currentLanguage` (the pin is bumped at release).
    @objc func getLanguage(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        resolve(Livebuy.currentLanguage)
    }

    @objc func notifyCheckoutCompleted(
        _ orderId: String, sdkTrackCodes: [String], items: [NSDictionary]?
    ) {
        let mapped: [LBCheckoutItem]? = items?.compactMap { dict in
            guard let pid = dict["productId"] as? String else { return nil }
            let qty = (dict["quantity"] as? Int) ?? 1
            let priceNumber: NSDecimalNumber? = (dict["price"] as? NSNumber).map {
                NSDecimalNumber(decimal: $0.decimalValue)
            }
            let currency = dict["currency"] as? String
            return LBCheckoutItem(productId: pid, quantity: qty, price: priceNumber, currency: currency)
        }
        Livebuy.notifyCheckoutCompleted(orderId: orderId, sdkTrackCodes: sdkTrackCodes, items: mapped)
    }

    @objc func flushPendingEvents(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Task {
            do {
                let result = try await Livebuy.flushPendingEvents()
                resolve([
                    "status": result.status,
                    "uploadedCount": result.uploadedCount,
                    "remainingCount": result.remainingCount,
                    "elapsedMs": result.elapsedMs,
                ])
            } catch {
                reject("FLUSH_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    // MARK: - fetchLatestLive

    @objc func fetchLatestLive(
        _ id: String, ty: String?,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Task {
            do {
                // `ty` is optional — when JS omits it (nil here), core sends no `ty`.
                if let item = try await Livebuy.fetchLatestLive(id: id, ty: ty) {
                    resolve(Self.serializeVideoItem(item))
                } else {
                    resolve(nil)
                }
            } catch LBSDKError.notConfigured {
                reject("NOT_CONFIGURED", "configure() not yet called", nil)
            } catch {
                reject("FETCH_LATEST_LIVE_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    // MARK: - fetchWidget (fetch-widget-content)

    /// Headless one-shot `POST /sdk/widget` fetch for the RN drop-in widget
    /// container. Flattens the core `LBWidgetResponse` into a snake_case map whose
    /// keys match `react-native-ui` `decodeWidgetSnapshot` (`videos` /
    /// `current_page` / `last_page`) plus the web-embed colors (`widget_color` /
    /// `widget_bgcolor`, the latter omitted when nil) and the carousel product-card
    /// display mode (`product_card`, likewise omitted when nil). `videos` entries
    /// reuse the shared camelCase `serializeVideoItem`.
    ///
    /// widget-product-card-bridge-rn — `product_card` is RAW PASSTHROUGH of the core
    /// `LBWidgetResponse.productCard` (`String?`, backend domain `below` / `inside` /
    /// `hidden`). The key is OMITTED when core is nil, which JS reads back as
    /// `undefined` and normalizes to `null`. The backend default `"inside"` is
    /// DELIBERATELY NOT substituted here: "the backend sent nothing" (linetv branch)
    /// and "the backend sent inside" are different facts, and flattening them here
    /// makes them indistinguishable for every downstream consumer. Applying a default
    /// is the UI layer's job.
    @objc func fetchWidget(
        _ id: String, page: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Task {
            do {
                let response = try await Livebuy.fetchWidget(id: id, page: page.intValue)
                var map: [String: Any] = [
                    "videos": response.videos.data.map { Self.serializeVideoItem($0) },
                    "current_page": response.videos.currentPage,
                    "last_page": response.videos.lastPage,
                    "widget_color": response.widgetColor,
                ]
                if let bgcolor = response.widgetBgcolor { map["widget_bgcolor"] = bgcolor }
                if let productCard = response.productCard { map["product_card"] = productCard }
                resolve(map)
            } catch LBSDKError.notConfigured {
                reject("NOT_CONFIGURED", "configure() not yet called", nil)
            } catch {
                reject("FETCH_WIDGET_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    /// Serialize an `LBVideoItem` into the camelCase bridge map shared by
    /// `fetchLatestLive` and the `fetchWidget` `videos[]` entries.
    ///
    /// video-linked-goods-core-rn: `goods` (the linked/featured product
    /// preview) follows the same nil-omits-the-key convention as
    /// `sessionName` above — a video with no linked product simply has no
    /// `goods` key in the resulting map (never a `NSNull`/JS `null`).
    private static func serializeVideoItem(_ item: LBVideoItem) -> [String: Any] {
        var map: [String: Any] = [
            "id": item.id,
            "type": item.type,
            "title": item.title,
            "cover": item.cover,
            "preview": item.preview,
            "duration": item.duration,
            "publishAt": item.publishAt,
            "watchNum": item.watchNum,
            "pvNum": item.pvNum,
            "liveStatus": item.liveStatus,
            "pin": item.pin,
            "showPvNum": item.showPvNum,
            "liveurl": item.liveurl,
            "playbackurl": item.playbackurl,
            "previewTime": item.previewTime,
            "showStock": item.showStock,
        ]
        if let sessionName = item.sessionName { map["sessionName"] = sessionName }
        if let goods = item.goods { map["goods"] = Self.serializeFeaturedGood(goods) }
        return map
    }

    /// Serialize an `LBFeaturedGood` (video-linked-goods-core-rn) into the
    /// camelCase nested dict carried under `serializeVideoItem`'s `goods` key.
    private static func serializeFeaturedGood(_ goods: LBFeaturedGood) -> [String: Any] {
        [
            "name": goods.name,
            "pic": goods.pic,
            "price": goods.price,
            "originalPrice": goods.originalPrice,
            "soldOut": goods.soldOut,
            "stock": goods.stock,
            "status": goods.status,
        ]
    }

    // MARK: - login (login-session-token-core)

    @objc func login(
        _ memberId: String, memberName: String?,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Task {
            do {
                try await Livebuy.login(memberId: memberId, memberName: memberName)
                resolve(nil)
            } catch {
                reject("LB_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    // MARK: - bindSession / isLoggedIn (auth-bind-session-ergonomics)

    @objc func bindSession(
        _ memberId: String, memberName: String?, avatarUrl: String?,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Task {
            do {
                try await Livebuy.bindSession(
                    memberId: memberId, memberName: memberName, avatarUrl: avatarUrl)
                resolve(nil)
            } catch {
                reject("LB_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    // MARK: - addToCart (video-addcart-endpoint-core, 路線 B)

    @objc func addToCart(
        _ options: NSDictionary,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard let shopId = options["shopId"] as? String else {
            reject("LB_ERROR", "addToCart requires shopId", nil)
            return
        }
        let goodsId = (options["goodsId"] as? NSNumber)?.intValue
        let num = (options["num"] as? NSNumber)?.intValue
        let specificationId = (options["specificationId"] as? NSNumber)?.intValue
        let ids = (options["ids"] as? [NSNumber])?.map { $0.intValue }
        let live = (options["live"] as? NSNumber)?.intValue
        let isLive = (options["isLive"] as? NSNumber)?.intValue
        let isWidget = (options["isWidget"] as? NSNumber)?.intValue
        let inDomain = (options["inDomain"] as? NSNumber)?.intValue
        let userid = options["userid"] as? String
        let thirdpartyUserId = options["thirdpartyUserId"] as? String
        let buyingId = (options["buyingId"] as? NSNumber)?.intValue
        let eventId = (options["eventId"] as? NSNumber)?.intValue
        let guestName = options["guestName"] as? String
        let dbsc = options["dbsc"] as? String
        let videoId = options["videoId"] as? String
        Task {
            do {
                let result = try await Livebuy.addToCart(
                    shopId: shopId, goodsId: goodsId, num: num,
                    specificationId: specificationId, ids: ids,
                    live: live, isLive: isLive, isWidget: isWidget,
                    inDomain: inDomain, userid: userid,
                    thirdpartyUserId: thirdpartyUserId, buyingId: buyingId,
                    eventId: eventId, guestName: guestName, dbsc: dbsc,
                    videoId: videoId)
                var out: [String: Any] = [
                    "goodsNo": result.goodsNo,
                    "specificationNo": result.specificationNo,
                    "buyNo": result.buyNo,
                ]
                // addcart-track ④ — 回應含 track 時附帶（{mode, level?, fields:[{key,value}]}）；
                // 缺 track → 維持四欄向後相容。鏡像核心 CART_ADD_RESULT 的 track 序列化。
                if let track = result.track {
                    var trackDict: [String: Any] = [
                        "mode": track.mode.rawValue,
                        "fields": track.fields.map { ["key": $0.key, "value": $0.value] },
                    ]
                    if let level = track.level { trackDict["level"] = level }
                    out["track"] = trackDict
                }
                resolve(out)
            } catch LBSDKError.notConfigured {
                // live-bid-parity-align-rn-core: not configured → NOT_CONFIGURED, like every other method.
                reject("NOT_CONFIGURED", "configure() not yet called", nil)
            } catch let lbError as LBError {
                // cart-add-tier2-unify: a 30s 重複加購 dedupe-hit → reject code
                // `cart_add_deduplicated` so JS maps the typed `{ type: 'cartAddDeduplicated' }`
                // (host treats it as「已加入購物車」). serverError code (e.g. 401 for an empty
                // buy_no) → reject with that code so JS branches needs-login vs failure.
                if case .cartAddDeduplicated = lbError {
                    reject("cart_add_deduplicated", "Add-to-cart deduplicated (already added within 30 s).", Self.rejectionError(lbError))
                } else if case .serverError(let code, let message) = lbError {
                    reject(String(code), message, Self.rejectionError(lbError))
                } else {
                    reject("LB_ERROR", lbError.localizedDescription, Self.rejectionError(lbError))
                }
            } catch {
                reject("LB_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    // MARK: - Flash-sale bid (live-bid-rn-core, parity iOS live-bid-ios-core)

    /// 搶購場下標。委派 `Livebuy.placeBid(videoId:goodsId:specificationId:num:)`（原生 core 打
    /// `POST /sdk/video/bid`、派 `BID_PLACE_RESULT`；RN 不自建 HTTP）。`specificationId` 缺 key / NSNull
    /// → `nil`（原生不送 `specification_id`）。Reject code 與 `addToCart` 同一套，供 JS
    /// `toTypedBridgeRejection` 轉 typed `LBError`：在途防重複 → `cart_add_deduplicated`；
    /// `serverError` → 其 inner code（如 `401` 訪客、`500` 業務錯誤）；未 configure → `NOT_CONFIGURED`；
    /// 其他 → `LB_ERROR`。後端 `error_code` 經 `rejectionError` 放進 `userInfo.backendErrorCode`。
    @objc func placeBid(
        _ options: NSDictionary,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard let videoId = options["videoId"] as? String,
              let goodsId = (options["goodsId"] as? NSNumber)?.intValue,
              let num = (options["num"] as? NSNumber)?.intValue else {
            reject("LB_ERROR", "placeBid requires videoId, goodsId and num", nil)
            return
        }
        let specificationId = (options["specificationId"] as? NSNumber)?.intValue
        Task {
            do {
                let result = try await Livebuy.placeBid(
                    videoId: videoId, goodsId: goodsId,
                    specificationId: specificationId, num: num)
                resolve([
                    "buyingId": result.buyingId,
                    "goodsId": result.goodsId,
                    "specificationId": result.specificationId,
                    "num": result.num,
                ])
            } catch LBSDKError.notConfigured {
                reject("NOT_CONFIGURED", "configure() not yet called", nil)
            } catch let lbError as LBError {
                if case .cartAddDeduplicated = lbError {
                    reject("cart_add_deduplicated", "Bid already in flight for this product / spec.", Self.rejectionError(lbError))
                } else if case .serverError(let code, let message) = lbError {
                    reject(String(code), message, Self.rejectionError(lbError))
                } else {
                    reject("LB_ERROR", lbError.localizedDescription, Self.rejectionError(lbError))
                }
            } catch {
                reject("LB_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    /// 得標確認。委派 `Livebuy.confirmBidWin(videoId:buyingIds:[Int])`（`POST /sdk/video/bidconfirm`，
    /// 不派事件）。JS 端已用 `normalizeBuyingIds` 過濾成整數；空陣列 JS 不會呼叫到這裡。Resolve
    /// `[{buyingId, errorCode}]`（`errorCode == nil` → `NSNull`，JS 讀到 `null`），順序同回應。
    /// Reject code 規則同 `placeBid`。
    @objc func confirmBidWin(
        _ videoId: String, buyingIds: [NSNumber],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let ids = buyingIds.map { $0.intValue }
        Task {
            do {
                let items = try await Livebuy.confirmBidWin(videoId: videoId, buyingIds: ids)
                resolve(items.map { item -> [String: Any] in
                    [
                        "buyingId": item.buyingId,
                        "errorCode": item.errorCode.map { $0 as Any } ?? NSNull(),
                    ]
                })
            } catch LBSDKError.notConfigured {
                reject("NOT_CONFIGURED", "configure() not yet called", nil)
            } catch let lbError as LBError {
                if case .serverError(let code, let message) = lbError {
                    reject(String(code), message, Self.rejectionError(lbError))
                } else {
                    reject("LB_ERROR", lbError.localizedDescription, Self.rejectionError(lbError))
                }
            } catch {
                reject("LB_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    // MARK: - Comment moderation (sdk-comment-moderation-rn-core, parity iOS sdk-comment-moderation-ios-core)

    /// 檢舉／封鎖共用的 reject 轉換：未 configure → `NOT_CONFIGURED`；`LBError.serverError` → 其 inner code
    /// 字串（如 `400` 理由超出範圍、`404` 找不到）；其他（含 `.chatRateLimited` 即後端 `rate_limited`）→
    /// `LB_ERROR`。後端 `error_code` 經 `rejectionError` 放進 `userInfo.backendErrorCode`。不新增 reject 類型。
    private static func rejectModeration(
        _ error: Error, _ reject: RCTPromiseRejectBlock
    ) {
        if case LBSDKError.notConfigured = error {
            reject("NOT_CONFIGURED", "configure() not yet called", nil)
        } else if let lbError = error as? LBError, case .serverError(let code, let message) = lbError {
            reject(String(code), message, Self.rejectionError(lbError))
        } else {
            reject("LB_ERROR", error.localizedDescription, Self.rejectionError(error))
        }
    }

    /// 檢舉留言。委派 `Livebuy.reportComment(videoId:commentId:reason:note:)`；`reason` 不在 bridge 檢查
    /// （原生本機檢查 1..5）；`note` 缺 key / NSNull → `nil`。
    @objc func reportComment(
        _ options: NSDictionary,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard let videoId = options["videoId"] as? String,
              let commentId = options["commentId"] as? String,
              let reason = (options["reason"] as? NSNumber)?.intValue else {
            reject("LB_ERROR", "reportComment requires videoId, commentId and reason", nil)
            return
        }
        let note = options["note"] as? String
        Task {
            do {
                try await Livebuy.reportComment(videoId: videoId, commentId: commentId, reason: reason, note: note)
                resolve(nil)
            } catch {
                Self.rejectModeration(error, reject)
            }
        }
    }

    /// 封鎖留言作者。委派 `Livebuy.blockUser(videoId:commentId:)`，resolve `{blockId, authors}`。
    @objc func blockUser(
        _ options: NSDictionary,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard let videoId = options["videoId"] as? String,
              let commentId = options["commentId"] as? String else {
            reject("LB_ERROR", "blockUser requires videoId and commentId", nil)
            return
        }
        Task {
            do {
                let result = try await Livebuy.blockUser(videoId: videoId, commentId: commentId)
                resolve(["blockId": result.blockId, "authors": result.authors])
            } catch {
                Self.rejectModeration(error, reject)
            }
        }
    }

    /// 解除封鎖。委派 `Livebuy.unblockUser(blockId:)`。
    @objc func unblockUser(
        _ blockId: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Task {
            do {
                try await Livebuy.unblockUser(blockId: blockId)
                resolve(nil)
            } catch {
                Self.rejectModeration(error, reject)
            }
        }
    }

    /// 封鎖名單。委派 `Livebuy.fetchBlockedUsers(shopId:)`，resolve `[{blockId, name, time}]`。
    @objc func fetchBlockedUsers(
        _ shopId: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Task {
            do {
                let users = try await Livebuy.fetchBlockedUsers(shopId: shopId)
                resolve(users.map { ["blockId": $0.blockId, "name": $0.name, "time": $0.time] })
            } catch {
                Self.rejectModeration(error, reject)
            }
        }
    }

    // MARK: - 自己的作者鍵（comment-own-author-key-rn-core）

    /// 這個作者鍵是不是自己送出的留言。委派 `Livebuy.isOwnAuthorKey`（純記憶體、同步、尚未 configure → false），
    /// 不 reject。
    @objc func isOwnAuthorKey(
        _ author: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        resolve(Livebuy.isOwnAuthorKey(author))
    }

    // MARK: - 條款同意（moderation-terms-persistence-rn-core）

    /// 條款同意的儲存 key——與 iOS view-model `UserDefaultsModerationTermsStore.key` 逐字相同
    /// （RN 與原生 view-model 讀同一份資料）。裝置層級：不經 SDK 實例、不檢查 configure，`clearUser()` 不清。
    private static let moderationTermsKey = "lb_moderation_terms_accepted"

    /// 讀 `UserDefaults.standard` 的 Bool；沒有已存的值 → `false`。
    @objc func getModerationTermsAccepted(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        resolve(UserDefaults.standard.bool(forKey: Self.moderationTermsKey))
    }

    /// 寫 `UserDefaults.standard` 的 Bool（`UserDefaults.set` 沒有失敗路徑）。
    @objc func setModerationTermsAccepted(
        _ accepted: Bool,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        UserDefaults.standard.set(accepted, forKey: Self.moderationTermsKey)
        resolve(nil)
    }

    // MARK: - reportCartTrack (addcart-track ④, POST /sdk/video/addcart/track)

    /// token 平台結帳前回報自家 cart token（`track.mode == .token`）。委派 native
    /// `Livebuy.reportCartTrack(shopId:buyNo:trackId:)`（conditional token、不自建 HTTP）。
    @objc func reportCartTrack(
        _ shopId: String, buyNo: String, trackId: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Task {
            do {
                try await Livebuy.reportCartTrack(shopId: shopId, buyNo: buyNo, trackId: trackId)
                resolve(nil)
            } catch {
                reject("LB_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    // MARK: - pending retry (auth-required-pending-action-retry)

    /// 委派 `Livebuy.retryPendingAction(token:)`（一次性；未知 token → false）。原入口 closure 可能觸及
    /// player / UI，故於主執行緒呼叫。不包 `registerPendingRetry`（closure 無法跨 bridge）。
    @objc func retryPendingAction(
        _ token: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async {
            resolve(Livebuy.retryPendingAction(token: token))
        }
    }

    @objc func discardPendingAction(
        _ token: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async {
            Livebuy.discardPendingAction(token: token)
            resolve(nil)
        }
    }

    /// 委派 `Livebuy.dispatchAuthRequired(triggerAction:videoId:productId:retryToken:position:)`
    /// （rn-dispatch-auth-required-js-pending-retry-core）。opts 只含非空 key；resolve host 是否攔截。
    @objc func dispatchAuthRequired(
        _ triggerAction: String,
        opts: NSDictionary,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let handled = Livebuy.dispatchAuthRequired(
            triggerAction: triggerAction,
            videoId: opts["videoId"] as? String,
            productId: opts["productId"] as? String,
            retryToken: opts["retryToken"] as? String,
            position: (opts["position"] as? NSNumber)?.doubleValue
        )
        resolve(handled)
    }

    // MARK: - goods tracking (goods-await-notice-endpoints-core)

    @objc func setAwaitGoods(
        _ goodsGpn: String, enabled: Bool,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Task {
            do {
                try await Livebuy.setAwaitGoods(goodsGpn: goodsGpn, enabled: enabled)
                resolve(nil)
            } catch {
                reject("LB_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    @objc func setNoticeGoods(
        _ goodsGpn: String, enabled: Bool,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        Task {
            do {
                try await Livebuy.setNoticeGoods(goodsGpn: goodsGpn, enabled: enabled)
                resolve(nil)
            } catch {
                reject("LB_ERROR", error.localizedDescription, Self.rejectionError(error))
            }
        }
    }

    // MARK: - Cart resolve (Task 4.2)

    @objc func resolveCartRequest(
        _ callbackId: String, success: Bool,
        appTrackCode: String?, errorCode: String?, errorMessage: String?
    ) {
        var entry: PoolEntry?
        poolQueue.sync {
            entry = cartCallbackPool.removeValue(forKey: callbackId)
            if let idx = poolOrder.firstIndex(of: callbackId) { poolOrder.remove(at: idx) }
        }
        guard let e = entry else { return }
        e.timer.cancel()

        if success {
            e.callback.onSuccess(appTrackCode: appTrackCode ?? "")
        } else {
            e.callback.onFailure(errorCode: errorCode ?? "unknown", message: errorMessage ?? "")
        }
    }

    // MARK: - Pool helpers (called by BridgeListener)

    fileprivate func registerCart(callback: LBCartResultCallback) -> String {
        let id = UUID().uuidString
        var droppedDueToLRU = false

        poolQueue.sync {
            // LRU evict when full
            while cartCallbackPool.count >= LivebuyRNBridge.maxPoolSize {
                guard let oldest = poolOrder.first else { break }
                poolOrder.removeFirst()
                cartCallbackPool.removeValue(forKey: oldest)?.timer.cancel()
                droppedDueToLRU = true
            }

            let timer = DispatchSource.makeTimerSource(queue: poolQueue)
            timer.schedule(deadline: .now() + LivebuyRNBridge.callbackTtl)
            timer.setEventHandler { [weak self] in
                guard let self else { return }
                self.poolQueue.sync {
                    self.cartCallbackPool.removeValue(forKey: id)
                    if let idx = self.poolOrder.firstIndex(of: id) { self.poolOrder.remove(at: idx) }
                }
                timer.cancel()
            }
            timer.resume()

            cartCallbackPool[id] = PoolEntry(callback: callback, timer: timer)
            poolOrder.append(id)
        }

        if droppedDueToLRU {
            sendEvent(withName: "LBMetric", body: [
                "name": "client_drop", "reason": "callback_pool_full",
            ])
        }
        return id
    }

    // MARK: - Emit helpers (called from LivebuyPlayerRNView)
    // Events flow through the module, not the view, because JS sets up NativeEventEmitter(NativeModules.LivebuyRNBridge).

    func emitStateChange(_ state: LBPlayerState) {
        let raw: String
        switch state {
        case .loading: raw = "loading"
        case .buffering: raw = "buffering"
        case .playing: raw = "playing"
        case .paused: raw = "paused"
        case .ended: raw = "ended"
        case .error: raw = "error"
        // MARK: - decouple-ui-from-logic sub-states
        case .awaitingLive: raw = "awaitingLive"
        case .startScreenPlaying: raw = "startScreenPlaying"
        case .endScreenShown: raw = "endScreenShown"
        }
        sendEvent(withName: "LBPlayerStateChange", body: raw)
    }

    /// Serialize a full `LBProduct` to a camelCase bridge map (product-bridge-data-core's
    /// 23-field projection). Extracted from `emitProductTap` (vod-narrating-products-core-rn)
    /// so the new `vodActiveProducts` filtering input — the raw products snapshot forwarded
    /// alongside `LBPlaybackProgressChange` — reuses the SAME wire shape instead of drifting.
    /// `price` / `originalPrice` carried as String per §price 精度 (RN host self-parses).
    /// `originalPrice == nil` → NSNull (JS `null`). add-product-video-id-core-rn: `videoId`
    /// (24th field) is OMITTED from the body entirely when nil (main `goods[]` items) rather
    /// than sent as NSNull — JS sees `videoId` as optional/`undefined`, not nullable, per
    /// component-contracts §"other_goods 含 video_id 欄位" 落地現況(RN).
    private func lbProductToBody(_ product: LBProduct) -> [String: Any] {
        var body: [String: Any] = [
            "id": product.id,
            "goodsNo": product.goodsNo,
            "goodsGpn": product.goodsGpn,
            "name": product.name,
            "price": String(product.price),
            "priceShow": product.priceShow,
            "originalPrice": product.originalPrice.map { String($0) } ?? NSNull(),
            "originalPriceShow": product.originalPriceShow,
            "stock": product.stock,
            "pic": product.pic,
            "photos": product.photos,
            "brief": product.brief,
            // add-product-description-core-rn: `description` — parallel to, distinct from,
            // `brief`. Tolerant decode already happened upstream in iOS/Android core; this
            // bridge point always has a non-null String (possibly "") to serialize, unlike
            // `videoId` which can be genuinely absent.
            "description": product.description,
            "soldOut": product.soldOut,
            "isHot": product.isHot,
            "isOutSoon": product.isOutSoon,
            "narrateStatus": product.narrateStatus,
            // Backend goods conclusion fields (goods-conclusion-fields spec;
            // native LBProduct has these as non-optional defaulted props, a9d13a7).
            "canView": product.canView,
            "canBuy": product.canBuy,
            "isNarrating": product.isNarrating,
            "needLabel": product.needLabel,
            "label": product.label,
            "isAwait": product.isAwait,
            "isAwaitNotice": product.isAwaitNotice,
            "diversionUrl": product.diversionUrl,
            "specifications": product.specifications.map { lbSpecToBody($0) },
            "specOptions": product.specOptions.map { ["name": $0.name, "child": $0.child] },
        ]
        body["beginTime"] = product.beginTime.map { $0 as Any } ?? NSNull()
        body["endTime"] = product.endTime.map { $0 as Any } ?? NSNull()
        if let videoId = product.videoId { body["videoId"] = videoId }
        // live-bid-rn-core: 搶購關鍵字（恆帶，可能為 ""）。
        body["saleKeyword"] = product.saleKeyword
        // flash-sale-goods-fields-rn-core: 本人已搶購數／全場合計／每人限購（恆帶，缺值時原生為 0）。
        body["buyingNum"] = product.buyingNum
        body["totalBuyingNum"] = product.totalBuyingNum
        body["limitNum"] = product.limitNum
        return body
    }

    func emitProductTap(_ product: LBProduct) {
        sendEvent(withName: "LBProductTap", body: lbProductToBody(product))
    }

    /// Serialize an `LBSpec` to a camelCase bridge map (price as String,
    /// originalPrice → NSNull when nil). Mirrors `lbSpecFromArgs`.
    private func lbSpecToBody(_ spec: LBSpec) -> [String: Any] {
        return [
            "id": spec.id,
            "name": spec.name,
            "specificationNo": spec.specificationNo,
            "price": String(spec.price),
            "priceShow": spec.priceShow,
            "originalPrice": spec.originalPrice.map { String($0) } ?? NSNull(),
            "originalPriceShow": spec.originalPriceShow,
            "stock": spec.stock,
            "photos": spec.photos,
            // live-bid-rn-core: 規格層搶購關鍵字（恆帶，可能為 ""）。
            "saleKeyword": spec.saleKeyword,
            // flash-sale-goods-fields-rn-core: 規格層搶購數量（恆帶，缺值時原生為 0）。
            "buyingNum": spec.buyingNum,
            "totalBuyingNum": spec.totalBuyingNum,
            "limitNum": spec.limitNum,
        ]
    }

    /// Serialize an `LBNavItem` to a snake_case bridge map (rn-endscreen-next-bridge-core).
    /// Mirrors `emitChannelChange`'s snake_case style for `channel.next[]`'s
    /// EndScreen-consumed subset — `id`/`cover`/`title`/`duration`/`shop_name` only;
    /// `preview` (short preview-loop URL) is deliberately NOT forwarded (no consumer
    /// for it in this change). `title` is `String?` on `LBNavItem` (nil in `prev[]`,
    /// non-nil in `next[]` per LBModels.swift) — passed through as `NSNull()` when nil
    /// rather than a synthetic `""` default, so a title-less entry (should it ever
    /// occur) stays distinguishable from "not yet loaded" on the JS side.
    private func lbNavItemToBody(_ item: LBNavItem) -> [String: Any] {
        [
            "id": item.id,
            "cover": item.cover,
            "title": item.title ?? NSNull(),
            "duration": item.duration,
            "shop_name": item.shopName,
        ]
    }

    func emitPollReceived(_ response: LBPollResponse) {
        var body: [String: Any] = ["last": response.last]
        if let liveEnd = response.liveEnd { body["liveEnd"] = liveEnd }
        sendEvent(withName: "LBPollReceived", body: body)
    }

    // upcoming-intro-core-rn — channel-info forward (HAND-ALIGNED; not compiled
    // here). Emit a LIGHTWEIGHT projection of the loaded `LBChannel` (only the
    // fields the JS host's upcoming chrome needs) as a snake_case payload, so the
    // host can feed the `react-native-ui` template's upcoming view-model. The
    // player state `"awaitingLive"` alone cannot carry these channel fields.
    // Mirrors the `emitProductTap` snake_case style; the JS `mapPlayerChannelInfo`
    // maps it to the camelCase `LBPlayerChannelInfo` host shape.
    //
    // dropin-service-link-default-browser-core-rn: `service_link` is additive —
    // reads `channel.shop.serviceLink` off the ALREADY-passed `LBChannel` (no core
    // change needed). This is NOT a Bool-passthrough of "did the host intercept
    // INFO_CUSTOMER_SERVICE/SERVICE_LINK_REQUEST" (see design.md D1 for why that
    // doesn't work over the RN bridge) — it's the raw url so a future
    // reference-ui-rn layer can decide for itself whether to open a default
    // in-app browser via the existing `openInAppBrowser(url)`.
    //
    // rb-react-native-subtitle-channel-info-bridge-core: `subtitle_url` /
    // `is_subtitle` are additive — read off the ALREADY-passed `LBChannel` (no
    // core change needed). Purely data plumbing; VTT parsing / CC toggle wiring /
    // rendering is a separate downstream reference-ui change (Depends On this
    // one). The caller of this function was ALSO fixed (see `load(videoId:)`
    // below) to bind core's current `onChannelRefresh` — it previously bound a
    // callback name (`onChannelChange`) that never existed on
    // `LivebuyPlayerViewController`, so this whole event never fired on iOS RN.
    // rn-moment-products-bridge-core: `products`/`narratingProduct` are the only two of the 16
    // projected fields whose data source is NOT `channel` — they read off the `onMomentStateChange`
    // callback's own `LBPlayerMomentState` argument (see `load(videoId:)` below). Defaulted here
    // (empty/nil) so the `onChannelRefresh` call site — which has no moment-state data available
    // — can be omitted without losing type-safety, but callers SHOULD pass the caller's own
    // last-known products/narratingProduct rather than relying on this default, to avoid a
    // transient empty flash on every LIVE 20s settings refresh.
    func emitChannelChange(_ channel: LBChannel, products: [LBProduct] = [], narratingProduct: LBProduct? = nil, viewerCount: Int = 0, liveDurationSeconds: Int? = nil) {
        var body: [String: Any] = [
            "publish_at": channel.publishAt,
            "cover": channel.cover,
            "start": channel.start,
            "live_status": channel.liveStatus,
            // channel-type-bridge-core-rn — additive. Feeds `isFinishedLiveReplay`
            // downstream (react-native-ui); raw passthrough, not interpreted here.
            "type": channel.type,
            "title": channel.title,
            "service_link": channel.shop.serviceLink,
            // rb-react-native-subtitle-channel-info-bridge-core — additive.
            "subtitle_url": channel.subtitleUrl,
            "is_subtitle": channel.isSubtitle,
            // player-channel-chrome-fields-core-rn — additive. Feeds the player
            // header chrome (avatar + title + subtitle) that iOS/Android's
            // view-model layer auto-feeds via `ingestChannel`; RN has no such
            // automatic path, hence this bridge projection.
            "shop_name": channel.shop.name,
            "shop_logo": channel.shop.logo,
            "share_url": channel.shareUrl,
            // channel-shop-intro-bridge-core-rn — additive. Feeds the player's
            // shop-intro text block; raw passthrough, not interpreted here.
            "shop_intro": channel.shop.intro,
            // channel-shop-id-bridge-core-rn — additive. The channel's merchant id
            // (`LBShop.id`, String). Lets the RN drop-in use the playing video's
            // shop as add-to-cart `shopId` (parity with iOS `DefaultPlayerTemplate`
            // `player?.channel?.shop.id`) instead of the `configure` shop id.
            "shop_id": channel.shop.id,
            // channel-flash-sale-flag-core-rn — additive. Top-level `LBChannel`
            // field (NOT nested under `channel.shop`, unlike `shop_intro` above)
            // — `= upstream sale_type==2`, always present, independent of
            // `type`/`live_status`; raw passthrough, not interpreted here.
            "is_flash_sale": channel.isFlashSale,
            // flash-sale-goods-fields-rn-core — additive. Top-level `LBChannel.saleKeywordRequired`
            // (`sale_keyword_required`): 直播管家搶購場為 true，商品 `saleKeyword` 為空時下游隱藏加購鈕。
            // Raw passthrough, not interpreted here.
            "sale_keyword_required": channel.saleKeywordRequired,
            // rn-guest-comment-channel-bridge-core — additive. Guest-comment send gate
            // (`0`/`1`, REVERSE semantics: 0 = restricted to logged-in members). Raw
            // passthrough of `channel.guestComment`; feeds `chatEnabled`/`guestEditAvailable`
            // derivation downstream (template layer), not derived here. Mirrors iOS/Android
            // core's own synchronous `chatEnabled` derivation (`OperationPanelView`), which
            // RN has no equivalent automatic path for.
            "guest_comment": channel.guestComment,
            // rn-moment-products-bridge-core — additive. Live-updating (moment-state-sourced,
            // NOT channel-sourced) products list, reusing the existing `lbProductToBody` wire shape.
            "products": products.map { lbProductToBody($0) },
            // rn-viewer-count-bridge-core — additive. Live-updating (moment-state-sourced,
            // NOT channel-sourced) viewer count, reading the SAME `onMomentStateChange`
            // callback argument products/narratingProduct above already read
            // (`state.viewerCount`, native core computed as `channel?.watchNum ??
            // momentState.viewerCount`). Raw passthrough only — does not carry the
            // separate, orthogonal `viewerCountVisible` display-gate flag.
            "viewer_count": viewerCount,
            // rn-endscreen-next-bridge-core — additive. Next-video navigation entries
            // (`channel.next[]`), feeding the EndScreen 「倒數播放下一支」variant. Unlike
            // `products`/`narratingProduct` above, this IS channel-sourced (same as the other
            // 14 fields) — `channel.hot[]`/`channel.prev[]` are deliberately NOT forwarded here
            // (no consumer; EndScreen no longer uses `hot[]`).
            "next": channel.next.map { lbNavItemToBody($0) },
            // rn-other-goods-channel-bridge-core — additive. Cross-video「更多商品」products
            // (`channel.otherGoods`, channel-sourced), the SAME `lbProductToBody` wire shape as
            // `products` (incl. specifications / spec_options / stock / video_id), so reference-ui
            // can open a tapped recommendation with the REAL product.
            "other_goods": channel.otherGoods.map { lbProductToBody($0) },
            // rn-channel-notice-bridge-core — additive. Channel announcement text, read from
            // TOP-LEVEL `channel.notice`/`channel.sysNotice` (NOT `channel.shop`). Raw passthrough,
            // not interpreted here. Reaches the host at channel-load time via this event, rather
            // than only via the delayed POLL_RECEIVED path (which needs PollManager running).
            "notice": channel.notice,
            "sys_notice": channel.sysNotice,
        ]
        if let narratingProduct = narratingProduct {
            body["narrating_product"] = lbProductToBody(narratingProduct)
        }
        // rb-rn-endscreen-live-duration — additive. Live-updating (moment-state-sourced, NOT
        // channel-sourced) raw live-duration seconds, reading the SAME `onMomentStateChange`
        // callback argument products/narratingProduct/viewerCount above already read
        // (`state.liveDurationSeconds`, native core computed as
        // `StatContextStore.shared.liveTime(videoId:)`). `nil` (no goods poll landed yet) omits
        // the key entirely — mirrors `narrating_product`'s optional-key convention, distinct from
        // `viewer_count`'s always-present `0` default.
        if let liveDurationSeconds = liveDurationSeconds {
            body["live_duration_seconds"] = liveDurationSeconds
        }
        sendEvent(withName: "LBPlayerChannelInfo", body: body)
    }

    // rn-vod-playback-progress-core — dedicated VOD playback-progress channel
    // forward (HAND-ALIGNED; not compiled here). `LBPlaybackProgress` is an
    // SDK-internal value type (never decoded from API JSON), so the wire is
    // sent CAMELCASE directly — mirrors `emitPollReceived`'s style, not
    // `emitChannelChange`'s snake_case + mapper style.
    //
    // vod-narrating-products-core-rn: `products` is a NEW additive wire key —
    // the raw, UNFILTERED products snapshot (`channel.goods`, read by the
    // caller at the moment of forward — see `onPlaybackProgressChange` wiring
    // below). RN JS computes its own `vodActiveProducts(products, position)`
    // pure filter from this (mirrors iOS/Android core's own algorithm rather
    // than trusting a second copy of it over the wire). No new native
    // computation is introduced here — this is pure wire-forwarding of
    // already-resident state, reusing `lbProductToBody` (the SAME wire shape
    // `LBProductTap` already uses).
    func emitPlaybackProgressChange(_ progress: LBPlaybackProgress, products: [LBProduct]) {
        sendEvent(withName: "LBPlaybackProgressChange", body: [
            "position": progress.position,
            "duration": progress.duration,
            "isPlaying": progress.isPlaying,
            "isReplay": progress.isReplay,
            "products": products.map { lbProductToBody($0) },
        ])
    }

    // fix-rn-replay-chat-progressive-reveal-core — dedicated progressive replay-chat-reveal
    // channel forward, SAME shape/precedent as `emitPlaybackProgressChange` above (bypasses the
    // unified `onSdkEvent`/`LBEvent` enum — core's `onReplayChatRevealed` is a standalone public
    // notification seam, "NOT routed through event-interceptor, NOT added to the LBEvent enum",
    // per `LivebuyPlayerViewController.swift`'s own doc comment). Distinct from `CHAT_HISTORY_LOADED`
    // (one-shot, full video's comments, unrelated to playback position) — this fires PROGRESSIVELY
    // as replay playback reveals the timeline, each call carrying the currently-revealed prefix
    // ascending by `LBComment.time`. Wire keys/shape mirror core's OWN
    // `replayHistoryEventComments(from:)` (`LivebuyPlayerViewController.swift`) — the SAME
    // `text`/`name`/`color`/`reply`/`reply_color`/`time` shape `CHAT_HISTORY_LOADED` already uses,
    // so RN JS's existing `decodeReplayChatComments` (react-native-ui) needs no changes.
    // rn-bridge-forward-backend-error-code-and-replay-raw-core: each row now also carries the core's
    // chat-compose keys (`is_anonymous` / `host_name` / `reply_template` when non-nil, `composed_*`
    // always) — same keys / omit rules as `CHAT_HISTORY_LOADED`; see `replayChatCommentRow` in
    // LivebuyRNBridgeWire.swift.
    func emitReplayChatRevealed(_ comments: [LBComment]) {
        sendEvent(withName: "LBReplayChatRevealed", body: [
            "comments": comments.map { Self.replayChatCommentRow($0) },
        ])
    }

    func emitError(_ error: LBError) {
        let body: [String: Any]
        switch error {
        case .restricted:        body = ["type": "restricted"]
        case .videoNotFound:     body = ["type": "videoNotFound"]
        case .invalidSignature:  body = ["type": "invalidSignature"]
        case .chatRateLimited:   body = ["type": "chatRateLimited"]
        case .guestNameTaken:    body = ["type": "guestNameTaken"]
        case .chatRequiresLogin: body = ["type": "chatRequiresLogin"]
        case .notLive:           body = ["type": "notLive"]
        case .sdkVersionUnsupported:
            body = ["type": "sdk_version_unsupported"]
        case .networkError(let underlying):
            body = ["type": "networkError", "message": underlying.localizedDescription]
        case .serverError(let code, let message):
            body = ["type": "serverError", "code": code, "message": message]
        case .loginFailed(let code, let message):
            // login() surfaces failures via the Promise reject path; this event
            // mapping is a fallback. No dedicated RN union member — map to serverError.
            body = ["type": "serverError", "code": code, "message": message]
        case .sdkConfigFetchFailed(let underlying):
            // Only ever carried inside SDK_CONFIG_LOAD_FAILED payloads; not thrown
            // by configure/refreshConfig. Fallback mapping for switch exhaustiveness.
            body = ["type": "networkError", "message": underlying?.localizedDescription ?? "config fetch failed"]
        @unknown default:
            // Future-proof: core LBError is a non-frozen public enum.
            body = ["type": "serverError", "code": -1, "message": "unknown error"]
        }
        // rn-bridge-forward-backend-error-code-and-replay-raw-core: raw backend `error_code` as
        // `backendErrorCode` (the TS `LBError` field), only when non-empty.
        sendEvent(withName: "LBError",
                  body: Self.errorEventBody(body, backendErrorCode: error.backendErrorCode))
    }

    fileprivate func emitSdkEvent(_ body: [String: Any]) {
        sendEvent(withName: "onSdkEvent", body: body)
    }
}

// MARK: - BridgeListener — installs into SDK and forwards every event to JS

private final class BridgeListener: NSObject, LivebuyEventListener {
    static let shared = BridgeListener()

    func onEventTriggered(
        eventName: String,
        params: [String: Any],
        cartCallback: LBCartResultCallback?,
        shareContext: LBShareContext?
    ) -> Bool {
        guard let bridge = LivebuyRNBridge.shared else { return false }

        var payload: [String: Any] = [
            "eventName": eventName,
            "params": params,
        ]
        if let share = shareContext {
            payload["shareContext"] = [
                "defaultUrl": share.shareUrl,
                "defaultTitle": share.title,
            ]
        }
        if let cb = cartCallback {
            let id = bridge.registerCart(callback: cb)
            payload["callbackId"] = id
        }

        bridge.emitSdkEvent(payload)

        // Cart's return value is unused (SDK waits on the callback). Notifications ignore it.
        // Sync interceptors: assume JS handles since it installed a listener — async pattern.
        return LivebuyRNBridge.syncInterceptorEvents.contains(eventName)
    }
}

// MARK: - LivebuyPlayerRNView — UIView wrapping LivebuyPlayerViewController

/// Narrow, `Equatable` snapshot of ONLY the fields `LBPlayerChannelInfo` projects
/// (rb-react-native-subtitle-channel-info-bridge-core §momentState dedupe;
/// player-channel-chrome-fields-core-rn added shopName/shopLogo/shareUrl;
/// channel-type-bridge-core-rn added type; channel-shop-intro-bridge-core-rn added
/// shopIntro; channel-flash-sale-flag-core-rn added isFlashSale;
/// rn-guest-comment-channel-bridge-core added guestComment; rn-moment-products-bridge-core
/// added products/narratingProduct; rn-viewer-count-bridge-core added viewerCount;
/// rn-endscreen-next-bridge-core added next;
/// rn-channel-notice-bridge-core added notice/sysNotice;
/// flash-sale-goods-fields-rn-core added saleKeywordRequired;
/// channel-shop-id-bridge-core-rn added shopId). Deliberately NOT a
/// whole-`LBChannel` comparison — `LBChannel` carries many more fields (goods, nav,
/// spec, watchNum, …) that have no bearing on this projection; comparing the full
/// model would re-fire on changes this event doesn't even carry, while comparing
/// nothing at all (always emitting) would spam the RN bridge on every unrelated
/// `onMomentStateChange` publish (subtitle CC toggle, viewer-count tick,
/// chat-visibility flip, end-screen countdown tick, product-overlay updates, …) that
/// leaves these 14 fields unchanged.
private struct ChannelInfoSnapshot: Equatable {
    let publishAt: String
    let cover: String
    let start: String
    let liveStatus: Int
    let title: String
    let serviceLink: String
    let subtitleUrl: String
    let isSubtitle: Int
    // player-channel-chrome-fields-core-rn — additive. Must stay in sync with
    // LBPlayerChannelInfo's projected fields, otherwise the onMomentStateChange
    // dedupe path would miss a shop-name/logo/shareUrl-only change.
    let shopName: String
    let shopLogo: String
    let shareUrl: String
    // channel-type-bridge-core-rn — additive. Must stay in sync with
    // LBPlayerChannelInfo's projected fields, otherwise the onMomentStateChange
    // dedupe path would miss a type-only change (e.g. live -> finished-replay
    // transition where liveStatus doesn't move).
    let type: Int
    // channel-shop-intro-bridge-core-rn — additive. Must stay in sync with
    // LBPlayerChannelInfo's projected fields, otherwise the onMomentStateChange
    // dedupe path would miss a shopIntro-only change (e.g. a merchant editing
    // their shop intro text mid-LIVE while liveStatus/type stay unchanged).
    let shopIntro: String
    // channel-shop-id-bridge-core-rn — additive. Must stay in sync with
    // LBPlayerChannelInfo's projected fields, otherwise the onMomentStateChange
    // dedupe path would miss a shopId-only change.
    let shopId: String
    // channel-flash-sale-flag-core-rn — additive. Must stay in sync with
    // LBPlayerChannelInfo's projected fields, otherwise the onMomentStateChange
    // dedupe path would miss an isFlashSale-only change. In practice this field
    // is expected constant within a session (backend guarantees it), but is
    // still included here defensively, following the existing pattern for every
    // other projected field.
    let isFlashSale: Bool
    // flash-sale-goods-fields-rn-core — additive. Must stay in sync with the projected
    // `sale_keyword_required` key, otherwise the dedupe path would miss a
    // saleKeywordRequired-only change.
    let saleKeywordRequired: Bool
    // rn-guest-comment-channel-bridge-core — additive. Must stay in sync with
    // LBPlayerChannelInfo's projected fields, otherwise the onMomentStateChange dedupe path
    // would miss a guestComment-only change. UNLIKE isFlashSale's purely-theoretical
    // defensive rationale, this IS a real, expected mid-LIVE trigger path: core's own
    // channel-settings refresh comment elsewhere in this SDK explicitly documents
    // "channel-settings refresh (問題4) updates channel.guestComment" — a merchant can
    // toggle guest chat on/off from the backend mid-broadcast.
    let guestComment: Int
    // rn-moment-products-bridge-core — additive. UNLIKE every field above, these two are NOT
    // derived from `channel` (`LBChannel` has no `products`/`narratingProduct` — only the
    // load-time-static `channel.goods`) — they are sourced from the `onMomentStateChange`
    // callback's own `LBPlayerMomentState` argument. Represented as `ProductFingerprint`
    // (below), NOT raw `LBProduct`, because `LBProduct` is not `Equatable` (core SDK type,
    // out of scope to extend here) — this struct's `Equatable` auto-synthesis needs every
    // stored property to be `Equatable`.
    let products: [ProductFingerprint]
    let narratingProduct: ProductFingerprint?
    // rn-viewer-count-bridge-core — additive. Same rationale as `products`/`narratingProduct`
    // above: sourced from the `onMomentStateChange` callback's own moment-state argument
    // (`state.viewerCount`), NOT `channel`. Must stay in sync with LBPlayerChannelInfo's
    // projected fields, otherwise the dedupe path would miss a viewer-count-only change.
    let viewerCount: Int
    // rb-rn-endscreen-live-duration — additive. Same rationale as `viewerCount` above: sourced
    // from the `onMomentStateChange` callback's own moment-state argument (`state.
    // liveDurationSeconds`), NOT `channel`. Must stay in sync with LBPlayerChannelInfo's
    // projected fields, otherwise the dedupe path would miss a live-duration-only change (a
    // goods poll landing a fresh `live_time` value while every other field stays unchanged).
    let liveDurationSeconds: Int?
    // rn-endscreen-next-bridge-core — additive. UNLIKE `products`/`narratingProduct` above, `next`
    // IS derived from `channel` (`channel.next`, same as every other field in this struct) — it is
    // simply represented as `[NavItemFingerprint]` rather than raw `[LBNavItem]` because `LBNavItem`
    // is not `Equatable` (see `NavItemFingerprint`'s doc comment above). Must stay in sync with
    // LBPlayerChannelInfo's projected fields, otherwise the dedupe path would miss a next[]-only
    // change while every other field stays unchanged.
    let next: [NavItemFingerprint]
    // rn-channel-notice-bridge-core — additive. Must stay in sync with LBPlayerChannelInfo's
    // projected fields, otherwise the onMomentStateChange dedupe path would miss a
    // notice/sysNotice-only change (e.g. a merchant editing the announcement text mid-LIVE while
    // every other field stays unchanged). Read from the TOP-LEVEL `channel`, NOT `channel.shop`.
    let notice: String
    let sysNotice: String

    init(_ channel: LBChannel, products: [LBProduct] = [], narratingProduct: LBProduct? = nil, viewerCount: Int = 0, liveDurationSeconds: Int? = nil) {
        publishAt = channel.publishAt
        cover = channel.cover
        start = channel.start
        liveStatus = channel.liveStatus
        title = channel.title
        serviceLink = channel.shop.serviceLink
        subtitleUrl = channel.subtitleUrl
        isSubtitle = channel.isSubtitle
        shopName = channel.shop.name
        shopLogo = channel.shop.logo
        shareUrl = channel.shareUrl
        type = channel.type
        shopIntro = channel.shop.intro
        shopId = channel.shop.id
        isFlashSale = channel.isFlashSale
        saleKeywordRequired = channel.saleKeywordRequired
        guestComment = channel.guestComment
        self.products = products.map(ProductFingerprint.init)
        self.narratingProduct = narratingProduct.map(ProductFingerprint.init)
        self.viewerCount = viewerCount
        self.liveDurationSeconds = liveDurationSeconds
        self.next = channel.next.map(NavItemFingerprint.init)
        notice = channel.notice
        sysNotice = channel.sysNotice
    }
}

/// A comparison-relevant projection of `LBProduct` (rn-moment-products-bridge-core) — `LBProduct`
/// itself is not `Equatable`, so `ChannelInfoSnapshot`'s dedupe compares products via this
/// fingerprint. (History: it started as a curated projection — see the
/// rn-ios-bridge-product-fingerprint-full-core note below for the current full coverage.) Fields
/// originally chosen: `id` (identity) + exactly the ones `reference-ui-rendering`'s "RN LiveOverlayChrome"
/// Requirement documents as actually consumed by the pinned-card / product-list UI (`name` /
/// `priceShow` / tag derived from `narrateStatus` / `isHot` / `isOutSoon`), plus `soldOut` (drives
/// the sold-out price-column label).
///
/// flash-sale-goods-fields-rn-core added `saleKeyword` / `buyingNum` / `totalBuyingNum` /
/// `limitNum` plus a per-spec `specs` fingerprint: a goods poll that only moves a buying
/// count (本人已下標 → 「正在等待結果...」) or a limit, at product OR spec level, must still
/// re-emit `products` to JS. Android needs no equivalent — its `ChannelInfoSnapshot` compares
/// the `LBProduct` data class structurally, which already covers every field incl. specs.
///
/// rn-ios-bridge-product-fingerprint-full-core: the fingerprint now covers EVERY field
/// `lbProductToBody` / `lbSpecToBody` forward to JS (parity with Android's full data-class
/// compare). Before, a poll that only changed `stock` (or a spec's stock, price, photos …)
/// was deduped away and JS kept the stale value. Keep this list in step with the two
/// serializers.
private struct ProductFingerprint: Equatable {
    let id: String
    let goodsNo: String
    let goodsGpn: String
    let name: String
    let price: Double
    let priceShow: String
    let originalPrice: Double?
    let originalPriceShow: String
    let stock: Int
    let pic: String
    let photos: [String]
    let brief: String
    let description: String
    let narrateStatus: Int
    let isHot: Int
    let isOutSoon: Int
    let soldOut: Int
    let canView: Bool
    let canBuy: Bool
    let isNarrating: Bool
    let needLabel: Bool
    let label: String
    let isAwait: Int
    let isAwaitNotice: Int
    let diversionUrl: String
    let beginTime: Int?
    let endTime: Int?
    let videoId: String?
    let saleKeyword: String
    let buyingNum: Int
    let totalBuyingNum: Int
    let limitNum: Int
    let specs: [SpecFingerprint]
    let specOptions: [SpecOptionFingerprint]

    init(_ product: LBProduct) {
        id = product.id
        goodsNo = product.goodsNo
        goodsGpn = product.goodsGpn
        name = product.name
        price = product.price
        priceShow = product.priceShow
        originalPrice = product.originalPrice
        originalPriceShow = product.originalPriceShow
        stock = product.stock
        pic = product.pic
        photos = product.photos
        brief = product.brief
        description = product.description
        narrateStatus = product.narrateStatus
        isHot = product.isHot
        isOutSoon = product.isOutSoon
        soldOut = product.soldOut
        canView = product.canView
        canBuy = product.canBuy
        isNarrating = product.isNarrating
        needLabel = product.needLabel
        label = product.label
        isAwait = product.isAwait
        isAwaitNotice = product.isAwaitNotice
        diversionUrl = product.diversionUrl
        beginTime = product.beginTime
        endTime = product.endTime
        videoId = product.videoId
        saleKeyword = product.saleKeyword
        buyingNum = product.buyingNum
        totalBuyingNum = product.totalBuyingNum
        limitNum = product.limitNum
        specs = product.specifications.map(SpecFingerprint.init)
        specOptions = product.specOptions.map(SpecOptionFingerprint.init)
    }
}

/// Spec-level part of `ProductFingerprint` (flash-sale-goods-fields-rn-core) — `LBSpec` is not
/// `Equatable` either. Covers every field `lbSpecToBody` forwards
/// (rn-ios-bridge-product-fingerprint-full-core).
private struct SpecFingerprint: Equatable {
    let id: String
    let name: String
    let specificationNo: String
    let price: Double
    let priceShow: String
    let originalPrice: Double?
    let originalPriceShow: String
    let stock: Int
    let photos: [String]
    let saleKeyword: String
    let buyingNum: Int
    let totalBuyingNum: Int
    let limitNum: Int

    init(_ spec: LBSpec) {
        id = spec.id
        name = spec.name
        specificationNo = spec.specificationNo
        price = spec.price
        priceShow = spec.priceShow
        originalPrice = spec.originalPrice
        originalPriceShow = spec.originalPriceShow
        stock = spec.stock
        photos = spec.photos
        saleKeyword = spec.saleKeyword
        buyingNum = spec.buyingNum
        totalBuyingNum = spec.totalBuyingNum
        limitNum = spec.limitNum
    }
}

/// `LBSpecOption` part of `ProductFingerprint` (rn-ios-bridge-product-fingerprint-full-core).
private struct SpecOptionFingerprint: Equatable {
    let name: String
    let child: [String]

    init(_ option: LBSpecOption) {
        name = option.name
        child = option.child
    }
}

/// A comparison-relevant projection of `LBNavItem` (rn-endscreen-next-bridge-core) — `LBNavItem`
/// itself is not `Equatable` (core SDK type, out of scope to extend here — same reasoning as
/// `ProductFingerprint` above), so `ChannelInfoSnapshot`'s dedupe compares `next[]` via this
/// curated fingerprint instead. Fields chosen are EXACTLY the subset `emitChannelChange` forwards
/// (`id`/`cover`/`title`/`duration`/`shopName`) — `preview` is excluded, matching the wire
/// projection (a curated copy of what is forwarded — unlike `ProductFingerprint`, which now covers
/// every forwarded product field).
private struct NavItemFingerprint: Equatable {
    let id: String
    let cover: String
    let title: String?
    let duration: Int
    let shopName: String

    init(_ item: LBNavItem) {
        id = item.id
        cover = item.cover
        title = item.title
        duration = item.duration
        shopName = item.shopName
    }
}

final class LivebuyPlayerRNView: UIView {

    private var playerVC: LivebuyPlayerViewController?

    // rb-react-native-subtitle-channel-info-bridge-core — dedupe state for the
    // `onMomentStateChange`-driven `emitChannelChange` below. Reset on `unload()` /
    // `releasePlayer()` so a later reload of the byte-identical channel (rare, but
    // legitimate — e.g. re-opening the same VOD) is NOT silently swallowed by a stale
    // pre-unload snapshot.
    private var lastChannelInfoSnapshot: ChannelInfoSnapshot?
    // rn-moment-products-bridge-core — the REAL (non-fingerprint) last-known products /
    // narratingProduct, tracked SEPARATELY from `lastChannelInfoSnapshot` (which only holds the
    // `ProductFingerprint` projection needed for `Equatable` dedup — `LBProduct` itself is
    // not `Equatable`). `onChannelRefresh` (below) has no moment-state data of its own and needs
    // to re-emit the FULL, real product objects it last saw, not a reconstruction from the
    // fingerprint (a comparison key, not a serializable product). Updated
    // on every `onMomentStateChange` firing (regardless of whether the dedup snapshot changed —
    // this tracks ground truth; only EMISSION is gated by the dedup check). Reset alongside
    // `lastChannelInfoSnapshot`.
    private var lastKnownProducts: [LBProduct] = []
    private var lastKnownNarratingProduct: LBProduct?
    // rn-viewer-count-bridge-core — same rationale as `lastKnownProducts`/`lastKnownNarratingProduct`
    // above: `onChannelRefresh` has no moment-state data of its own, so it carries over the last
    // known `viewerCount` (updated on every `onMomentStateChange` firing) rather than resetting to
    // `0`, avoiding a transient flash on every LIVE 20s settings refresh. Reset alongside the other
    // two `lastKnown*` properties.
    private var lastKnownViewerCount: Int = 0
    // rb-rn-endscreen-live-duration — same rationale as `lastKnownViewerCount` above:
    // `onChannelRefresh` has no moment-state data of its own, so it carries over the last known
    // `liveDurationSeconds` (updated on every `onMomentStateChange` firing) rather than resetting
    // to `nil`, avoiding a transient fallback flash on every LIVE 20s settings refresh. Reset
    // alongside the other `lastKnown*` properties.
    private var lastKnownLiveDurationSeconds: Int?

    // rn-player-load-initial-seek-core: `startAt` forwards straight to the
    // already-existing core method `LivebuyPlayerViewController.load(videoId:startAt:)`
    // (player-load-initial-seek-core, commit 0128f3ce9) — this RN view does not
    // re-implement any of that method's intro-aware / live-drop / one-shot
    // consume semantics, it only forwards the value.
    func load(videoId: String, startAt: Double? = nil) {
        // VC is created lazily: the React tag (and therefore stable view identity) isn't known at UIView init time.
        if playerVC == nil {
            let vc = LivebuyPlayerViewController()
            vc.onStateChange = { [weak self] state in
                LivebuyRNBridge.shared?.emitStateChange(state)
            }
            vc.onProductTap = { [weak self] product in
                LivebuyRNBridge.shared?.emitProductTap(product)
            }
            vc.onPollReceived = { [weak self] resp in
                LivebuyRNBridge.shared?.emitPollReceived(resp)
            }
            vc.onError = { [weak self] error in
                LivebuyRNBridge.shared?.emitError(error)
            }
            // upcoming-intro-core-rn — channel-info forward (HAND-ALIGNED; not
            // compiled here). Mirrors the other VC callbacks; emits the lightweight
            // channel projection for the JS host's upcoming chrome data source.
            //
            // Binds core's current callback name `onChannelRefresh` (renamed from
            // the retired/never-existent `onChannelChange` —
            // rb-react-native-subtitle-channel-info-bridge-core; mirrors the
            // Android bridge fix in archived change
            // 2026-07-11-rn-android-bridge-drift-fix-core). Same
            // `(LBChannel) -> Void` signature and「頻道刷新、不重啟播放」semantics.
            // `onChannelRefresh` only fires on the 20s LIVE periodic channel-settings
            // refresh (`applyRefreshedChannel`, gated `liveStatus == 1`) — it can
            // NEVER fire for initial load / VOD / upcoming. See the
            // `onMomentStateChange` wiring right below, which additively closes that
            // gap. Kept (not removed) for LIVE mid-stream settings changes (e.g. a
            // merchant editing `title`/`subtitle_url` while already live) — the
            // `onMomentStateChange` path below does NOT reach this call site
            // (`applyRefreshedChannel` does not call `publishMomentState()`).
            vc.onChannelRefresh = { [weak self] channel in
                // rn-moment-products-bridge-core — this hook has NO moment-state data of its own
                // (`(LBChannel) -> Void` signature), so it carries over the LAST known
                // products/narratingProduct (the REAL objects, tracked in `lastKnownProducts` /
                // `lastKnownNarratingProduct` — NOT reconstructed from the lossy
                // `ChannelInfoSnapshot` fingerprint) rather than resetting to empty — avoids a
                // transient empty flash on every LIVE 20s settings refresh (onMomentStateChange
                // already fired at least once by the time this can fire, since it fires
                // unconditionally on every channel load).
                let products = self?.lastKnownProducts ?? []
                let narratingProduct = self?.lastKnownNarratingProduct
                // rn-viewer-count-bridge-core — same carry-forward rationale as products/narratingProduct.
                let viewerCount = self?.lastKnownViewerCount ?? 0
                // rb-rn-endscreen-live-duration — same carry-forward rationale as viewerCount.
                let liveDurationSeconds = self?.lastKnownLiveDurationSeconds
                self?.lastChannelInfoSnapshot = ChannelInfoSnapshot(channel, products: products, narratingProduct: narratingProduct, viewerCount: viewerCount, liveDurationSeconds: liveDurationSeconds)
                LivebuyRNBridge.shared?.emitChannelChange(channel, products: products, narratingProduct: narratingProduct, viewerCount: viewerCount, liveDurationSeconds: liveDurationSeconds)
            }
            // rb-react-native-subtitle-channel-info-bridge-core — additive coverage
            // for VOD / upcoming / initial-load channel-info emission, closing the
            // gap `onChannelRefresh` (above) structurally cannot reach.
            // `onMomentStateChange` fires unconditionally on every channel (re)load
            // (VOD/LIVE/upcoming — `configureFromChannel`'s `publishMomentState()`
            // call, `LivebuyPlayerViewController.swift:2324`) with `vc.channel`
            // ALREADY set to the just-loaded channel by the time it fires. This RN
            // bridge is free to bind it: `livebuy-react-native.podspec` depends ONLY
            // on `LivebuySDK`, never `LivebuyUI` — the native template layer that
            // exclusively claims `onMomentStateChange` for its own attachment
            // (`TemplateAttachment.swift`) is absent from this build target, so
            // there is no single-owner contention here (unlike the iOS
            // reference-ui's `rb-ios-subtitle-vtt-caption-display`, which had to
            // route around that exact contention via `DefaultPlayerTemplate.addObserver`).
            //
            // `onMomentStateChange` ALSO fires on many unrelated moment-state
            // publishes that carry the SAME channel (subtitle CC toggle,
            // viewer-count tick, chat-visibility flip, end-screen countdown tick,
            // product-overlay updates, …) — deduped via `ChannelInfoSnapshot` so
            // this doesn't turn into an unconditional-per-tick RN bridge crossing.
            // The dedupe key deliberately does NOT use video id alone: an
            // upcoming→live `liveStatus` flip (30s preview poll) keeps the same id
            // but IS a real change this event must still carry.
            vc.onMomentStateChange = { [weak self, weak vc] state in
                guard let self = self, let vc = vc, let ch = vc.channel else { return }
                // rn-moment-products-bridge-core — `products`/`narratingProduct` read off THIS
                // callback's own `state` argument (LBPlayerMomentState), NOT `ch`/`vc.channel`
                // (LBChannel has no such fields — only the load-time-static `channel.goods`).
                // `lastKnownProducts`/`lastKnownNarratingProduct` track ground truth on EVERY
                // firing (independent of the dedup gate below), so `onChannelRefresh` always has
                // the freshest real product objects to carry forward.
                self.lastKnownProducts = state.products
                self.lastKnownNarratingProduct = state.narratingProduct
                // rn-viewer-count-bridge-core — updated on every firing, same as products/narratingProduct
                // above (independent of the dedup gate below), so onChannelRefresh always has the
                // freshest carry-forward value.
                self.lastKnownViewerCount = state.viewerCount
                // rb-rn-endscreen-live-duration — updated on every firing, same as viewerCount above
                // (independent of the dedup gate below), so onChannelRefresh always has the freshest
                // carry-forward value.
                self.lastKnownLiveDurationSeconds = state.liveDurationSeconds
                let snapshot = ChannelInfoSnapshot(ch, products: state.products, narratingProduct: state.narratingProduct, viewerCount: state.viewerCount, liveDurationSeconds: state.liveDurationSeconds)
                guard snapshot != self.lastChannelInfoSnapshot else { return }
                self.lastChannelInfoSnapshot = snapshot
                LivebuyRNBridge.shared?.emitChannelChange(ch, products: state.products, narratingProduct: state.narratingProduct, viewerCount: state.viewerCount, liveDurationSeconds: state.liveDurationSeconds)
            }
            // rn-vod-playback-progress-core — channel-info forward (HAND-
            // ALIGNED; not compiled here). Mirrors the other VC callbacks;
            // `Player.onPlaybackProgressChange` already exists on core (VOD-1,
            // archive/2026-06-08-vod-playback-progress-core).
            //
            // vod-narrating-products-core-rn: also weakly capture `vc` to read
            // `vc.channel?.goods` — the raw, unfiltered products snapshot
            // forwarded as the NEW `products` wire key (see
            // `emitPlaybackProgressChange` above). Same source
            // `productOverlayView.products` iOS core's own
            // `vodActiveProducts(products:position:)` reads.
            vc.onPlaybackProgressChange = { [weak self, weak vc] progress in
                LivebuyRNBridge.shared?.emitPlaybackProgressChange(progress, products: vc?.channel?.goods ?? [])
            }
            // fix-rn-replay-chat-progressive-reveal-core — per-view wiring for the progressive
            // replay-chat-reveal seam, same "module-level singleton emits" precedent as
            // `onPlaybackProgressChange` above (events flow through the module, not the view,
            // because JS sets up `NativeEventEmitter(NativeModules.LivebuyRNBridge)`).
            vc.onReplayChatRevealed = { [weak self] comments in
                LivebuyRNBridge.shared?.emitReplayChatRevealed(comments)
            }
            playerVC = vc
            addSubview(vc.view)
            vc.view.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([
                vc.view.topAnchor.constraint(equalTo: topAnchor),
                vc.view.leadingAnchor.constraint(equalTo: leadingAnchor),
                vc.view.trailingAnchor.constraint(equalTo: trailingAnchor),
                vc.view.bottomAnchor.constraint(equalTo: bottomAnchor),
            ])
        }
        playerVC?.load(videoId: videoId, startAt: startAt)
    }

    func releasePlayer() {
        // Per headless contract: unload() stops PollManager / VideoStatePollManager /
        // sold-out scanner / AVPlayer / clears token. Call it before tearing
        // down the view tree to avoid timer leaks.
        playerVC?.unload()
        playerVC?.view.removeFromSuperview()
        playerVC = nil
        // rb-react-native-subtitle-channel-info-bridge-core — reset the
        // onMomentStateChange dedupe so a later reload of the byte-identical
        // channel is not silently swallowed by a stale pre-teardown snapshot.
        lastChannelInfoSnapshot = nil
        // rn-moment-products-bridge-core — reset alongside, so a later onChannelRefresh
        // (before the next onMomentStateChange) does not carry forward a torn-down session's
        // stale products.
        lastKnownProducts = []
        lastKnownNarratingProduct = nil
        // rn-viewer-count-bridge-core — reset alongside, so a later onChannelRefresh (before the
        // next onMomentStateChange) does not carry forward a torn-down session's stale viewer count.
        lastKnownViewerCount = 0
        // rb-rn-endscreen-live-duration — reset alongside, same rationale.
        lastKnownLiveDurationSeconds = nil
    }

    func play()                    { playerVC?.play() }
    func pause()                   { playerVC?.pause() }
    func setMuted(_ muted: Bool)   { playerVC?.setMuted(muted) }
    func seek(seconds: Double)     { playerVC?.seek(seconds: seconds) }
    // rn-vod-playback-progress-core — control exits, forwarded to core's
    // existing VOD-1 `togglePlayPause()` / `seekBy(_:)`
    // (archive/2026-06-08-vod-playback-progress-core).
    func togglePlayPause()         { playerVC?.togglePlayPause() }
    func seekBy(_ delta: Double)   { playerVC?.seekBy(delta) }
    func sendChat(_ message: String, eventId: NSNumber?) {
        Task {
            try? await playerVC?.sendChat(message: message, eventId: eventId?.intValue)
        }
    }

    // MARK: - New methods per spec §Player Public methods
    func unload() {
        playerVC?.unload()
        // rb-react-native-subtitle-channel-info-bridge-core — same rationale as
        // `releasePlayer()`: `unload()` clears core's `channel` (→ `channel == nil`
        // on the next `onMomentStateChange` publish, which the guard above already
        // no-ops on) without tearing down `playerVC` itself, so a later `load()` on
        // this SAME view reusing the same channel content must not be swallowed by
        // a stale pre-unload snapshot.
        lastChannelInfoSnapshot = nil
        // rn-moment-products-bridge-core — reset alongside, same rationale.
        lastKnownProducts = []
        lastKnownNarratingProduct = nil
        // rn-viewer-count-bridge-core — reset alongside, same rationale.
        lastKnownViewerCount = 0
        // rb-rn-endscreen-live-duration — reset alongside, same rationale.
        lastKnownLiveDurationSeconds = nil
    }
    func skipStart()                                     { playerVC?.skipStart() }
    func cancelAutoNext()                                { playerVC?.cancelAutoNext() }
    func requestEventJoin(eid: Int, keyword: String)     { playerVC?.requestEventJoin(eid: eid, keyword: keyword) }
    // view-cart-event-rn-core: was missing from this forwarding class entirely
    // (the RCTViewManager command handler below already called it, so this was a
    // second, independent compile break in the same feature).
    func requestViewCart(productId: String?)             { playerVC?.requestViewCart(productId: productId) }
    func reportEventStay(eventId: Int, stayTime: NSNumber?) { playerVC?.reportEventStay(eventId: eventId, stayTime: stayTime?.intValue) }
    func requestAwardClaim(winner: NSDictionary, contact: NSDictionary?) {
        guard let w = lbWinnerFromArgs(winner) else { return }
        let input = (contact?["email"] as? String).map { LBAwardClaimInput(email: $0) }
        playerVC?.requestAwardClaim(winner: w, contact: input)
    }
    func minimize()                                      { playerVC?.minimize() }
    func expand()                                        { playerVC?.expand() }

    // active-event-accessor-rn-core: read-only snapshot of the current in-progress
    // live events (直播抽獎「進行中活動」). Delegates to the wrapped VC's public
    // accessor; nil VC (not yet loaded) → empty snapshot.
    func activeEvents() -> [LBActiveEvent]                { playerVC?.activeEvents() ?? [] }

    // mute-preference-persist-across-session-rn-core: read-only current mute
    // state of the wrapped VC's `isMuted` getter. nil VC (not yet loaded) →
    // `false`, matching the SDK's documented unmuted default.
    func isMuted() -> Bool                                { playerVC?.isMuted ?? false }

    // guest-nickname-checkname-on-set-rn: checkName-gated verified nickname set.
    // Delegates to the wrapped VC's public `setGuestNicknameVerified`.
    //
    // guest-nickname-verified-fails-loudly-rn: a nil `playerVC` (view exists, core
    // player not created yet) THROWS. It used to be `try await playerVC?.…`, whose
    // optional chaining made the whole `await` return normally — so the caller was
    // told the nickname had been set when nothing had even been attempted. That was
    // the same defect `guest-nickname-verified-fails-loudly-core` removed inside the
    // core method, duplicated one layer up: with the optional chaining in place, the
    // core fix had ZERO effect on RN.
    //
    // NOTE this deliberately does NOT mirror `activeEvents()` above, which keeps its
    // `?? []` fallback: `activeEvents` is a READ (an empty snapshot is a truthful
    // answer for a player that does not exist yet), while setting a nickname is a
    // WRITE (a write that did not happen must not report success). The two are not
    // the same shape ON PURPOSE — do not "unify" them.
    func setGuestNicknameVerified(_ name: String) async throws {
        guard let vc = playerVC else { throw LBError.nicknameSetPreconditionFailed }
        try await vc.setGuestNicknameVerified(name)
    }

    // MARK: - Sub-component simulate* dispatch (expand-simulate-bridge-parity)
    //
    // Sub-component views (`chatView` / `productOverlayView` / `productListPanel` /
    // `operationPanelView` / `infoPanel` / `endScreenView`) are `internal` on
    // `LivebuyPlayerViewController` (headless — the SDK does not surface the
    // concrete view objects), so a different-module bridge like this one cannot
    // reach them directly. `LivebuyPlayerViewController` instead exposes a public
    // "turnkey action exit" (`perform*`) per sub-component action — see its own
    // "Sub-component host actions (expand-simulate-bridge-parity)" section, whose
    // doc comment names the Flutter plugin bridge as the reference consumer of
    // this exact pattern. Dispatch through those, not the (inaccessible) views.

    // ChatView (3)
    func chatView_simulateSendTap(text: String, eventId: NSNumber?) {
        playerVC?.performSendChat(text: text, eventId: eventId?.intValue)
    }
    func chatView_simulateLoadHistoryTap() {
        playerVC?.performLoadChatHistory()
    }
    func chatView_simulateEventJoinTap(eid: Int, keyword: String) {
        playerVC?.performJoinEvent(eid: eid, keyword: keyword)
    }

    // ProductOverlayView (3)
    func productOverlay_simulateProductTap(_ map: NSDictionary) {
        guard let p = lbProductFromArgs(map) else { return }
        playerVC?.performProductTap(p)
    }
    func productOverlay_simulatePushCardDismiss() {
        playerVC?.performDismissPushCard()
    }
    func productOverlay_simulatePanelToggle() {
        playerVC?.performToggleProductPanel()
    }

    // ProductListPanel (3)
    func productListPanel_simulateProductTap(_ map: NSDictionary) {
        guard let p = lbProductFromArgs(map) else { return }
        playerVC?.performListProductTap(p)
    }
    func productListPanel_simulateAddCart(_ map: NSDictionary, specMap: NSDictionary?) {
        guard let p = lbProductFromArgs(map) else { return }
        let spec = specMap.flatMap { lbSpecFromArgs($0) }
        playerVC?.performAddToCart(p, selectedSpec: spec)
    }
    func productListPanel_simulateRestockNotice(_ map: NSDictionary) {
        guard let p = lbProductFromArgs(map) else { return }
        playerVC?.performListRestockNotice(p)
    }

    // OperationPanelView (10)
    func operationPanel_simulateGoodsTap()           { playerVC?.performGoodsTap() }
    func operationPanel_simulateChatToggleTap()      { playerVC?.performChatToggle() }
    func operationPanel_simulateLikeTap()            { playerVC?.performLike() }
    func operationPanel_simulateShareTap()           { playerVC?.performShare() }
    func operationPanel_simulateSubtitleToggleTap()  { playerVC?.performSubtitleToggle() }
    func operationPanel_simulateServiceLinkTap()     { playerVC?.performServiceLink() }
    func operationPanel_simulateMoreTap()            { playerVC?.performMore() }
    func operationPanel_simulateGuestNameEditTap()   { playerVC?.performGuestNameEdit() }
    func operationPanel_simulateSkipStartTap()       { playerVC?.performSkipStart() }
    func operationPanel_simulateBackToLiveTap()      { playerVC?.performBackToLive() }

    // VideoInfoPanel (5) — `performInfoPanelTabChange` takes the wire string
    // directly ("info" / "notice"); the internal `VideoInfoPanel.Tab` enum this
    // used to reference is not part of the public API.
    func videoInfoPanel_simulateSubscribeTap()       { playerVC?.performInfoPanelSubscribe() }
    func videoInfoPanel_simulateServiceLinkTap()     { playerVC?.performInfoPanelServiceLink() }
    func videoInfoPanel_simulateShopTap()            { playerVC?.performInfoPanelShop() }
    func videoInfoPanel_simulateDismiss()            { playerVC?.performInfoPanelDismiss() }
    func videoInfoPanel_simulateTabChange(tab: String) {
        playerVC?.performInfoPanelTabChange(tab: tab)
    }

    // EndScreenView (2)
    func endScreen_simulateCancelTap() {
        playerVC?.performEndScreenCancel()
    }
    func endScreen_simulateHotItemTap(_ map: NSDictionary) {
        guard let item = lbHotItemFromArgs(map) else { return }
        playerVC?.performEndScreenHotItemTap(item)
    }
}

// MARK: - Bridge deserializers (expand-simulate-bridge-parity)
//
// These convert camelCase bridge args (as serialized by emitProductTap etc.)
// back into SDK model structs. Fields not transmitted by the bridge default
// to zero/empty — adequate for simulate* intent signals that only need to
// trigger the callback chain, not reflect accurate product catalogue data.

private func lbProductFromArgs(_ map: NSDictionary) -> LBProduct? {
    guard let id = map["id"] as? String else { return nil }
    // product-bridge-data-core: stop hardcoding 0/[]. Read the full field set
    // from the camelCase bridge map; only fall back when a key is absent.
    //
    // Built directly via LBProduct's public memberwise init — LBProduct is no
    // longer Decodable (Schema mapping layer migration: public models are
    // produced by Core/Mappers/* from internal Core/DTOs/*, not decoded
    // directly; see the sibling `lbWinnerFromArgs` below, which already does
    // this for LBWinner/LBAward). The old snake_case-JSON-then-JSONDecoder
    // roundtrip predates that migration and no longer compiles.
    return LBProduct(
        id: id,
        goodsNo: map["goodsNo"] as? String ?? "",
        goodsGpn: map["goodsGpn"] as? String ?? "",
        name: map["name"] as? String ?? "",
        price: rnDouble(map["price"]) ?? 0.0,
        priceShow: map["priceShow"] as? String ?? "",
        // originalPrice: nullable — nil when absent, matching LBProduct's own
        // `Double?` field (no synthetic default; distinct from goods-conclusion
        // fields below, which have real init defaults).
        originalPrice: rnDouble(map["originalPrice"]),
        originalPriceShow: map["originalPriceShow"] as? String ?? "",
        stock: rnInt(map["stock"]) ?? 0,
        pic: map["pic"] as? String ?? "",
        photos: rnStringArray(map["photos"]),
        brief: map["brief"] as? String ?? "",
        // add-product-description-core-rn: JS -> native reverse path (simulate* test hook),
        // same missing-key-tolerant style as `brief`.
        description: map["description"] as? String ?? "",
        soldOut: rnIntFlag(map["soldOut"]),
        isHot: rnIntFlag(map["isHot"]),
        isOutSoon: rnIntFlag(map["isOutSoon"]),
        narrateStatus: rnInt(map["narrateStatus"]) ?? 0,
        // Goods conclusion fields (goods-conclusion-fields spec): absent → the
        // SAME defaults LBProduct's own init already applies (a9d13a7).
        canView: rnBool(map["canView"]) ?? true,
        canBuy: rnBool(map["canBuy"]) ?? true,
        isNarrating: rnBool(map["isNarrating"]) ?? false,
        needLabel: rnBool(map["needLabel"]) ?? false,
        label: map["label"] as? String ?? "",
        isAwait: rnIntFlag(map["isAwait"]),
        isAwaitNotice: rnIntFlag(map["isAwaitNotice"]),
        beginTime: rnInt(map["beginTime"]),
        endTime: rnInt(map["endTime"]),
        diversionUrl: map["diversionUrl"] as? String ?? "",
        specifications: lbSpecsFromArray(map["specifications"]),
        specOptions: lbSpecOptionsFromArray(map["specOptions"]),
        // add-product-video-id-core-rn: videoId — nil when absent, letting a
        // host simulate an `other_goods[]`-sourced product via
        // `simulateProductTap`/`simulateAddCart`.
        videoId: map["videoId"] as? String,
        // live-bid-rn-core: missing-key tolerant, same default as LBProduct's own init.
        saleKeyword: map["saleKeyword"] as? String ?? "",
        // flash-sale-goods-fields-rn-core: missing / non-numeric → 0 (LBProduct's own default).
        buyingNum: rnInt(map["buyingNum"]) ?? 0,
        totalBuyingNum: rnInt(map["totalBuyingNum"]) ?? 0,
        limitNum: rnInt(map["limitNum"]) ?? 0
    )
}

private func lbSpecFromArgs(_ map: NSDictionary) -> LBSpec? {
    guard let id = map["id"] as? String else { return nil }
    // Built directly via LBSpec's public memberwise init — see lbProductFromArgs above.
    return LBSpec(
        id: id,
        name: map["name"] as? String ?? "",
        specificationNo: map["specificationNo"] as? String ?? "",
        price: rnDouble(map["price"]) ?? 0.0,
        priceShow: map["priceShow"] as? String ?? "",
        originalPrice: rnDouble(map["originalPrice"]),
        originalPriceShow: map["originalPriceShow"] as? String ?? "",
        stock: rnInt(map["stock"]) ?? 0,
        photos: rnStringArray(map["photos"]),
        saleKeyword: map["saleKeyword"] as? String ?? "",
        buyingNum: rnInt(map["buyingNum"]) ?? 0,
        totalBuyingNum: rnInt(map["totalBuyingNum"]) ?? 0,
        limitNum: rnInt(map["limitNum"]) ?? 0
    )
}

// MARK: - product-bridge-data-core bridge-map value coercion helpers
//
// The RN bridge map may deliver numbers as NSNumber, Bool, or String (e.g.
// `price` is a String per §price 精度). These helpers coerce defensively.

/// `price` / `originalPrice` arrive as String (§price 精度); accept Number too.
/// Returns nil when absent / NSNull / "" / 0 (so `original_price` is omitted →
/// SDK treats as "no original price").
private func rnDouble(_ value: Any?) -> Double? {
    if let s = value as? String { let d = Double(s); return (d == nil || d == 0) ? nil : d }
    if let n = value as? NSNumber { let d = n.doubleValue; return d == 0 ? nil : d }
    return nil
}

private func rnInt(_ value: Any?) -> Int? {
    if let n = value as? NSNumber { return n.intValue }
    if let s = value as? String { return Int(s) }
    return nil
}

/// 0/1 flag — tolerate Bool, Int, or String. Absent → 0.
private func rnIntFlag(_ value: Any?) -> Int {
    if let b = value as? Bool { return b ? 1 : 0 }
    if let n = value as? NSNumber { return n.intValue }
    if let s = value as? String { return Int(s) ?? 0 }
    return 0
}

/// Boolean — tolerate Bool, Int 0/1, or String. Returns nil when absent / NSNull
/// (so goods-conclusion-fields reverse keys are omitted → native default applies).
private func rnBool(_ value: Any?) -> Bool? {
    if let b = value as? Bool { return b }
    if let n = value as? NSNumber { return n.intValue != 0 }
    if let s = value as? String { return s == "true" || s == "1" }
    return nil
}

private func rnStringArray(_ value: Any?) -> [String] {
    return (value as? [Any])?.compactMap { $0 as? String } ?? [String]()
}

/// Build `[LBSpec]` directly from the camelCase `specifications` bridge array
/// (LBSpec's own public memberwise init — see lbProductFromArgs above for why).
private func lbSpecsFromArray(_ value: Any?) -> [LBSpec] {
    guard let arr = value as? [[String: Any]] else { return [] }
    return arr.map { e in
        LBSpec(
            id: e["id"] as? String ?? "",
            name: e["name"] as? String ?? "",
            specificationNo: e["specificationNo"] as? String ?? "",
            price: rnDouble(e["price"]) ?? 0.0,
            priceShow: e["priceShow"] as? String ?? "",
            originalPrice: rnDouble(e["originalPrice"]),
            originalPriceShow: e["originalPriceShow"] as? String ?? "",
            stock: rnInt(e["stock"]) ?? 0,
            photos: rnStringArray(e["photos"]),
            saleKeyword: e["saleKeyword"] as? String ?? "",
            buyingNum: rnInt(e["buyingNum"]) ?? 0,
            totalBuyingNum: rnInt(e["totalBuyingNum"]) ?? 0,
            limitNum: rnInt(e["limitNum"]) ?? 0
        )
    }
}

/// Build `[LBSpecOption]` directly from the camelCase `specOptions` bridge array.
/// `LBSpecOption` is still `Decodable`, but has a public memberwise init too
/// (for exactly this cross-platform-bridge use case) — used here for
/// consistency with `lbSpecsFromArray` rather than mixing construction styles.
private func lbSpecOptionsFromArray(_ value: Any?) -> [LBSpecOption] {
    guard let arr = value as? [[String: Any]] else { return [] }
    return arr.map { e in
        LBSpecOption(name: e["name"] as? String ?? "", child: rnStringArray(e["child"]))
    }
}

private func lbHotItemFromArgs(_ map: NSDictionary) -> LBHotItem? {
    guard let id = map["id"] as? String else { return nil }
    // duration is a formatted string (e.g. "38:36"); watchNum is NOT in the model
    // (CLAUDE.md invariant: not present in API hot[] response). Built directly
    // via LBHotItem's public memberwise init — see lbProductFromArgs above.
    return LBHotItem(
        id: id,
        cover: map["cover"] as? String ?? "",
        title: map["title"] as? String ?? "",
        duration: map["duration"] as? String ?? "00:00"
    )
}

private func lbWinnerFromArgs(_ map: NSDictionary) -> LBWinner? {
    guard let id = map["id"] as? String else { return nil }
    let awardMap = map["award"] as? NSDictionary
    let award = LBAward(
        type: awardMap?["type"] as? String ?? "",
        code: awardMap?["code"] as? String ?? "",
        name: awardMap?["name"] as? String ?? "")
    return LBWinner(id: id,
                    eventId: (map["eventId"] as? Int) ?? 0,
                    title: map["title"] as? String ?? "",
                    award: award)
}

// MARK: - LivebuyPlayerViewManager — RCTViewManager

@objc(LivebuyPlayerViewManager)
final class LivebuyPlayerViewManager: RCTViewManager {

    override static func requiresMainQueueSetup() -> Bool { return true }

    override func view() -> UIView! {
        return LivebuyPlayerRNView()
    }

    private func withView(tag: NSNumber, block: @escaping (LivebuyPlayerRNView) -> Void) {
        // UIKit view lookup and manipulation must happen on the main thread.
        DispatchQueue.main.async {
            guard let view = self.bridge.uiManager.view(forReactTag: tag) as? LivebuyPlayerRNView else { return }
            block(view)
        }
    }

    // rn-player-load-initial-seek-core: `startAt` mirrors the `.m`
    // `RCT_EXTERN_METHOD` declaration's fixed 2nd positional arg — the JS
    // side always sends it (`null` when there is no initial-seek value).
    // rn-ios-bridge-arg-types-core: declared `id` in the `.m` (RN rejects a
    // nullable `NSNumber *`), so it arrives as `Any?` and is unwrapped here.
    @objc func load(_ reactTag: NSNumber, videoId: String, startAt: Any?) {
        let seconds = LivebuyRNBridge.optionalNumberArg(startAt)?.doubleValue
        withView(tag: reactTag) { $0.load(videoId: videoId, startAt: seconds) }
    }

    // Legacy command name preserved as alias for backward compat (pre-headless RN
    // bridge called `release` for cleanup on unmount). New code should use `unload`.
    @objc func release(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.releasePlayer() }
    }

    @objc func unload(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.unload() }
    }

    @objc func play(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.play() }
    }

    @objc func pause(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.pause() }
    }

    @objc func setMuted(_ reactTag: NSNumber, muted: Bool) {
        withView(tag: reactTag) { $0.setMuted(muted) }
    }

    @objc func seek(_ reactTag: NSNumber, seconds: Double) {
        withView(tag: reactTag) { $0.seek(seconds: seconds) }
    }

    // rn-vod-playback-progress-core — control exits (core `togglePlayPause()`
    // / `seekBy(_:)` already exist; Android's do NOT yet, so this is iOS-only —
    // see design.md D6).
    @objc func togglePlayPause(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.togglePlayPause() }
    }

    @objc func seekBy(_ reactTag: NSNumber, delta: Double) {
        withView(tag: reactTag) { $0.seekBy(delta) }
    }

    // rn-ios-bridge-arg-types-core: optional number declared `id` in the `.m` (see `load`).
    @objc func sendChat(_ reactTag: NSNumber, message: String, eventId: Any?) {
        let eventId = LivebuyRNBridge.optionalNumberArg(eventId)
        withView(tag: reactTag) { $0.sendChat(message, eventId: eventId) }
    }

    // MARK: - New commands per spec §Player Public methods

    @objc func skipStart(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.skipStart() }
    }

    @objc func cancelAutoNext(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.cancelAutoNext() }
    }

    @objc func requestEventJoin(_ reactTag: NSNumber, eid: NSNumber, keyword: String) {
        withView(tag: reactTag) { $0.requestEventJoin(eid: eid.intValue, keyword: keyword) }
    }

    // view-cart-event-rn-core: 查看購物車 CTA → core seam (emit VIEW_CART).
    @objc func requestViewCart(_ reactTag: NSNumber, productId: String?) {
        withView(tag: reactTag) { $0.requestViewCart(productId: productId) }
    }

    // rn-ios-bridge-arg-types-core: optional number declared `id` in the `.m` (see `load`).
    @objc func reportEventStay(_ reactTag: NSNumber, eventId: NSNumber, stayTime: Any?) {
        let stayTime = LivebuyRNBridge.optionalNumberArg(stayTime)
        withView(tag: reactTag) { $0.reportEventStay(eventId: eventId.intValue, stayTime: stayTime) }
    }

    @objc func requestAwardClaim(_ reactTag: NSNumber, winner: NSDictionary, contact: NSDictionary?) {
        withView(tag: reactTag) { $0.requestAwardClaim(winner: winner, contact: contact) }
    }

    @objc func minimize(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.minimize() }
    }

    @objc func expand(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.expand() }
    }

    // MARK: - Sub-component simulate* commands (expand-simulate-bridge-parity)

    // ChatView
    // rn-ios-bridge-arg-types-core: optional number declared `id` in the `.m` (see `load`).
    @objc func chatView_simulateSendTap(_ reactTag: NSNumber, text: String, eventId: Any?) {
        let eventId = LivebuyRNBridge.optionalNumberArg(eventId)
        withView(tag: reactTag) { $0.chatView_simulateSendTap(text: text, eventId: eventId) }
    }
    @objc func chatView_simulateLoadHistoryTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.chatView_simulateLoadHistoryTap() }
    }
    @objc func chatView_simulateEventJoinTap(_ reactTag: NSNumber, eid: NSNumber, keyword: String) {
        withView(tag: reactTag) { $0.chatView_simulateEventJoinTap(eid: eid.intValue, keyword: keyword) }
    }

    // ProductOverlayView
    @objc func productOverlay_simulateProductTap(_ reactTag: NSNumber, product: NSDictionary) {
        withView(tag: reactTag) { $0.productOverlay_simulateProductTap(product) }
    }
    @objc func productOverlay_simulatePushCardDismiss(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.productOverlay_simulatePushCardDismiss() }
    }
    @objc func productOverlay_simulatePanelToggle(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.productOverlay_simulatePanelToggle() }
    }

    // ProductListPanel
    @objc func productListPanel_simulateProductTap(_ reactTag: NSNumber, product: NSDictionary) {
        withView(tag: reactTag) { $0.productListPanel_simulateProductTap(product) }
    }
    @objc func productListPanel_simulateAddCart(_ reactTag: NSNumber, product: NSDictionary, spec: NSDictionary?) {
        withView(tag: reactTag) { $0.productListPanel_simulateAddCart(product, specMap: spec) }
    }
    @objc func productListPanel_simulateRestockNotice(_ reactTag: NSNumber, product: NSDictionary) {
        withView(tag: reactTag) { $0.productListPanel_simulateRestockNotice(product) }
    }

    // OperationPanelView
    @objc func operationPanel_simulateGoodsTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.operationPanel_simulateGoodsTap() }
    }
    @objc func operationPanel_simulateChatToggleTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.operationPanel_simulateChatToggleTap() }
    }
    @objc func operationPanel_simulateLikeTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.operationPanel_simulateLikeTap() }
    }
    @objc func operationPanel_simulateShareTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.operationPanel_simulateShareTap() }
    }
    @objc func operationPanel_simulateSubtitleToggleTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.operationPanel_simulateSubtitleToggleTap() }
    }
    @objc func operationPanel_simulateServiceLinkTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.operationPanel_simulateServiceLinkTap() }
    }
    @objc func operationPanel_simulateMoreTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.operationPanel_simulateMoreTap() }
    }
    @objc func operationPanel_simulateGuestNameEditTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.operationPanel_simulateGuestNameEditTap() }
    }
    @objc func operationPanel_simulateSkipStartTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.operationPanel_simulateSkipStartTap() }
    }
    @objc func operationPanel_simulateBackToLiveTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.operationPanel_simulateBackToLiveTap() }
    }

    // VideoInfoPanel
    @objc func videoInfoPanel_simulateSubscribeTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.videoInfoPanel_simulateSubscribeTap() }
    }
    @objc func videoInfoPanel_simulateServiceLinkTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.videoInfoPanel_simulateServiceLinkTap() }
    }
    @objc func videoInfoPanel_simulateShopTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.videoInfoPanel_simulateShopTap() }
    }
    @objc func videoInfoPanel_simulateDismiss(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.videoInfoPanel_simulateDismiss() }
    }
    @objc func videoInfoPanel_simulateTabChange(_ reactTag: NSNumber, tab: String) {
        withView(tag: reactTag) { $0.videoInfoPanel_simulateTabChange(tab: tab) }
    }

    // EndScreenView
    @objc func endScreen_simulateCancelTap(_ reactTag: NSNumber) {
        withView(tag: reactTag) { $0.endScreen_simulateCancelTap() }
    }
    @objc func endScreen_simulateHotItemTap(_ reactTag: NSNumber, item: NSDictionary) {
        withView(tag: reactTag) { $0.endScreen_simulateHotItemTap(item) }
    }
}
