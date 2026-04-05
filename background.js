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
// Background page can't show a permission prompt (no visible window).
// First icon click opens mic-permission.html as a popup — that page
// calls getUserMedia, Firefox shows the prompt, permission is cached
// for the moz-extension:// origin.  After that, background can record.

let micPermissionGranted = false;

async function checkMicPermission() {
    try {
        const status = await navigator.permissions.query({ name: 'microphone' });
        micPermissionGranted = (status.state === 'granted');
        status.addEventListener('change', () => {
            micPermissionGranted = (status.state === 'granted');
            updateBrowserAction();
        });
    } catch (e) {
        // permissions.query not supported for microphone — try getUserMedia
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            stream.getTracks().forEach(t => t.stop());
            micPermissionGranted = true;
        } catch (e2) {
            micPermissionGranted = false;
        }
    }
    updateBrowserAction();
}

function updateBrowserAction() {
    // Always use onClicked handler — no popup
    browser.browserAction.setPopup({ popup: '' });
    if (micPermissionGranted) {
        browser.browserAction.setTitle({ title: 'Flaming Vulpine Whisperer (click to toggle recording)' });
    } else {
        browser.browserAction.setTitle({ title: 'Flaming Vulpine Whisperer (click to grant mic access)' });
    }
}

checkMicPermission();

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

// ── Browser action click ────────────────────────────────────────────────────

browser.browserAction.onClicked.addListener(async (tab) => {
    if (!settings.endpoint) {
        browser.runtime.openOptionsPage();
        return;
    }

    if (!micPermissionGranted) {
        // Open permission page as a real tab — Firefox shows permission
        // prompts in tabs but not in popups
        browser.tabs.create({ url: browser.runtime.getURL('mic-permission.html') });
        return;
    }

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
        case 'mic-permission-granted':
            micPermissionGranted = true;
            updateBrowserAction();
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
