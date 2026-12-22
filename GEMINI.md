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



git pull --rebase --autostash origin main
    git add src/ .github/workflows/ cloudflare-worker/ 
    git commit -m "feat(telegram): conversational /start to /make wizard with 8 controls and per-topic prompt" 
    git push origin main

    to run


  How the New Flow Works in Telegram                                                                                                        
  
  1. Send /start inside any channel Forum Topic (or /start @channel-id in DM).
  2. Bot asks: "Send your Topic / Title (or YouTube link / Full Script)" — just reply with plain text.
  3. Bot shows your interactive 8-Option Video Studio Card (pre-filled from that channel's defaults):                                       
      1. Style: Big Text (Kinetic) ↔ Whiteboard Sketch + Visual Theme (Auto, Midnight, Magazine, Sketch, Blueprint, Comic, Emerald)         
      2. Input Mode: 🤖 AI Writing / 📜 Exact Script / ▶ YouTube Video (auto-detected from URLs or long scripts, and 1-tap switchable)      
      3. Language: 🇳🇵 Nepali ↔ 🇺🇸 English (auto-aligns Voice Model & Narrator Voice)                                                        
      4. Video Format: 9:16 / 16:9 / 1:1 / 4:5 / 4:3
      5. Length: 30s / 60s / 90s / 120s / 180s
      6. Quality: 15fps (Fast) / 24fps (Cinema) / 30fps (HD)
      7. Voice Model: Local NE (Free) / Edge Neural (Free) / Gemini TTS / OpenAI TTS
      8. Narrator Voice: dynamically cycles the exact voices for that Voice Model & Language (Kala, Barsha, Chitwan, SetoBagh, Sagar,       
      Hemkala, Andrew, Aria, Ryan, Puck, Kore, etc.)
  
      • 📝 Per-Topic Custom Prompt (This Video ONLY): Tap 📝 Set Topic Prompt (or send /prompt <instructions>) and type custom rules for    
      just this video — never overwrites your channel’s permanent config!                                                                   
  4. Send /make (or tap 🚀 Generate (/make)) → launches GitHub Actions with all 8 choices + your per-topic prompt, then clears the session  
  cleanly.
  5. For your next video, just send /start again!


   curl -s "https://graph.facebook.com/v21.0/me/accounts?fields=id,name&access_token=EAAYmqqqUo5YBTTGhXaOhdLrZCiMSo1RXDczqMwEgjpmAHBHamstYprp4s4t8LYu5rZAxvq4yBGcxkmllgPXmMkoFZB9EkRZBOTOwZAHv5ujtv4RIlZAtVY4azgELtVE11lWEgJooRnnc9D0eay7OSnayZCLZBcqtA5PZB1KVAZBT0qxjITK6jrFUgJsAteux7RJwZDZD"                                     
    echo ""


     curl -s "https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token&access_token=EAAYmqqqUo5YBTTGhXaOhdLrZCiMSo1RXDczqMwEgjpmAHBHamstYprp4s4t8LYu5rZAxvq4yBGcxkmllgPXmMkoFZB9EkRZBOTOwZAHv5ujtv4RIlZAtVY4azgELtVE11lWEgJooRnnc9D0eay7OSnayZCLZBcqtA5PZB1KVAZBT0qxjITK6jrFUgJsAteux7RJwZDZD" | node -e "const d =   
    JSON.parse(require('fs').readFileSync(0,'utf8')); for (const p of d.data || []) console.log(p.name, '-> PAGE_ID:', p.id, '|             
    PAGE_TOKEN:', p.access_token);"


    curl -s "https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token&access_token=EAAYmqqqUo5YBTTGhXaOhdLrZCiMSo1RXDczqMwEgjpmAHBHamstYprp4s4t8LYu5rZAxvq4yBGcxkmllgPXmMkoFZB9EkRZBOTOwZAHv5ujtv4RIlZAtVY4azgELtVE11lWEgJooRnnc9D0eay7OSnayZCLZBcqtA5PZB1KVAZBT0qxjITK6jrFUgJsAteux7RJwZDZD" | python3 -m json.tool


    https://www.tiktok.com/v2/auth/authorize/?client_key=sbaw199pqbmqdvxvh2&scope=user.info.basic,video.upload&response_type=code&redirect_uri
    =https%3A%2F%2Fwhiteboard-engine-telegram-bridge.tungdung-studio.workers.dev%2Ftiktok-callback&state=studio1 


https://www.tiktok.com/v2/auth/authorize/?client_key=sbaw199pqbmqdvxvh2&scope=user.info.basic,video.upload&response_type=code&redirect_uri=https%3A%2F%2Fwhiteboard-engine-telegram-bridge.tungdung-studio.workers.dev%2Ftiktok-callback%2F&state=studio1


     https://www.tiktok.com/v2/auth/authorize/?client_key=
sbaw199pqbmqdvxvh2&scope=user.info.basic,video.upload&response_type=code&redirect_
    uri=https%3A%2F%2Fwhiteboard-engine-telegram-bridge.tungdung-studio.workers.dev%2Ftiktok-callback&state=studio1


        curl -s -X POST "https://open.tiktokapis.com/v2/oauth/token/" -H "Content-Type: application/x-www-form-urlencoded" -d                   
    "client_key=sbaw199pqbmqdvxvh2&client_secret=sbaw199pqbmqdvxvh2&code=HpFEf8cu-90HKDmxNWcye2-rZIQq4bjhLs_wYZvZsrV_F9TsQgxfWz-Vqi697qcB5zXe7m-NBtAu_adcC4olT4XWifoST_0hJXXCBpV0goUhfR38I2n3KEVCvoHA6IUisgyDF3gzxANOReTdUsWrsuF4MUl6cT_Qaq5tBZlSbpupPv-BCXwQrdHNMX-fmEG8joSZX6W9DD5mZ1CvYEESxfYBUNcRC-h_quo4AybEbd1NWpwUCLPRoWImtVUsqkGlVkp3Y2a0-fiQgb-oN63Cpv5AQzXAXG2r0gLMbRN3a-DQX3KRqIK1xL--KHA*v!5749.s1&grant_type=authorization_code&redirect_uri=https://whi
    teboard-engine-telegram-bridge.tungdung-studio.workers.dev/tiktok-callback" | python3 -m json.tool


curl -s -X POST 'https://open.tiktokapis.com/v2/oauth/token/' -H 'Content-Type: application/x-www-form-urlencoded' --data-urlencode     
    'client_key=sbaw199pqbmqdvxvh2' --data-urlencode 'client_secret=KDL3HIYXEqz8n5GhLTMaGCNY76WFNXmo' --data-urlencode 'code=HpFEf8cu-90HKDmxNWcye2-rZIQq4bjhLs_wYZvZsrV_F9TsQgxfWz-Vqi697qcB5zXe7m-NBtAu_adcC4olT4XWifoST_0hJXXCBpV0goUhfR38I2n3KEVCvoHA6IUisgyDF3gzxANOReTdUsWrsuF4MUl6cT_Qaq5tBZlSbpupPv-BCXwQrdHNMX-fmEG8joSZX6W9DD5mZ1CvYEESxfYBUNcRC-h_quo4AybEbd1NWpwUCLPRoWImtVUsqkGlVkp3Y2a0-fiQgb-oN63Cpv5AQzXAXG2r0gLMbRN3a-DQX3KRqIK1xL--KHA*v!5749.s1'
    --data-urlencode 'grant_type=authorization_code' --data-urlencode
    'redirect_uri=https://whiteboard-engine-telegram-bridge.tungdung-studio.workers.dev/tiktok-callback' | python3 -m json.tool