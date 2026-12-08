# Third-party notices

Framelo is maintained by [Clever Mechanisms](https://getframelo.app) ([support@clevermechanisms.dev](mailto:support@clevermechanisms.dev), https://github.com/clever-mechanisms/framelo) and is licensed under the GNU Affero General Public License v3.0 ([LICENSE.md](LICENSE.md)).

## Recordly

Copyright (C) 2026 webadderall (https://github.com/webadderallorg/Recordly).

Framelo is a fork of Recordly, which is licensed under the GNU Affero General Public License v3.0 (AGPL-3.0). Recordly itself began as a fork of OpenScreen (https://github.com/siddharthvaddem/openscreen), Copyright (c) 2025 Siddharth Vaddem (MIT License; see Part 2 of [LICENSE.md](LICENSE.md)).

## Solar Icons

Solar Icon Set by 480 Design, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Source: https://github.com/480-Design/Solar-Icon-Set. Icons are rendered using the MIT-licensed `@solar-icons/react` package. The muted microphone adds a diagonal stroke.

## DM Sans

Copyright 2014 The DM Sans Project Authors (https://github.com/googlefonts/dm-fonts).

DM Sans is licensed under the SIL Open Font License, Version 1.1. The unmodified regular and italic variable fonts are sourced from [Google Fonts](https://github.com/google/fonts/tree/main/ofl/dmsans). The full license is included in [src/assets/fonts/dm-sans/OFL.txt](src/assets/fonts/dm-sans/OFL.txt).

## pixi-filters

Copyright (c) 2013-2025 Mathew Groves, Chad Engler (https://github.com/pixijs/filters).

pixi-filters is licensed under the MIT License. The zoom blur shader in `src/lib/scene/frame/zoomBlurFilter.ts` is adapted from its `ZoomBlurFilter`.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Cap

Copyright the Cap contributors (https://github.com/CapSoftware/Cap).

Cap is licensed under the GNU Affero General Public License v3.0 (AGPL-3.0). Portions of Framelo were ported or adapted from Cap: cursor smoothing and click look-ahead, click press-down, idle hiding and end-of-video cursor freeze, color grading and its presets, frame border drawing, alignment-guide snapping, global recording hotkeys, crash-safe fragmented recording and recovery, keystroke grouping, copying exports to the clipboard, project file opening, floating webcam preview shapes, the recording downscale guard, the precomputed spring zoom camera and its zoom/pan motion blur, the keystroke overlay, animated text and title presets, window and device frames, editing by transcript, removing silences and filler words, the default look for new recordings, blur, pixelate and spotlight masks with keyframes, voice cleanup levels and mix, GIF export settings, and the after-recording card. Ported code is marked with a "Ported from Cap" comment.

Cap source files ported or adapted for the video features (paths in the Cap repository):

- Zoom camera and motion blur: `crates/rendering/src/zoom_spring.rs`, `crates/rendering/src/zoom.rs`, `crates/rendering/src/spring_mass_damper.rs`, `crates/rendering/src/lib.rs`, `crates/rendering/src/shaders/composite-video-frame.wgsl`
- Keystroke overlay: `crates/rendering/src/layers/keyboard.rs`, `crates/project/src/configuration.rs`, `apps/desktop/src/routes/editor/KeyboardTab.tsx`
- Animated text: `crates/rendering/src/text.rs`, `crates/rendering/src/layers/text.rs`, `apps/desktop/src/routes/editor/text-presets.ts`
- Window and device frames: `crates/rendering/src/frame_chrome.rs`, `crates/rendering/src/lib.rs`, `crates/project/src/configuration.rs`, `apps/desktop/src/routes/editor/FrameButton.tsx`
- Edit by transcript: `apps/desktop/src/routes/editor/transcript-edits.ts`, `apps/desktop/src/routes/editor/TranscriptPage.tsx`, `apps/desktop/src/routes/editor/timeline-utils.ts`, `apps/desktop/src/routes/editor/captions.ts`
- Remove silences and filler words: `apps/web/lib/edit-transcript.ts`, `apps/web/app/s/[videoId]/edit/TranscriptSidebar.tsx`
- Default look: `apps/desktop/src-tauri/src/presets.rs`, `apps/desktop/src/utils/createPresets.ts`, `apps/desktop/src-tauri/src/recording.rs`
- Masks: `crates/rendering/src/mask.rs`, `crates/rendering/src/shaders/mask.wgsl`, `crates/project/mask-effects.json`, `crates/project/src/configuration.rs`, `apps/desktop/src/routes/editor/masks.ts`
- Voice cleanup: `crates/project/src/configuration.rs`, `crates/audio/src/voice.rs`, `crates/editor/src/export_audio.rs` (Framelo denoises with FFmpeg `afftdn`; no RNNoise code or model is included)
- GIF export: `apps/desktop/src/routes/editor/ExportPage.tsx`, `crates/enc-gif/src/lib.rs` (settings only; Framelo converts with FFmpeg, gifski is not included)
- After-recording card: `apps/desktop/src-tauri/src/general_settings.rs`, `apps/desktop/src-tauri/src/recording.rs`, `apps/desktop/src/routes/recordings-overlay.tsx`
