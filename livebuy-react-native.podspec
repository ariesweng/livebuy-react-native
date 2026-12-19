require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name         = "livebuy-react-native"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.description  = package["description"]
  s.homepage     = package["repository"]["url"]
  s.license      = { :type => "UNLICENSED", :text => "Proprietary — Livebuy. All rights reserved." }
  s.authors      = { "Livebuy" => "team@livebuy.tv" }
  s.platforms    = { :ios => "14.0" }
  s.swift_version = "5.9"
  s.source       = { :git => package["repository"]["url"], :tag => "#{s.version}" }

  # RN native bridge sources:
  #   • LivebuyRNBridge.swift / .m — the RCTEventEmitter module (classic bridge:
  #     RCT_EXTERN_MODULE / RCT_EXTERN_METHOD in the .m, Swift impl alongside).
  #   • Livebuy{Player,Widget,FloatingWidget}ViewManager.swift — the RCTViewManagers.
  s.source_files = "ios/**/*.{h,m,mm,swift}"

  # React runtime. This classic (non-TurboModule) bridge only needs React-Core —
  # RCTEventEmitter / RCTViewManager / RCTBridgeModule all live there. React-Core
  # is present under both the old and new architecture, so this stays broadly
  # compatible (incl. the sample's pinned RN 0.73). This dependency is sufficient
  # for `react-native config` autolink DETECTION + `pod install` to SUCCEED.
  s.dependency "React-Core"

  # ───────────────────────────────────────────────────────────────────────────
  # Core headless SDK — DECIDED: plan B (ios-core-cocoapods-podspec-distribution).
  #
  # The Swift bridge `import LivebuySDK` and calls `Livebuy.configure(...)`, so
  # this pod must link the core `LivebuySDK` XCFramework to fully COMPILE. The
  # core is now published as a CocoaPods pod (livebuy-ios-sdk/LivebuySDK.podspec —
  # a vendored LivebuySDK.xcframework + the pinned AWS IVS 1.52.0 engine),
  # mirroring the SwiftPM dist. Declared here so autolink pulls it transitively:
  # Floor stays `~> 4.40` in rn-flutter-release-prep-rn-2-21-1-flutter-2-24-1 (4.40.1 is a patch: core `show_stock` missing-value default now visible, no symbol gap; the Android pin and README recommend 4.40.1).
  # `~> 4.40` = CocoaPods optimistic operator, [4.40.0, 5.0.0) — floor raised from 4.39 (rn-flutter-release-prep-rn-2-21-0-flutter-2-24-0): 4.40.0 only adds Thai `th-TH` (additive, no symbol gap);
  # raised so RN hosts receive Thai on the native side (device language `th` → `th-TH`, Thai chat-room phrases, request `lang=th-TH`).
  # Previous floor 4.39 — `~> 4.39` = [4.39.0, 5.0.0). Floor raised from `4.36` (rn-flutter-release-prep-rn-2-20-0-flutter-2-23-0)
  # so RN hosts receive the 4.39.0 core behaviour (foreground `/sdk/config` refresh, null-tolerant `/sdk/widget/live` URLs); not a symbol gap —
  # 4.37.0–4.39.0 are additive in core. Previous floor `4.36`, raised from `4.35`
  # (rn-native-pin-4-36-0-core) because the bridge calls `Livebuy.reportComment` / `blockUser` / `unblockUser` /
  # `fetchBlockedUsers` / `isOwnAuthorKey`, reads `sdkConfig.moderation`, `LBComment.id` / `author` / `aiName`,
  # `LBPushMsg.author` / `aiName`, `LBPinnedMessage.author` and `LBMessageKind.greeting`, which exist only from iOS SDK 4.36.0
  # (sdk-comment-moderation-ios-core and siblings). Previous floor `4.35`, raised from `4.33`
  # (rn-native-pin-4-35-0-core) because the bridge's `configureWithAccessToken` calls
  # `Livebuy.configure(accessTokenProvider:shopId:memberId:memberName:…)` and uses `LBAccessToken` /
  # `LBAccessTokenRequest` (sdk-access-token-rn-core), which exist only from iOS SDK 4.35.0
  # (sdk-access-token-ios-core, sdk-access-token-initial-member-ios-core). Previous floor `4.33`, raised from `4.32`
  # (resume-after-intercept-rn-core) because the bridge's `resumeAfterIntercept` calls
  # `Livebuy.resumeAfterIntercept()`, which exists only from iOS SDK 4.33.0
  # (resume-after-intercept-ios-core). Previous floor `4.32`, raised from `4.30`
  # (bridge-native-pin-4-32-0-core) because the bridge calls `Livebuy.placeBid` / `confirmBidWin` and
  # reads the flash-sale fields, which exist only from iOS SDK 4.32.0 (live-bid-ios-core,
  # flash-sale-goods-fields-ios-core). Previous floor `4.30`, raised from `4.29`
  # (bridge-native-pin-4-30-0-core) so the drop-in auto-close on `advance_exhausted` gets the core
  # that emits it (vod-advance-skip-unplayable-ios-core; behavior floor, the bridge also compiles
  # against 4.29.0). Previous floor `4.29` (bridge-native-pin-4-29-0-core) because the bridge's `getLanguage` now reads
  # `Livebuy.currentLanguage`, which exists only from iOS SDK 4.29.0
  # (i18n-language-source-ios-core). Previous floor `4.28` (vod-end-loop-rn-core): the bridge
  # passes `vodEndBehavior:` to `Livebuy.configure(...)` and uses `LBVodEndBehavior`, which exist
  # only from iOS SDK 4.28.0 (vod-end-loop-ios-core). (Earlier floor history: `4.0` → `4.23` for
  # `Livebuy.retryPendingAction(token:)`, rn-auth-required-pending-action-retry-core.) Note 4.28.0
  # also changes the core default to replay a finished VOD / 回放 (loop); the bridge forwards the
  # JS `vodEndBehavior` option so hosts can pick `'advance'`. The major line is still aligned to the major
  # boundary introduced by the 2026-07-16 brand-casing rename (commit c140f4bf,
  # `LiveBuySDK`/`LiveBuyPlayerView` -> `LivebuySDK`/`LivebuyPlayerView`), mirroring
  # the SwiftPM `from: "4.0.0"` guidance in docs/handoff/ios-partner-integration-quickstart.md.
  # Any bound published before that commit (e.g. the prior `~> 3.1`) resolves to
  # pre-rename class names and fails this bridge's `import LivebuySDK` line. This bound
  # is a point-in-time snapshot of "current major line", not a lock on one version — it
  # will need bumping again if core ever cuts a new major; don't assume `4.0` stays the
  # answer forever.
  s.dependency "LivebuySDK", "~> 4.40"
  #
  # RESOLUTION — the consumer's Podfile MUST make the `LivebuySDK` pod findable
  # (exactly like SwiftPM consumers add `.package(url:)`, or the Android SDK's
  # Pages Maven repo). There is currently NO public CocoaPods spec repo, so:
  #   • release-attached podspec (the supported integration path — attached to each dist release;
  #     substitute the release tag for whatever the current published version is —
  #     this URL pattern, not the specific version number, is what's stable):
  #       pod "LivebuySDK", :podspec =>
  #         "https://github.com/ariesweng/livebuy-ios-sdk/releases/download/<current release tag>/LivebuySDK.podspec"
  #   • local dev only (Livebuy-internal monorepo checkout):
  #       pod "LivebuySDK", :podspec => "<repo>/livebuy-ios-sdk/LivebuySDK.podspec"
  #
  # Without either, CocoaPods falls back to its default trunk source and resolves
  # whatever pod is published there under the name `LivebuySDK`. Livebuy does not
  # currently own that name on trunk, so a missing `:podspec` line is NOT a safe
  # failure: if someone else registers `LivebuySDK` on trunk, `pod install` would
  # install their pod. The host Podfile MUST therefore declare the core source
  # explicitly — the `:podspec` line above (or a Livebuy spec repo listed first in
  # the Podfile's `source` lines).
  # ───────────────────────────────────────────────────────────────────────────
end
