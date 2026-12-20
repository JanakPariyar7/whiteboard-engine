You are a Senior Principal Full-Stack & Creative Tooling Engineer. Your task is to build a complete, production-grade, 100% locally runnable CLI engine called `whiteboard-engine` that takes any text topic or prompt and automatically outputs a 1-to-2-minute narrated Excalidraw/Excalimate-style whiteboard explainer video (`final_video.mp4`) with zero manual drawing or UI interaction.

### 1. System Prerequisites & Repository Setup
1. Verify that `node` (v20+), `npm`, and `ffmpeg` are installed on the machine.
2. Initialize a TypeScript Node.js project (`package.json`, `tsconfig.json`).
3. Clone `https://github.com/excalimate/excalimate.git` into `./vendor/excalimate`.
4. Install dependencies inside `./vendor/excalimate` and build its core workspace packages (`@excalimate/project-schema`, `@excalimate/animation-core`, and the main web app) so the engine uses the authentic Excalidraw 0.18 + Excalimate V2 deterministic keyframe & camera engine locally.
5. Install required root dependencies: `@excalidraw/excalidraw`, `playwright` (with Chromium), `openai` (or `@google/genai`), `dotenv`, and `tsx`.

### 2. Core Pipeline Requirements (Build in `./src/`)
Create a modular pipeline orchestrated by `src/cli.ts` (`npx tsx src/cli.ts "<topic>"`):

#### Module 1: `src/1_script_planner.ts` (LLM Storyboard & Spatial Layout Planner)
- Call the configured LLM API using Structured Outputs (JSON Schema) to generate a 90-to-120-second explainer script (~200–260 words) divided into **8 to 12 sequential visual beats**.
- **Strict Spatial Layout Rules (Prevent Overlapping):**
  - Arrange beats along a clean grid or serpentine path on an infinite 2D canvas (e.g., advancing `+480px` horizontally per node for 3–4 nodes, then stepping `+340px` vertically down and continuing, or flowing left-to-right with generous `220px` gaps).
  - Every beat must specify:
    - `beatId`: string
    - `narration`: 1–2 spoken sentences
    - `elements`: array of lightweight Excalidraw skeletons (`rectangle`, `ellipse`, `diamond`, `text`, `arrow`) with explicit `x`, `y`, `width`, `height`, `strokeColor` (use `#1e1e1e` for primary ink, `#e03131` for warnings/errors, `#2f9e44` for success/outputs, `#1971c2` for highlights), `roughness: 1`, and `fontFamily: 1` (hand-drawn Virgil style).
    - `connectorArrow`: optional arrow connecting the previous beat's node to the current beat's node.
    - `cameraTarget`: `{ centerX, centerY, zoom }` framing the active beat (and nearby context) inside a 1920x1080 (16:9) viewport.

#### Module 2: `src/2_tts_aligner.ts` (Voiceover & Exact Timestamp Synchronization)
- Synthesize `narration` for each beat into audio (support OpenAI TTS `tts-1-hd` or ElevenLabs API, with a fallback local system TTS option if API keys are missing so the pipeline always runs locally).
- Measure the exact duration (in milliseconds) of each beat's audio clip using `ffprobe` or audio buffer inspection, concatenate them with `350ms` natural pauses into `voiceover.mp3`, and assign exact `startTimeMs` and `endTimeMs` to every beat. Total duration should target 60–120 seconds.

#### Module 3: `src/3_scene_builder.ts` (Excalidraw & Excalimate V2 Project Compiler)
- Inspect `./vendor/excalimate/packages/project-schema` to match the exact Excalimate V2 project JSON schema.
- Convert element skeletons into full Excalidraw elements (preserving deterministic IDs).
- Generate keyframe animation tracks synchronized to `startTimeMs` and `endTimeMs`:
  - **Connector Arrows:** Animate `drawProgress` from `0` to `1` over the first `600ms` of the beat.
  - **Shapes / Boxes:** Animate `drawProgress` from `0` to `1` over `700ms` right after the connector finishes.
  - **Labels / Standalone Text:** Animate `opacity` from `0` to `1` over `400ms` as the shape finishes drawing.
  - **Camera Pan/Zoom:** Smoothly ease (`easeInOutCubic`) the camera keyframe to the beat's `cameraTarget` over the first `800ms` of each beat—replicating a presenter panning across a whiteboard.
  - **Simulated Hand/Cursor Overlay (Optional Toggle):** Add an embedded SVG cursor/grab-hand element whose `translateX`/`translateY` keyframes track the active drawing tip during `drawProgress` transitions and switch to a grab-hand during camera pans.
- Save the resulting valid project file to `output/<slug>/project.excalimate.json`.

#### Module 4: `src/4_headless_renderer.ts` (Deterministic Frame Renderer)
- Start the local Excalimate web app (`vite preview` or dev server from `./vendor/excalimate`) on a local port.
- Launch headless Chromium via Playwright at `1920x1080` (`deviceScaleFactor: 1`).
- Load `project.excalimate.json` into Excalimate's player/store (either via URL hash/localStorage injection, file import trigger, or local MCP server session) and hide all editor UI toolbars so only the clean white canvas is visible.
- Step the deterministic animation clock frame-by-frame at `30 fps` (`dt = 33.333ms`) from `t = 0` to `totalDurationMs`, capturing lossless PNG screenshots (`frame_00001.png`, etc.)—or invoke Excalimate's built-in WebCodecs export pipeline programmatically and capture the downloaded MP4.

#### Module 5: `src/5_video_muxer.ts` (FFmpeg Audio/Video Muxing)
- Run `ffmpeg` to encode the PNG sequence at `30 fps` using `libx264` (`-crf 18 -pix_fmt yuv420p`) and mux `voiceover.mp3` (`-c:a aac -b:a 192k -shortest`) into `output/<slug>/final_video.mp4`.
- Clean up temporary PNG frames after verifying `final_video.mp4` exists and has non-zero duration.

### 3. Execution & Verification Steps
1. Build all modules cleanly with zero TypeScript errors.
2. Create `.env.example` documenting `OPENAI_API_KEY`, `GEMINI_API_KEY`, and `ELEVENLABS_API_KEY`.
3. Write a clear `README.md` with setup and usage instructions.
4. **End-to-End Smoke Test:** Run the engine on the test topic `"How an Email Spam Filter Works"` to verify that `storyboard.json`, `voiceover.mp3`, `project.excalimate.json`, and `final_video.mp4` are generated end-to-end without manual intervention. Fix any schema mismatches, rendering timing bugs, or layout overlaps you discover during the smoke test.

whiteboard-engine/
├── .env                          # GEMINI_API_KEY / OPENAI_API_KEY / ELEVENLABS_API_KEY
├── package.json
├── vendor/
│   └── excalimate/               # Cloned & built locally (project-schema, animation-core, app)
├── src/
│   ├── 1_script_planner.ts       # Topic -> 90-120s Script + Visual Beat Storyboard (JSON)
│   ├── 2_tts_aligner.ts          # Narration -> voiceover.mp3 + exact ms timestamps per beat
│   ├── 3_scene_builder.ts        # Beats + Timestamps -> Excalidraw elements + Excalimate V2 timeline
│   ├── 4_headless_renderer.ts    # Launches local Excalimate app via Playwright -> PNG frames
│   ├── 5_video_muxer.ts          # FFmpeg stitches PNG frames + voiceover.mp3 -> output.mp4
│   └── cli.ts                    # Single command entrypoint: `npm run generate -- "Your Topic"`
└── output/
    └── <slug>/
        ├── storyboard.json
        ├── voiceover.mp3
        ├── project.excalimate.json
        └── final_video.mp4



curl -X POST "https://api.telegram.org/bot<9111993357:AAFgJK0AKZoQ0Ry8HCeKrog89wblFk_M6ys>/setWebhook" \                                                                
      -H "Content-Type: application/json" \                                                                                                 
      -d '{"url":"https://whiteboard-engine-telegram-bridge.tungdung-studio.workers.dev","secret_token":"<Ohmytelegrambot@123>"}' 

      curl "https://whiteboard-engine-telegram-bridge.tungdung-studio.workers.dev/setup-webhook?secret=Ohmytelegrambot@123"