# AMO listing copy

Source of truth for the addons.mozilla.org Developer Hub fields.  Paste from here, so the listing and the code change together.  Excluded from the .xpi.

## Name

Flaming Vulpine Whisperer

## Summary

(AMO limit: 250 characters.)

Dictate into any text box. Hold Alt+R, talk, release, fix what it misheard, press Enter. Audio goes only to the speech-to-text server you choose (any OpenAI-compatible endpoint) — never to the developer, never to Mozilla.

## Description

Dictation for Firefox, powered by your own speech-to-text server.

HOW IT WORKS
• Click into any text box: comments, email, chat, forms.
• Hold Alt+R and speak. A small editor opens beside the box, and your words appear in it as you say them.
• Release. The finished transcript replaces the rough one.
• Fix anything, then press Enter to insert at your cursor. Esc discards. Hold Alt+R again to add more.
• Prefer no review step? Switch to direct insert in the settings.

YOUR SERVER, YOUR VOICE
This extension has no cloud service of its own. You point it at a speech-to-text server that speaks the OpenAI transcription API (/v1/audio/transcriptions): faster-whisper-server/speaches, whisper.cpp's server, a homelab gateway, or any compatible service you trust.
• Audio is sent only while you hold the key, and only to the endpoint you set.
• Connections must use https. Plain http is allowed only for a server on your own machine (localhost).
• No analytics, no accounts, no developer servers.

WHY FIREFOX SAYS "PERSONALLY IDENTIFYING INFORMATION"
Mozilla classifies voice recordings as personally identifying information whenever audio leaves the browser — even when it goes to a server you run. So the install prompt says so. What's actually sent: the recording, your vocabulary list, and your model and language choices, to your endpoint only.

SETTINGS
• Endpoint URL, with a "Fetch models" button that lists what your server offers
• Language (or auto-detect)
• Vocabulary: names and jargon to spell correctly, sent as the transcription prompt. You type this list. The extension never reads the page to build it.
• After transcribing: review in the editor, or insert directly
• Live text: on with your main model, on with a faster model, or off

Open source (Apache-2.0). The fox art is CC0.

## Screenshots

`amo/screenshots/`, 1280×800, made with `cd test && node screenshots.mjs`: the real `content.js` and `options.html` in headless Firefox, with a test-tone mic and scripted transcripts.  Rerun it when the UI changes.  Captions, in order:

1. Hold Alt+R and talk.  Your words show up as you say them.
2. Let go, fix anything it misheard, and press Enter to insert it where your cursor was.
3. No text box?  The editor opens in the corner, and Enter copies the text instead.
4. Settings: your own speech-to-text server, a model for the final text and a faster one for live text, and a vocabulary list.

## Categories

- Social & Communication: where dictation lands (messages, comments, chat, email).  Not Privacy & Security (it respects privacy but isn't a privacy tool) and not Language Support (dictionaries and translation)

## Tags

dictation, speech to text, voice, whisper, accessibility, privacy, self-hosted

## Links

- Homepage: https://xram.net/projects/flaming-vulpine-whisperer
- Support site: https://github.com/atmarx/flaming-vulpine-whisperer/issues
- Support email: optional. Policy requires "appropriate support contact information", and the issues link covers it.
- Contributions URL: https://buymeacoffee.com/atmarx  (AMO renders this as a "Support this developer" donate button.  The source repo goes under Homepage or Support site, not here.)

## Repo metadata (GitHub and Gitea)

- Description: keep the original line, it's still true: "Do you have a GPU you can run Whisper on and want to be able to use that to put text into Firefox? Then have I got the extension for you."  (A CPU-only whisper.cpp box works too, but the joke is better with a GPU.)
- Website: https://xram.net/projects/flaming-vulpine-whisperer
- Topics: firefox-extension, webextension, speech-to-text, dictation, whisper, self-hosted, privacy

## License

Apache License 2.0

## Privacy policy

Flaming Vulpine Whisperer has no servers and collects nothing for its developer.

When you hold the record shortcut (or click the toolbar button to record), the extension records audio from your microphone. While you're recording, if live text is on (the default), it sends the recording so far to the speech-to-text endpoint you configured, a few times a second, so you can see the words as you speak. When you stop, it sends the full recording once more for the final transcript. Each request carries the audio, your vocabulary list, and your model and language choices. Nothing is sent when you're not recording, and nothing is sent anywhere else. The endpoint must use https unless it's on your own computer.

The transcript comes back to your browser and is shown in an editor for you to review before it's inserted into the page. The extension does not store recordings or transcripts. Your settings (endpoint, model, language, vocabulary, insert mode, live text) are kept in Firefox's local extension storage on your computer.

What happens to audio on your server is up to that server and whoever runs it. If that's you, it's up to you.

## Notes to reviewer

The extension needs an OpenAI-compatible speech-to-text endpoint, which the user supplies.  To test without one, run speaches locally and give it a small Whisper model (about 150 MB, CPU is fine):

    docker run --rm -p 8000:8000 ghcr.io/speaches-ai/speaches:latest-cpu
    curl -X POST http://localhost:8000/v1/models/Systran/faster-whisper-base

Then open the extension's settings, set the endpoint to http://localhost:8000 (plain http is allowed for localhost only), click "Fetch models", and choose Systran/faster-whisper-base.  Focus any text field, hold Alt+R, speak, and release.  Firefox asks for microphone access the first time on each site.  On CPU, expect the text a second or two behind your voice.

Why the permissions:
- <all_urls> content script: listens for Alt+R on any page, remembers the focused field and caret, and inserts the transcript there.  It reads no page content beyond the target field, and nothing from the page is sent anywhere.
- <all_urls> host access from the background script: the speech-to-text endpoint is user-configured, so it can't be named in advance.  Audio goes only to that endpoint, only while recording.
- data_collection_permissions declares personallyIdentifyingInfo because voice recordings leave the browser (to the user's own server).
- Microphone access is Firefox's normal per-site prompt, since recording happens in the page.

No remote code, no analytics, no developer servers.  Source is shipped as-is: no bundler, no minification, no third-party libraries.  Firefox for Android is marked compatible by the manifest; there, recording starts and stops from the toolbar button in the Extensions menu (there's no Alt key).

(Recipe checked 2026-12-07 against speaches latest-cpu: a fresh container lists no models until one is pulled, so the curl line is required.)
