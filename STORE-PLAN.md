# Quran Memorizer — plan

## Now: free test version (0.9)
- Web: `www/` → GitHub Pages (workflow `pages.yml`). Works on iPhone + Android (Add to Home Screen).
- Android test app: workflow `android.yml` builds `QuranMemorizer-test.apk` on every push and attaches it
  to the `android-test` release. Signed with the PUBLIC test key in `android/test-signing/` (test only).
- `www/config.js`: `paidMode: false` = everything free. Open the app with `#paid-preview` to see the lock screen.

## Later: store version (1.0) — Option B
Price model: everything free for 30 days from first launch, then a one-time $5 in-app purchase
("full_unlock", non-consumable) unlocks Repeat ayah, pause between repeats and the Hold button.
Listening, colours, speed and search stay free.

Steps
1. Permission for audio/timings from Quran.com / Quran Foundation for a paid app (and their official API if required).
2. Google Play Console account ($25 one time). Apple Developer Program ($99/year) for iPhone.
3. In each store create the in-app product `full_unlock` at $5.
4. Add the purchase plugin (e.g. RevenueCat `@revenuecat/purchases-capacitor` or `cordova-plugin-purchase`),
   set `window.StorePurchase = {buy, restore}` and `paidMode: true` in `www/config.js`.
5. Store trial start in native storage (survives app updates) and re-check the purchase with the store on launch.
6. Background audio when the screen is off (native media plugin) and lock-screen controls.
7. Release signing key for Play (secret, never committed) → build `bundleRelease` (.aab) → upload.
8. iPhone: build in Xcode (Mac) or a macOS GitHub Actions runner with Apple certificates → TestFlight → App Store.
9. Store listing: icon (`store-icon-512.png`), screenshots, description, privacy policy page
   (app collects no personal data; settings stay on the device).
