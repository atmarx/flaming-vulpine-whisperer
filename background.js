// Flaming Vulpine Whisperer — Background Script
// Receives audio from content script, calls Whisper API, returns text.

// Settings (loaded from storage, updated via onChanged)
let settings = { endpoint: '', language: '', model: '', vocabulary: '', liveModel: '' };

browser.storage.local.get(['endpoint', 'language', 'model', 'vocabulary', 'liveModel']).then(s => {
    settings.endpoint = s.endpoint || '';
    settings.language = s.language || '';
    settings.model = s.model || '';
    settings.vocabulary = s.vocabulary || '';
    settings.liveModel = s.liveModel || '';
});

browser.storage.onChanged.addListener((changes) => {
    if (changes.endpoint) settings.endpoint = changes.endpoint.newValue || '';
    if (changes.language) settings.language = changes.language.newValue || '';
    if (changes.model) settings.model = changes.model.newValue || '';
    if (changes.vocabulary) settings.vocabulary = changes.vocabulary.newValue || '';
    if (changes.liveModel) settings.liveModel = changes.liveModel.newValue || '';
});

// Browser action click: toggle or open options
browser.browserAction.onClicked.addListener((tab) => {
    if (!settings.endpoint) {
        browser.runtime.openOptionsPage();
        return;
    }
    browser.tabs.sendMessage(tab.id, { action: 'toggle-recording' }).catch(() => {});
});

// Messages from content script
browser.runtime.onMessage.addListener((msg, sender) => {
    if (msg.action === 'transcribe') {
        transcribe(msg.audio, msg.mimeType, sender.tab.id);
    } else if (msg.action === 'transcribe-partial') {
        // Live text: same request, answered directly. A fast model can be
        // picked for this; the final always uses the main model.
        const model = settings.liveModel && settings.liveModel !== 'off'
            ? settings.liveModel : settings.model;
        return requestTranscript(msg.audio, msg.mimeType, model, 'live')
            .then(text => ({ text }), err => ({ error: err.message || 'failed' }));
    } else if (msg.action === 'check-endpoint') {
        return Promise.resolve({ configured: !!settings.endpoint });
    }
});

async function transcribe(base64Audio, mimeType, tabId) {
    if (!settings.endpoint) {
        sendToTab(tabId, {
            action: 'error',
            message: 'Set your Whisper API URL in extension options'
        });
        browser.runtime.openOptionsPage();
        return;
    }

    try {
        const text = await requestTranscript(base64Audio, mimeType, settings.model, 'final');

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

// POST audio to the endpoint; resolves to the trimmed transcript, or '' when
// the answer is just the vocabulary read back (see echo.js).  Every request
// logs one line to the background console (about:debugging → Inspect), so you
// can watch the live passes.  The console is local; nothing is kept.
async function requestTranscript(base64Audio, mimeType, model, kind) {
    const endpoint = checkEndpoint(settings.endpoint);
    if (!endpoint.ok) {
        throw new Error((endpoint.error || 'No endpoint set') + ' — fix it in extension options');
    }

    // Decode base64 back to blob
    const binary = atob(base64Audio);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mimeType });

    const formData = new FormData();
    formData.append('file', blob, 'recording.webm');
    formData.append('model', model || 'Systran/faster-whisper-large-v3');
    formData.append('response_format', 'json');
    if (settings.language) {
        formData.append('language', settings.language);
    }
    if (settings.vocabulary) {
        // Static user vocabulary only — never page content.
        formData.append('prompt', settings.vocabulary);
    }

    const t0 = performance.now();
    const response = await fetch(endpoint.base + '/v1/audio/transcriptions', {
        method: 'POST',
        body: formData
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Server ${response.status}: ${errText.substring(0, 100)}`);
    }

    const data = await response.json();
    const text = data.text?.trim() || '';
    const why = text ? echoReason(text, settings.vocabulary, kind === 'live') : '';
    console.info(`[fvw] ${kind} ${model}: ${Math.round(performance.now() - t0)} ms, ` +
        `${Math.round(bytes.length / 1024)} KB → ${why ? 'dropped (' + why + ') ' : ''}${JSON.stringify(text)}`);
    return why ? '' : text;
}

function sendToTab(tabId, msg) {
    if (!tabId) return;
    browser.tabs.sendMessage(tabId, msg).catch(() => {});
}
