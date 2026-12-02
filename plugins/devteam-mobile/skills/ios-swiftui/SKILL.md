---
name: ios-swiftui
description: Native iOS work with Swift and SwiftUI from the command line — xcodebuild build/test, simulators (simctl), screenshots, SwiftUI architecture and accessibility conventions, signing/TestFlight notes. Use for ios-profile tasks (engineer, tech-lead, qa, design-lead). Not for web or React Native.
---

# iOS with Swift/SwiftUI (CLI-first)

## Discover, build, test

```bash
xcodebuild -list                                   # schemes, targets, configurations
xcrun simctl list devices available                # pick one simulator and keep it (record in docs/tech/ios.md)
xcodebuild -scheme App -destination 'platform=iOS Simulator,name=iPhone 16' build
xcodebuild -scheme App -destination 'platform=iOS Simulator,name=iPhone 16' test \
  -resultBundlePath .build/TestResults.xcresult -only-testing:AppTests        # unit first, UI tests separately
xcrun xcresulttool get test-results summary --path .build/TestResults.xcresult   # Xcode 16+; older: xcresulttool get --format json
swift test                                          # Swift packages
```

- Always run through the kit's `quiet.mjs`, because xcodebuild output is huge. Add `-quiet` too.
- Use a workspace when one exists: `-workspace App.xcworkspace`.
- Pin the simulator name and OS in `docs/tech/ios.md` §Run, so every agent tests the same target.
- `swiftlint` and `swift-format` only if the repo already uses them. Don't add tools without an ADR.

## Simulator QA

```bash
xcrun simctl boot "iPhone 16" || true
xcrun simctl install booted path/to/App.app
xcrun simctl launch booted com.example.app
xcrun simctl io booted screenshot qa/TASK-9-home.png     # ≤2 screenshots per task
xcrun simctl ui booted appearance dark                   # only for theming tasks
xcrun simctl status_bar booted override --time 9:41      # clean screenshots
```

Check Dynamic Type (the largest accessibility size), VoiceOver labels (accessibility audits in UI tests: `try app.performAccessibilityAudit()`, Xcode 15+), dark mode only when the task is about it, and landscape only if the app supports it.

## SwiftUI conventions (simplest that works)

- State: `@State` is local. Use `@Observable` classes (iOS 17+) for shared models, otherwise `ObservableObject`/`@StateObject`. Pass dependencies in explicitly; no singletons beyond the app's composition root.
- Navigation: `NavigationStack` with value-based `navigationDestination`. One router type only if the app already has one.
- Concurrency: `async/await` and `@MainActor` for UI-facing models. No callbacks or Combine in new code unless the module already uses them. Respect Swift 6 strict concurrency if it's on.
- Networking: `URLSession` plus `Codable`. Errors map to user-facing states (loading, empty, error, content) and every one of them is rendered.
- Persistence: SwiftData (iOS 17+) or the existing store. Migrations are risk:high.
- Keychain for secrets and tokens, never `UserDefaults`. ATS stays on.
- Accessibility: every interactive element has a label, targets are ≥44×44 pt, Dynamic Type is supported (no fixed font sizes), and contrast follows the HIG.
- Previews: a `#Preview` per view state helps design review cheaply.

## Signing and release (tech-lead, risk:high)

- Never commit certificates, provisioning profiles or `.p8` keys. Use automatic signing locally. CI uses `xcodebuild -allowProvisioningUpdates` with an App Store Connect API key from secrets.
- Archive: `xcodebuild -scheme App -configuration Release -archivePath build/App.xcarchive archive`, then `-exportArchive -exportOptionsPlist ExportOptions.plist`.
- TestFlight upload goes through `xcrun altool`/Transporter or `fastlane` if the repo uses it. It's a human-approved step.
- App Store review checklist in the runbook: privacy manifest (`PrivacyInfo.xcprivacy`), required-reason APIs, permission strings, account deletion if accounts exist, and sign-in with Apple if third-party login exists.
