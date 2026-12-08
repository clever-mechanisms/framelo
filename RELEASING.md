# Releasing Framelo

This repository now uses `electron-builder` + `electron-updater` for macOS auto-updates.

> [!NOTE]
> Auto-updates are enabled in `electron/updaterFeed.ts` (`FRAMELO_RELEASE_FEED_UNAVAILABLE = false`) and target GitHub Releases on `clever-mechanisms/framelo` (`latest-mac.yml` for stable releases, `beta-mac.yml` for prereleases). Set `FRAMELO_DISABLE_AUTO_UPDATES=1` to disable update checks in automated test runs.

For this Electron app, that is the right path instead of wiring Sparkle.framework directly. On macOS, `electron-updater` handles the release metadata and update flow that Sparkle would otherwise cover in a native app, using GitHub Releases as the feed.

## What the release workflow does

When you publish a GitHub release tagged like `v0.1.0`, `.github/workflows/release.yml` will:

- validate that `package.json` is also `0.1.0`
- build signed macOS x64 and arm64 artifacts (bundle ID `dev.clevermechanisms.Framelo`, UTI `dev.clevermechanisms.Framelo.project`)
- build the native Swift helpers and architecture-matched `whisper-cli` runtime on each runner
- notarize the macOS builds
- merge the dual-architecture `latest-mac.yml` metadata into one release asset
- publish installer artifacts and auto-update metadata files to the GitHub release
- dispatch the Homebrew tap workflow after the release assets are available

The packaged app then checks GitHub Releases for `latest-mac.yml` (`beta-mac.yml` for prereleases).

## Required GitHub secrets

### macOS signing and notarization

Set these repository secrets:

- `APPLE_SIGNING_CERTIFICATE_P12_BASE64`
- `APPLE_SIGNING_CERTIFICATE_PASSWORD`
- `APPLE_ID`
- `APPLE_APP_SPECIFIC_PASSWORD`
- `APPLE_TEAM_ID` (Clever Mechanisms Apple Developer Team ID: `PCZ6F8Q9DZ`)

`APPLE_SIGNING_CERTIFICATE_P12_BASE64` must be a base64-encoded `.p12` export of a `Developer ID Application` certificate. For local signed/notarized builds, `electron-builder` also supports a `notarytool` keychain profile via `APPLE_KEYCHAIN_PROFILE` (plus optional `APPLE_KEYCHAIN`).

If the certificate you currently have is only `Apple Development`, that is not enough for public notarized releases and auto-update distribution. You need `Developer ID Application`.

To export and encode the certificate:

```bash
security export -k ~/Library/Keychains/login.keychain-db -t identities -f pkcs12 -P "YOUR_P12_PASSWORD" -o framelo-mac-signing.p12
base64 < framelo-mac-signing.p12 | pbcopy
```

Paste the copied base64 into `APPLE_SIGNING_CERTIFICATE_P12_BASE64` and the export password into `APPLE_SIGNING_CERTIFICATE_PASSWORD`.

### Homebrew tap automation

Set this repository secret if you want the cask PR to open automatically:

- `HOMEBREW_TAP_TOKEN`

Repository variables:

- `HOMEBREW_TAP_REPO` (required unless the `tap_repo` input is passed; there is no default tap)
- `HOMEBREW_TAP_AUTO_MERGE` (optional)

## Release flow

1. Bump `package.json` to the version you want to ship.
2. Commit and push that version.
3. Create a Git tag in the form `vX.Y.Z`.
4. Create and publish a GitHub release for that tag. Prefer the helper so custom notes are prepended while GitHub still generates the contributor section:

```bash
npm run release:create -- --tag v0.1.0 --title "v0.1.0" --notes-file ./release-notes.md
```

For prereleases:

```bash
npm run release:create -- --tag v0.1.0-beta.1 --title "v0.1.0 beta-1" --prerelease --notes-file ./release-notes.md
```

This uses `gh release create --generate-notes`, which keeps GitHub's generated change summary and contributor list instead of replacing it with a fully manual release body.

5. The `Publish Release` workflow builds, signs, notarizes, uploads, and publishes update metadata.

That is the normal path if you want “click new release and let CI do the rest.”

## Rebuilding an existing release

If you need to rerun publishing for an existing tag, use the manual dispatch for `.github/workflows/release.yml` and provide the existing tag.

## Notes

- macOS auto-updates require the `zip` target in addition to `dmg`, because `latest-mac.yml` is generated from the zipped build.
- macOS arm64 and x64 builds both publish updater zips, and the release workflow merges them into one `latest-mac.yml` so `electron-updater` can choose the correct architecture automatically.
- The release workflow publishes versioned artifact names so the generated update metadata matches the uploaded files.
- `build.yml` is intentionally forced to `--publish never` so ad hoc CI builds do not accidentally upload to a draft release.
- Local dual-arch packaging (`npm run build:mac`) sets `WHISPER_RUNTIME_ARCHS=all` so both `darwin-arm64` and `darwin-x64` `whisper-cli` runtimes are staged (requires CMake, e.g. `brew install cmake`). Single-arch CI release jobs set `WHISPER_RUNTIME_ARCHS` to their runner architecture and ensure CMake is available before compiling.
