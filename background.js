// Flaming Vulpine Whisperer — Background Script
// Owns mic recording (isolated from page audio context),
// calls Whisper API, returns text to content script.

// Settings (loaded from storage, updated via onChanged)
let settings = { endpoint: '', language: '', model: '' };

browser.storage.local.get(['endpoint', 'language', 'model']).then(s => {
    settings.endpoint = s.endpoint || '';
    settings.language = s.language || '';
    settings.model = s.model || '';
});

browser.storage.onChanged.addListener((changes) => {
    if (changes.endpoint) settings.endpoint = changes.endpoint.newValue || '';
    if (changes.language) settings.language = changes.language.newValue || '';
    if (changes.model) settings.model = changes.model.newValue || '';
});

// ── Mic permission ──────────────────────────────────────────────────────────
// Background pages need a user gesture to first acquire mic access.
// browserAction click provides that gesture.  After the first grant,
// Firefox caches permission for the moz-extension:// origin.

let micPermissionGranted = false;

async function checkMicPermission() {
    try {
        const status = await navigator.permissions.query({ name: 'microphone' });
        micPermissionGranted = (status.state === 'granted');
        status.addEventListener('change', () => {
            micPermissionGranted = (status.state === 'granted');
        });
    } catch (e) {
        // permissions.query not supported for microphone — we'll find out on first use
    }
}
checkMicPermission();

async function warmMicPermission() {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach(t => t.stop());
        micPermissionGranted = true;
        return true;
    } catch (e) {
        console.error('Mic permission denied:', e);
        return false;
    }
}

// ── Recording state ─────────────────────────────────────────────────────────

let mediaRecorder = null;
let audioChunks = [];
let recordingStream = null;
let recordingStartTime = null;
let recordingTabId = null;

async function startRecording(tabId) {
    if (mediaRecorder && mediaRecorder.state === 'recording') return;

    if (!micPermissionGranted) {
        sendToTab(tabId, {
            action: 'error',
            message: 'Click the extension icon once to grant mic access'
        });
        return;
    }

    recordingTabId = tabId;

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
                channelCount: 1,
                sampleRate: 16000,
                echoCancellation: true,
                noiseSuppression: true
            }
        });

        recordingStream = stream;
        audioChunks = [];
        recordingStartTime = Date.now();

        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : 'audio/webm';

        mediaRecorder = new MediaRecorder(stream, { mimeType });

        mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) audioChunks.push(e.data);
        };

        mediaRecorder.onstop = async () => {
            stream.getTracks().forEach(t => t.stop());
            recordingStream = null;

            // Discard recordings shorter than 300ms
            const duration = Date.now() - recordingStartTime;
            if (duration < 300) {
                sendToTab(recordingTabId, { action: 'info', message: 'Too short' });
                return;
            }

            const blob = new Blob(audioChunks, { type: mimeType });
            transcribe(blob, recordingTabId);
        };

        mediaRecorder.start(100);
        sendToTab(tabId, { action: 'recording-started' });
    } catch (err) {
        console.error('Mic error:', err);
        const msg = err.name === 'NotAllowedError'
            ? 'Click the extension icon once to grant mic access'
            : err.message || 'Failed to start recording';
        sendToTab(tabId, { action: 'error', message: msg });
    }
}

function stopRecording() {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
    }
}

// ── Browser action click — grants mic + toggles recording ───────────────────

browser.browserAction.onClicked.addListener(async (tab) => {
    if (!settings.endpoint) {
        browser.runtime.openOptionsPage();
        return;
    }

    // First click: warm mic permission (user gesture required)
    if (!micPermissionGranted) {
        const ok = await warmMicPermission();
        if (ok) {
            sendToTab(tab.id, { action: 'info', message: 'Mic ready — use Alt+R to record' });
        } else {
            sendToTab(tab.id, { action: 'error', message: 'Mic permission denied' });
        }
        return;
    }

    // Already permissioned — toggle recording
    browser.tabs.sendMessage(tab.id, { action: 'toggle-recording' }).catch(() => {});
});

// ── Messages from content script ────────────────────────────────────────────

browser.runtime.onMessage.addListener((msg, sender) => {
    switch (msg.action) {
        case 'start-recording':
            startRecording(sender.tab?.id);
            break;
        case 'stop-recording':
            stopRecording();
            break;
        case 'check-endpoint':
            return Promise.resolve({ configured: !!settings.endpoint });
    }
});

// ── Transcription ───────────────────────────────────────────────────────────

async function transcribe(blob, tabId) {
    if (!settings.endpoint) {
        sendToTab(tabId, {
            action: 'error',
            message: 'Set your Whisper API URL in extension options'
        });
        browser.runtime.openOptionsPage();
        return;
    }

    try {
        const formData = new FormData();
        formData.append('file', blob, 'recording.webm');
        formData.append('model', settings.model || 'Systran/faster-whisper-large-v3');
        formData.append('response_format', 'json');
        if (settings.language) {
            formData.append('language', settings.language);
        }

        const base = settings.endpoint.replace(/\/+$/, '');
        const url = base + '/v1/audio/transcriptions';

        const response = await fetch(url, {
            method: 'POST',
            body: formData
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Server ${response.status}: ${errText.substring(0, 100)}`);
        }

        const data = await response.json();
        const text = data.text?.trim() || '';

        if (text) {
            sendToTab(tabId, { action: 'insert-text', text });
        } else {
            sendToTab(tabId, { action: 'info', message: 'No speech detected' });
        }

    } catch (err) {
        console.error('Transcription error:', err);
        sendToTab(tabId, {
            action: 'error',
            message: err.message || 'Transcription failed'
        });
    }
}

function sendToTab(tabId, msg) {
    if (!tabId) return;
    browser.tabs.sendMessage(tabId, msg).catch(() => {});
}
