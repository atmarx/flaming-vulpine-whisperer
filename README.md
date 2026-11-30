# Flaming Vulpine Whisperer

<p align="center"><img src="docs/fox-whisperer-560.webp" width="360" alt="A fox kit whispering into a grown fox's ear while the grown fox looks at you, head tilted"></p>

A Firefox extension for speech-to-text dictation into any text field, powered by your own self-hosted Whisper API.

Hold **Alt+R**, speak, release — your words appear in a small editor beside the field. Fix anything, press Enter, and they land at the cursor. Works with any OpenAI-compatible speech-to-text endpoint ([faster-whisper-server](https://github.com/fedirz/faster-whisper-server), [whisper.cpp](https://github.com/ggerganov/whisper.cpp), etc.).

No cloud. No subscription. Your server, your data.

## Features

- **Hold-to-record** — hold Alt+R to record, release to transcribe (or click the toolbar icon to start/stop)
- **Review before insert** — a floating editor shows the transcript; Enter inserts, Shift+Enter adds a newline, Esc discards, Alt+R again appends more. Prefer it straight in? Switch to direct insert in options
- **Works everywhere** — inserts text into `<input>`, `<textarea>`, and `contentEditable` elements, at the caret you left
- **Vocabulary** — a static list of names and jargon, sent as the transcription prompt so they're spelled right. Typed by you; the page is never read
- **Visual feedback** — floating pill with a live waveform while recording
- **Configurable** — endpoint, model (fetched from your server), language
- **Minimal** — no dependencies, no telemetry, no developer servers. Your voice goes only to the endpoint you set

### What Firefox will tell you at install

Firefox asks you to approve **personally identifying information**. That's Mozilla's category for voice recordings, and it applies whenever audio leaves the browser, even when it goes to your own server. The extension sends exactly three things, only while you're dictating, and only to the endpoint you configure: the recording, your vocabulary list, and your model and language choices. Nothing goes to the developer or to Mozilla.
- **Shadow DOM overlay** — styling never conflicts with page CSS, and typing in the editor never triggers site shortcuts

## Install

### From source (temporary)

1. Clone this repo
2. Open `about:debugging#/runtime/this-firefox`
3. Click "Load Temporary Add-on"
4. Select `manifest.json` from this directory
5. Click the extension icon or go to options to set your Whisper API endpoint

### Signed release (permanent)

Tagged releases are signed by Mozilla (unlisted) and attached to the Gitea release as an `.xpi`. Open the `.xpi` in Firefox, or `about:addons` → gear icon → "Install Add-on From File". Signed add-ons survive restarts in release Firefox.

### Unsigned build (permanent, ESR / Developer Edition / Nightly only)

1. `npx web-ext build`
2. Set `xpinstall.signatures.required = false` in `about:config` (release Firefox ignores this)
3. `about:addons` → gear icon → "Install Add-on From File" → the zip in `web-ext-artifacts/`

## Setup

1. Set your Whisper API endpoint in the extension options (e.g., `https://voice.example.com`)
   - The path `/v1/audio/transcriptions` is appended automatically
   - It must be **https**. Plain http is allowed only for `localhost`, `127.0.0.1` and `[::1]`, where audio never crosses a network. Mozilla's add-on policy requires encryption for remote transport, and your voice deserves it anyway. A LAN server needs TLS in front of it, from Caddy, nginx, or whatever reverse proxy you already run
2. Click "Fetch models" and pick one
3. Optionally select a language (default: auto-detect) and add vocabulary
4. Hold **Alt+R** in any text field to record

## Keyboard Shortcut

**Alt+R** — hold to record, release to stop. It's a page-level key listener (hold-to-talk needs key-up, which the commands API doesn't give us), so it isn't rebindable in Manage Extension Shortcuts.

## Compatible Servers

Any server that implements the OpenAI `/v1/audio/transcriptions` endpoint:

- [faster-whisper-server](https://github.com/fedirz/faster-whisper-server) — GPU-accelerated, CTranslate2
- [whisper.cpp server](https://github.com/ggerganov/whisper.cpp) — CPU-optimized C++ implementation
- [OpenAI API](https://platform.openai.com/docs/api-reference/audio) — the original cloud API
- Any proxy or wrapper that speaks the same protocol

## How It Works

1. Content script captures Alt+R keydown/keyup and remembers the focused field and caret
2. Content script records audio via `getUserMedia` + `MediaRecorder` (webm/opus)
3. On release, the background script POSTs it to your endpoint as `multipart/form-data`
4. The transcript opens in the review editor (or goes straight in, in direct mode)
5. On Enter, the caret is restored and the text is inserted with `execCommand('insertText')`, so the page's undo works

## Development

- `npx web-ext run` — launch Firefox with the extension loaded
- `npx web-ext lint` — what CI runs
- `cd test && npm install && npx playwright-core install firefox && npm test` — drives `content.js` in headless Firefox with a stubbed `browser` API

## Art

The fox art is AI-generated: MOSS-Image SFT, seed `1103729756`, `er_sde` sampler, `simple` scheduler, CFG 2.5, 25 steps. Generated on a blue background, which was then removed and the edges despilled. Prompted and selected by Andrew Marx. The model weights are [Apache-2.0](https://huggingface.co/OpenMOSS-Team/MOSS-Image-SFT/blob/main/LICENSE), with no restrictions on outputs.

The fox art (`docs/fox-whisperer*.webp`, `icons/fox-header.webp`) is dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Use it however you like. Credit is appreciated but not required. The code stays Apache-2.0.

## License

Apache License 2.0 — see [LICENSE](LICENSE)
