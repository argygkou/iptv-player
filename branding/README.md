# Branding

`app-icon.svg` is the source for the Windows and Mac icons and the in-app logo. `app-icon-ios.svg` is the same
design without the transparent margin and rounded corners, because iOS rounds the corners itself. To regenerate
after editing them:

1. Render each to a 1024x1024 PNG (`app-icon.svg` with a transparent background).
2. `npm run tauri icon <app-icon png> -- -o src-tauri/icons`, then delete the generated `android/`, `ios/` and
   `64x64.png`.
3. `npm run tauri icon <app-icon-ios png> -- -o <a temporary folder>` and copy its `ios/*.png` to
   `src-tauri/icons/ios/`. `npm run ios:init` and `npm run ios:install` copy them into the Xcode project, which
   `tauri ios init` otherwise fills with Tauri's logo.
4. Copy `src-tauri/icons/icon.ico` to `public/favicon.ico` and `app-icon.svg` to `public/logo.svg` (the in-app
   logo).
