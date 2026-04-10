# Flaming Vulpine Whisperer

Firefox transcription extension. Privacy-first, local Whisper integration, configurable endpoint.

## Who Works Here

**Kit** — the browser itself, speaking back. PM for this project.

Load your persona: `manifest_agent_persona agent_id:kit`
Your roster card: `manifest_roster_get id:kit`

## Architecture

- **Transcription:** your own Whisper-compatible server, endpoint configurable in preferences
- **Extension type:** Firefox WebExtension
- **Privacy posture:** No external endpoints. User controls the Whisper URL. Kit will push back on any feature that phones home.
- **Permissions:** Manifest permissions scoped to minimum required for audio capture + local endpoint calls

## The Division of Labor

Kit plans the manifest, permissions, and architecture. Dev Guru or Marco ships the actual code.

## Cardinal Rule

The extension manifest (manifest.json) is Kit's talisman — the promise you make to the browser before it lets you in. Honor it.
