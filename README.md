# Flaming Vulpine Whisperer

<p align="center"><img src="docs/fox-whisperer-560.webp" width="360" alt="A fox kit whispering into a grown fox's ear while the grown fox looks at you, head tilted"></p>

Dictation for Firefox, into any text box, using your own speech-to-text server.

Hold **Alt+R** and talk.  A small editor opens beside the box and your words show up in it as you say them.  Let go, and the finished transcript replaces the rough one.  Fix what it misheard, press Enter, and the text lands where your cursor was.  The audio goes to the server you point it at — [speaches](https://github.com/speaches-ai/speaches), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), a homelab gateway, anything that speaks the OpenAI transcription API — and nowhere else.

No account.  No analytics.  No developer servers.

**Install:** [addons.mozilla.org](https://addons.mozilla.org/firefox/addon/flaming-vulpine-whisperer/) · **Homepage:** [xram.net/projects/flaming-vulpine-whisperer](https://xram.net/projects/flaming-vulpine-whisperer) · **Signed .xpi:** [releases](https://git.dev.xram.net/atmarx/flaming-vulpine-whisperer/releases) · **Coffee:** [buymeacoffee.com/atmarx](https://buymeacoffee.com/atmarx)

## Features

- **Hold-to-talk** — hold Alt+R to record, release to transcribe.  Or click the toolbar icon to start and stop
- **Live text** — the editor opens the moment you press Alt+R and fills in as you talk.  Works with any server: it re-sends the recording so far as soon as the last answer is back and there's 0.4s of new sound, one request at a time.  A fast server updates a couple of times a second; a slow one just updates less often.  Pick a fast model for the live pass and a careful one for the final
- **Review before insert** — Enter inserts, Shift+Enter adds a newline, Esc discards, Alt+R again appends more.  Prefer it straight in?  Switch to direct insert in the settings
- **Works in any text box** — `<input>`, `<textarea>`, and `contentEditable`, at the caret you left.  Inserted with `execCommand('insertText')`, so the page's own undo works
- **Or no text box at all** — press Alt+R anywhere.  With nowhere to insert, the editor opens in the corner and Enter copies the text to the clipboard instead
- **Vocabulary** — names and jargon it keeps misspelling, sent as the transcription prompt.  You type the list.  The extension never reads the page to build it.  Speech models sometimes read the prompt back when they hear little or no speech; answers that are just your list (or a server's own list) are dropped instead of shown
- **Live waveform** — a small pill in the corner shows that it's listening
- **Stays out of the page's way** — the editor and pill live in a closed Shadow DOM, so site CSS can't touch them and typing in the editor never fires site shortcuts
- **No dependencies** — plain JavaScript, no bundler, no minification

## Install

**[Get it on addons.mozilla.org](https://addons.mozilla.org/firefox/addon/flaming-vulpine-whisperer/)**, and Firefox keeps it up to date.  Needs Firefox 140 or newer.

Rather install from a file?  Every release's Mozilla-signed `.xpi` is on the [releases page](https://git.dev.xram.net/atmarx/flaming-vulpine-whisperer/releases): open it in Firefox, or `about:addons` → gear → *Install Add-on From File*.  A file install doesn't update itself.

## Permissions, line by line

Here's the install prompt, and what each line means for this extension.

<p align="center"><img src="docs/install-prompt.webp" width="420" alt="Firefox's install prompt: Required permissions: access your data for all websites. Required data collection: personally identifying information. Optional: allow extension to run in private windows."></p>

### "Access your data for all websites"

This one sounds the worst, and it's the broadest thing the extension asks for.  It comes from `<all_urls>` in [`manifest.json`](manifest.json), used two ways:

- **The content script runs on every page.**  That's how Alt+R works wherever you are.  On each page it listens for Alt+R, notes which text box has focus and where the caret is, records while you hold the key, and puts the transcript into that box.  It reads the box's current text only to insert into it — when a page doesn't support the normal insert command — and nothing from the page is ever sent anywhere.  It doesn't read the rest of the page, your history, or your cookies.  No vocabulary from the page, either: you type that list yourself.
- **The background script can reach any server.**  Your speech-to-text server could be at any address, so the extension can't name it in advance.  The audio upload goes from the background script to the endpoint you set, and nowhere else.

Could it ask for less?  Firefox's narrower option is `activeTab`, which only grants access after you click the toolbar button on each page.  That would mean "click, then hold Alt+R" on every new page.  Dictation you have to unlock every time is dictation you stop using, which is how this project stalled the first time.  The source is plain, unminified JavaScript — [`content.js`](content.js) and [`background.js`](background.js) — so you can check every line of this.

### "Personally identifying information"

That's Mozilla's category for voice recordings.  It applies whenever audio leaves the browser — even when it goes to a server you run.  So the prompt says it, and it should.

What's actually sent, only while you're dictating, and only to the endpoint you set:

- the recording
- your vocabulary list
- your model and language choices

Nothing goes to the developer.  Nothing goes to Mozilla.  Recordings and transcripts aren't stored.  Settings stay in Firefox's local extension storage — that's the `storage` permission, which Firefox doesn't list because it never leaves your computer.

### "Allow extension to run in private windows"

Optional, and off by default.  Turn it on if you want dictation in private windows.  The extension behaves the same there: it keeps no history, and audio still goes only to your endpoint.  What your server does with it — logs, caches — is up to your server.  You can change this later in `about:addons` → Flaming Vulpine Whisperer → *Run in Private Windows*.

### Not in the prompt: the microphone

Firefox asks for **microphone access** separately, the first time you record on each site, because the recording happens inside the page.  Allow it and choose *Remember this decision*, or Firefox will ask again next visit.

That's on purpose.  The extension can't record on a site you haven't okayed, even by accident.  Your grants live where Firefox keeps every other site permission: the padlock in the address bar, or *Settings → Privacy & Security → Permissions → Microphone*.  You can revoke any of them there.

(We checked whether a single grant was possible.  Firefox ties a mic grant to the site you're on, even for a frame the extension owns.  Only a separate extension window gets a grant of its own, and a window popping up every time you press Alt+R is worse than one question per site.)

## Setup

1. Open the extension's settings and enter your endpoint, e.g. `https://voice.example.com`.  `/v1/audio/transcriptions` is appended for you
2. Click **Fetch models** and pick one
3. Optionally set a language (default: auto-detect) and add vocabulary
4. Choose what happens after transcribing: **review** in the editor (default) or **insert directly**
5. Choose **live text**: on with the main model (default), on with a faster model, or off.  On a GPU server, a small fast model for live text and a bigger one for the final is the sweet spot
6. Click into any text box and hold **Alt+R**

### https only

The endpoint must be **https**.  Plain http is allowed only for `localhost`, `127.0.0.1`, `[::1]` and `*.localhost`, where audio never crosses a network.  Mozilla's add-on policy requires encryption for remote transport, and your voice deserves it anyway.  A server on your LAN needs TLS in front of it — Caddy, nginx, Traefik, whatever reverse proxy you already run.

### Compatible servers

Anything that implements `POST /v1/audio/transcriptions` (and ideally `GET /v1/models`):

- [speaches](https://github.com/speaches-ai/speaches) (formerly faster-whisper-server) — GPU or CPU, CTranslate2
- [whisper.cpp server](https://github.com/ggml-org/whisper.cpp/tree/master/examples/server) — lean C++, runs well on CPU
- [OpenAI API](https://platform.openai.com/docs/api-reference/audio) — works, but then your audio goes to OpenAI, which rather defeats the point
- any gateway or proxy that speaks the same protocol

## Keyboard shortcut

**Alt+R** — hold to record, release to stop.  Hold-to-talk needs a key-up event, which Firefox's commands API doesn't provide, so it's a page-level key listener and can't be rebound in *Manage Extension Shortcuts*.

## Known limitations

- **Some pages record silence.**  Sites that run their own audio pipeline (voice chat, call apps) can starve the content script's recorder.
- **Live text costs server time.**  Every pass re-transcribes the whole recording so far, so a long dictation means more work per pass.  Live updates pause after two minutes of continuous recording; the full transcript still arrives when you let go.  Turn live text off if your server is a laptop CPU.
- **Restricted pages.**  Firefox doesn't run extensions on `about:` pages (reader view included) or addons.mozilla.org, so dictation doesn't work there.

## How it works

1. The content script catches Alt+R keydown and keyup, and remembers the focused field and caret
2. It records with `getUserMedia` + `MediaRecorder` (webm/opus) and draws the waveform
3. While you hold the key, the recording so far is sent whenever the previous answer is back and there's at least 0.4s of new audio, and the editor shows the result, read-only, with a waveform underneath.  Answers that arrive after you let go are dropped
4. On release, the background script POSTs the full audio to your endpoint as `multipart/form-data`, with your vocabulary as `prompt`
5. The final transcript replaces the live text in the editor, or goes straight in in direct mode.  If the server errors, the live text stays so nothing is lost
6. On Enter, the caret is restored and the text is inserted

## Development

- `npx web-ext run` — launch Firefox with the extension loaded
- `npx web-ext lint` — what CI runs
- `cd test && npm install && npx playwright-core install firefox && npm test` — drives `content.js` in headless Firefox with a stubbed `browser` API
- Or load it by hand: `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on* → `manifest.json`.  Temporary add-ons vanish on restart
- Watching it work: `about:debugging#/runtime/this-firefox` → Flaming Vulpine Whisperer → *Inspect* → Console.  Every request logs one line: live or final, model, time, size, and the text (or why it was dropped).  The console is local and cleared on restart

### Releasing

Bump `version` in `manifest.json`, commit, and push a matching tag (`v1.2.0`).  Woodpecker lints, builds, submits it to addons.mozilla.org for review and signing, and attaches the signed `.xpi` to the release.  From 1.2.7 on that's the public listing; 1.2.6 and earlier went through the unlisted channel, signed for self-hosting only.  The pipeline refuses a tag that doesn't match the manifest version.

Signing is [`ci/amo-sign.mjs`](ci/amo-sign.mjs) rather than `web-ext sign`, so a rerun is always safe.  If Mozilla is slow to approve, the run fails after 40 minutes, saying so.  Restart it later and it finds the version AMO already has, waits for approval, and downloads it, where `web-ext` would hit "version already exists" forever.  The release step reuses an existing release and skips an asset that's already attached.

## Art

The fox art is AI-generated: MOSS-Image SFT, seed `1103729756`, `er_sde` sampler, `simple` scheduler, CFG 2.5, 25 steps.  Generated on a blue background, which was then removed and the edges despilled.  Prompted and selected by Andrew Marx.  The model weights are [Apache-2.0](https://huggingface.co/OpenMOSS-Team/MOSS-Image-SFT/blob/main/LICENSE), with no restrictions on outputs.

The toolbar icon, a fox mid-bark, was drawn by ChatGPT: GPT-6.2, using a tool it knows only as `image_gen`.  Asked which model is behind that, it couldn't say.  Crops of the photo turned to mush at 16 pixels, and so did Claude's attempts to place the pixels by hand.  Claude removed the stray specks the background removal left behind and scaled it down to each size.  The cleaned-up master is [`docs/fox-icon.webp`](docs/fox-icon.webp).

The fox art (`docs/*.webp`, `icons/fox-header.webp`, and the `icons/icon-*.png` toolbar icons) is dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).  Use it however you like.  Credit is appreciated, not required.

## Built with

Written with Claude, in three rounds: March 2026 (the first working version), April (model picker, the mic-permission detour, CI), and November (signing, the review editor, vocabulary, https-only).  Every commit carries a `Co-Authored-By` trailer naming the model.

## License

Apache License 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).  The fox art is CC0, as above.
