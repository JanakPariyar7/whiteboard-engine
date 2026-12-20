# whiteboard-engine

A 100% locally runnable TypeScript CLI engine that turns any text topic or prompt into a 1-to-2-minute narrated Excalidraw/Excalimate-style whiteboard explainer video (`final_video.mp4`) with zero manual drawing or UI interaction.

## Architecture

The pipeline runs end-to-end via `src/cli.ts` across five modular stages:

1. **`src/1_script_planner.ts` — Storyboard & Spatial Layout Planner**
   - Uses OpenAI Structured Outputs (`OPENAI_API_KEY`) or Gemini Structured Outputs (`GEMINI_API_KEY`), with a built-in deterministic local fallback when API keys are omitted.
   - Generates 8–10 sequential visual beats (~200–260 words) laid out along a non-overlapping serpentine 2D whiteboard grid with generous gaps, semantic ink colors (`#1e1e1e`, `#1971c2`, `#e03131`, `#2f9e44`), Virgil hand-drawn typography (`fontFamily: 1`), connector arrows, and per-beat `16:9` camera framing targets.
2. **`src/2_tts_aligner.ts` — Voiceover & Exact Timestamp Synchronization**
   - Synthesizes narration per beat via OpenAI TTS (`tts-1-hd`), ElevenLabs, or local system TTS (`say` / `espeak-ng` / `espeak` / `pico2wave` / `flite`, with a pure-Node speech-cadence WAV fallback).
   - Measures exact clip durations via `ffprobe`, stitches `350ms` natural pauses between beats into `voiceover.mp3`, and records exact `startTimeMs`/`endTimeMs` timestamps in `storyboard.json`.
3. **`src/3_scene_builder.ts` — Excalidraw & Excalimate V2 Project Compiler**
   - Compiles beat elements into deterministic Excalidraw 0.18 elements and generates Excalimate V2 (`version: "2.0.0"`) keyframe tracks validated directly against `./vendor/excalimate/packages/project-schema`.
   - Animates connector arrows (`drawProgress` `0 → 1` over `600ms`), shapes (`drawProgress` `0 → 1` over `700ms`), labels (`opacity` `0 → 1` over `400ms`), smooth `easeInOutCubic` camera pans (`800ms`) + outro overview zoom-out, and an optional simulated pen/grab-hand SVG cursor overlay.
4. **`src/4_headless_renderer.ts` — Deterministic Frame Renderer**
   - Starts the local `./vendor/excalimate` Vite server, launches headless Chromium via Playwright at `1920x1080` (`deviceScaleFactor: 1`), mounts Excalimate's authentic `generatePlayerPackage` + `SvgSceneAdapter` + `createFrameSampler` runtime with zero editor chrome, and steps deterministically frame-by-frame at `30 fps` to capture lossless PNG frames.
5. **`src/5_video_muxer.ts` — FFmpeg Audio/Video Muxer**
   - Encodes the PNG frame sequence at `30 fps` using `libx264` (`-crf 18 -pix_fmt yuv420p -movflags +faststart`) and muxes `voiceover.mp3` (`-c:a aac -b:a 192k -shortest`) into `final_video.mp4`.
   - Uses system `ffmpeg`/`ffprobe` if installed on `PATH`, or falls back automatically to bundled `ffmpeg-static`/`ffprobe-static`.
   - Verifies output integrity and cleans up temporary PNG frames automatically.

## Prerequisites

- **Node.js** v20+ and **npm**
- **FFmpeg / FFprobe** (optional on `PATH`; `ffmpeg-static` and `ffprobe-static` are bundled as fallback dependencies)

## Setup

```bash
# 1. Install and build vendored Excalimate packages & web app
cd vendor/excalimate
npm install
npm run build
cd ../..

# 2. Install root dependencies and Playwright Chromium
npm install
npx playwright install chromium

# 3. Configure API keys (optional — runs locally with zero keys too)
cp .env.example .env
```

## Usage

### Studio Web UI (Recommended)

Launch the local browser UI to create projects, preview and edit storyboards on a visual whiteboard map, manage `.env` API keys, monitor live rendering logs/progress, and play back finished videos with clickable beat chapters:

```bash
npm run ui
# Open http://127.0.0.1:3456 in your browser (custom port via PORT=4000 npm run ui)
```

### CLI Mode

```bash
# Using npx tsx directly
npx tsx src/cli.ts "How an Email Spam Filter Works"

# Or via npm script
npm run generate -- "How an Email Spam Filter Works"
```

### CLI Options

| Flag | Default | Description |
| --- | --- | --- |
| `--fps <number>` | `30` | Output frame rate (`1`–`120`) |
| `--no-cursor` | enabled | Disable simulated marker pen & grab-hand cursor overlay |
| `--keep-frames` | `false` | Retain intermediate PNG frames in `output/<slug>/frames/` |
| `--out <dir>` | `./output` | Root directory for generated artifacts |

## Outputs

Every run writes its artifacts into `output/<slug>/`:

```text
output/<slug>/
├── storyboard.json           # Script, spatial layout, and exact ms timestamps per beat
├── voiceover.mp3             # Concatenated narration track with 350ms beat pauses
├── project.excalimate.json   # Valid Excalimate V2 project (can also be opened in Excalimate)
└── final_video.mp4           # 1920x1080 30fps H.264 + AAC whiteboard explainer video
```
# whiteboard-engine
