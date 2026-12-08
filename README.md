<p align="center">
  <img src="public/app-icons/framelo-256.png" width="128" height="128" alt="Framelo app icon: a vermilion folded-ribbon F on an ivory tile">
</p>

<h1 align="center">Framelo</h1>

![A Framelo export: a task board app in a macOS window frame on a blue wallpaper. The camera zooms in as the cursor clicks New task, follows the typing with the keys shown on screen, then the card is dragged to Done](.github/assets/showcase.webp)

<p align="center">
  <img src=".github/assets/editor.webp" width="720" alt="The Framelo editor: a saved look switches the background to a dark gradient, the macOS window frame is added from the Look panel, then playback runs with the suggested zooms on the timeline">
</p>

**Screen recordings that look edited, without editing them.**

Framelo is a desktop screen recorder and editor for demos, walkthroughs and product videos. Record a window or a whole display, and the editor adds the polish for you: zooms that follow your clicks, a smooth cursor, a background and frame around your app, captions and the keys you pressed. Tweak anything on the timeline, then export an MP4 or a GIF.

Built with Electron, React and PixiJS for macOS. Free and open source, local only: no account, no cloud, no analytics.

[Website](https://getframelo.app) · [Getting started](#getting-started) · [Features](#features) · [Requirements](#requirements) · [Privacy](#privacy) · [Building](#building-from-source)

> [!NOTE]
> Framelo is a fork of [**Recordly**](https://github.com/webadderallorg/Recordly) by [webadderall](https://github.com/webadderall), released under AGPL-3.0, and keeps that license. Framelo removes Recordly's cloud sign-in and sharing, cuts its idle CPU and memory use on macOS, redesigns the interface, and adds features ported from [Cap](https://github.com/CapSoftware/Cap). See [Credits](#credits-and-license).

## Why Framelo?

A raw screen recording is hard to watch: the important part is small, the cursor jitters, and the video ends at the edge of your desktop. Fixing that usually means a motion designer or an afternoon with keyframes.

Framelo records the cursor and your clicks next to the video, so the editor already knows where the action is. Suggested zooms land on every click, the cursor glides instead of jumping, and a saved look puts your recording on a wallpaper with padding, rounded corners and a shadow in one click. Most videos are ready to export the moment you stop recording.

## Features

| | What you get |
| --- | --- |
| **Recording** | A floating bar to record a display or a single window, with microphone, system audio, camera and a countdown. Pause, restart or discard while recording, and start or stop from any app with global shortcuts. Recordings survive a crash and can be recovered at the next launch. |
| **Automatic zooms** | Zooms suggested from your clicks, played by a spring camera with motion blur. Add, move or retime them on the timeline, and set the depth and focus per zoom. |
| **Cursor** | A redrawn cursor in macOS, Tahoe or Windows 11 style, with smoothing, motion blur, click effects, press-down, sway, hiding when idle and a clean loop for GIFs. |
| **Look** | One-click saved looks; wallpapers, gradients, colors or a video behind the recording; padding, corners, shadow and border; macOS, Windows, browser and MacBook frames; color grading presets and film grain. |
| **Camera** | Your webcam as a circle, rounded or square bubble, mirrored, positioned and sized freely, optionally scaling with the zoom. |
| **Captions and transcript** | Captions generated on your Mac or PC with Whisper. Edit the video by deleting words from the transcript, and remove silences and filler words in one pass. |
| **Keys and text** | The keys you pressed shown on screen, as shortcuts, special keys or full typing. Animated titles and text, images, shapes and arrows as annotations. |
| **Timeline** | Named tracks for the video, zooms, annotations and audio. Split, trim, delete, speed up or slow down sections, add music or voice-over, blur, pixelate or spotlight areas with keyframed masks, and clean up voice audio. |
| **Export** | MP4 or GIF, picked by destination (YouTube, X or LinkedIn, Reels and Shorts, best quality) or set by hand. Copy the file to the clipboard when it's done. |
| **Library** | Every recording and project in one place, with folders and search. Projects save as `.frame` files that keep every edit (older `.framelo` projects still open). |
| **Everywhere** | Light and dark appearance, customizable shortcuts, and the interface in 18 languages. |

## Getting started

### Install

Download the macOS installer from [getframelo.app](https://getframelo.app) or the [Releases](https://github.com/clever-mechanisms/framelo/releases) page, or [build it from source](#building-from-source).

### Record

<p align="center">
  <img src=".github/assets/recorder.webp" width="640" alt="The Framelo recording bar floating over a desktop: a microphone is picked from its menu, Record starts the timer, the recording is paused and resumed, then Stop and edit">
</p>

1. Open Framelo. The first time, it asks for the permissions recording needs: Screen Recording and Accessibility.
2. On the recording bar, choose **Screen** or a window, and turn on the microphone, system audio or camera if you want them.
3. Click **Record**. Pause, restart or discard from the bar; **Stop and edit** opens the editor.

### Edit and export

The editor opens with zooms already suggested and your default look applied. Pick another look, adjust zooms and cuts on the timeline, add captions from the **Captions** tab, then click **Export** and choose where the video is going.

| Shortcut | Action |
| --- | --- |
| `Space` | Play or pause. |
| `Z` | Add a zoom at the playhead. |
| `C` | Split the clip at the playhead. |
| `A` | Add text or a shape. |
| `⌘D` | Delete the selection. |
| `⌘,` | Preferences. |

Every editor shortcut can be changed in **Preferences → Keyboard shortcuts**.

## Requirements

macOS 14 Sonoma or later, on Apple silicon or Intel. Framelo records with ScreenCaptureKit, and the real cursor is hidden from the recording.

## Privacy

Framelo works offline and keeps everything on your computer. There is no account, no analytics and no upload.

- **Recordings and projects:** Framelo's recordings and projects folders on this computer; Preferences shows where they are and lets you move them.
- **Settings:** the app's own data folder, `~/Library/Application Support/Framelo`.
- **Network:** the captions model (Whisper small, about 460 MB) downloads from Hugging Face only when you first turn on captions, and the app reads a short announcements file from this repository.

## Building from source

Requirements: a Mac, Node.js 22 and npm, plus Xcode Command Line Tools (`xcode-select --install`) for the native capture helpers.

```sh
git clone https://github.com/clever-mechanisms/framelo.git
cd framelo
npm install
npm run dev            # run from source
npm run build:mac      # packaged app in release/
```

A Mac build you made yourself isn't notarized, so macOS may refuse to open it after you copy it to another Mac. Remove the quarantine flag there with `xattr -rd com.apple.quarantine /Applications/Framelo.app`.

### Checks

```sh
npm run typecheck
npm run lint
npm run i18n:check
npm test               # unit tests (Vitest)
npm run test:ui        # interface tests (Playwright, renderer only)
```

### README animations

The animations above are filmed from Framelo itself. `scripts/make-readme-animations.sh` renders a made-up task board app as the "recording" (`scripts/readme/demo-screen.html`, with its cursor path and keystrokes), opens it in the editor with Playwright, films the editor and the recording bar, exports the result through Framelo's own export, and encodes everything to WebP with `img2webp` (`brew install webp ffmpeg`). It also redraws the onboarding banner. No real screen, account or personal data is involved.

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/clever-mechanisms/framelo/issues) (or email [support@clevermechanisms.dev](mailto:support@clevermechanisms.dev)), and pull requests too: keep them focused, and test recording, editing and export. See [CONTRIBUTING.md](CONTRIBUTING.md), and [TRANSLATION_GUIDE.md](TRANSLATION_GUIDE.md) to help with a language.

## Credits and license

Maintained by [Clever Mechanisms](https://getframelo.app) ([support@clevermechanisms.dev](mailto:support@clevermechanisms.dev)). Released under the [GNU AGPL-3.0](LICENSE.md).

Framelo is built on [**Recordly**](https://github.com/webadderallorg/Recordly) by [webadderall](https://github.com/webadderall), which Framelo was forked from and whose AGPL-3.0 license it keeps. Recordly itself began as a fork of [OpenScreen](https://github.com/siddharthvaddem/openscreen) by Siddharth Vaddem. Thank you to both projects; Recordly is credited in the app too, under **Preferences → About Framelo**.

Many editing features are ported or adapted from [Cap](https://github.com/CapSoftware/Cap) (AGPL-3.0). [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists what came from Cap, the Solar icons, the DM Sans font and the other components Framelo uses.
