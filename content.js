// Flaming Vulpine Whisperer — Content Script
// Records audio in page context (where mic permissions work),
// sends to background for Whisper API transcription.

let isHolding = false;
let focusedElement = null;
let mediaRecorder = null;
let audioChunks = [];
let recordingStartTime = null;

// ── Keyboard: hold Alt+R to record ──────────────────────────────────────────

document.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.altKey && e.code === 'KeyR') {
        e.preventDefault();
        e.stopPropagation();
        if (!isHolding) {
            isHolding = true;
            focusedElement = document.activeElement;
            startRecording();
        }
    }
}, true);

document.addEventListener('keyup', (e) => {
    if (isHolding && e.code === 'KeyR') {
        e.preventDefault();
        e.stopPropagation();
        isHolding = false;
        stopRecording();
    }
}, true);

// ── Toggle via commands API (background relays the command) ─────────────────

browser.runtime.onMessage.addListener((msg) => {
    switch (msg.action) {
        case 'toggle-recording':
            if (mediaRecorder && mediaRecorder.state === 'recording') {
                stopRecording();
            } else {
                focusedElement = document.activeElement;
                startRecording();
            }
            break;
        case 'insert-text':
            hideOverlay();
            insertText(focusedElement, msg.text + ' ');
            break;
        case 'info':
            showOverlay('info', msg.message);
            setTimeout(hideOverlay, 2000);
            break;
        case 'error':
            showOverlay('error', msg.message);
            setTimeout(hideOverlay, 4000);
            break;
    }
});

// ── Recording (runs in page context — mic permissions work here) ────────────

async function startRecording() {
    if (mediaRecorder && mediaRecorder.state === 'recording') return;

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
                channelCount: 1,
                sampleRate: 16000,
                echoCancellation: true,
                noiseSuppression: true
            }
        });

        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : 'audio/webm';

        mediaRecorder = new MediaRecorder(stream, { mimeType });
        audioChunks = [];
        recordingStartTime = Date.now();

        mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) audioChunks.push(e.data);
        };

        mediaRecorder.onstop = async () => {
            stopWaveform();
            stream.getTracks().forEach(t => t.stop());

            // Discard recordings shorter than 300ms
            const duration = Date.now() - recordingStartTime;
            if (duration < 300) {
                hideOverlay();
                return;
            }

            showOverlay('processing');

            const blob = new Blob(audioChunks, { type: mimeType });

            // Convert to base64 for messaging to background
            const reader = new FileReader();
            reader.onloadend = () => {
                const base64 = reader.result.split(',')[1];
                browser.runtime.sendMessage({
                    action: 'transcribe',
                    audio: base64,
                    mimeType: mimeType
                });
            };
            reader.readAsDataURL(blob);
        };

        mediaRecorder.start(100);
        showOverlay('recording');
        startWaveform(stream);

    } catch (err) {
        console.error('Mic error:', err);
        showOverlay('error',
            err.name === 'NotAllowedError'
                ? 'Microphone denied — click the address bar lock icon to allow'
                : err.message || 'Failed to start recording'
        );
        setTimeout(hideOverlay, 4000);
    }
}

function stopRecording() {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
    }
}

// ── Text insertion ──────────────────────────────────────────────────────────

function insertText(el, text) {
    if (!el) return;
    el.focus();

    // execCommand preserves undo and works broadly
    if (document.execCommand('insertText', false, text)) return;

    // Fallback: input / textarea
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        const start = el.selectionStart;
        const end = el.selectionEnd;
        el.value = el.value.substring(0, start) + text + el.value.substring(end);
        el.selectionStart = el.selectionEnd = start + text.length;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return;
    }

    // Fallback: contentEditable
    if (el.isContentEditable) {
        const sel = window.getSelection();
        if (sel.rangeCount) {
            const range = sel.getRangeAt(0);
            range.deleteContents();
            range.insertNode(document.createTextNode(text));
            range.collapse(false);
            el.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }
}

// ── Floating overlay indicator (Shadow DOM) ─────────────────────────────────

let overlayHost = null;
let overlayRoot = null;
let overlayEl = null;
let overlayIcon = null;
let overlayText = null;
let waveformCanvas = null;
let waveformCtx = null;
let audioContext = null;
let analyser = null;
let waveformAnimId = null;

function ensureOverlay() {
    if (overlayHost) return;

    overlayHost = document.createElement('div');
    overlayHost.id = 'fvw-overlay-host';
    overlayRoot = overlayHost.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = `
        :host {
            all: initial;
            position: fixed;
            z-index: 2147483647;
            bottom: 24px;
            right: 24px;
            pointer-events: none;
        }
        .fvw-pill {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 8px 16px;
            border-radius: 24px;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            font-size: 13px;
            font-weight: 500;
            color: white;
            pointer-events: auto;
            animation: fvw-fadein 0.15s ease;
            box-shadow: 0 4px 12px rgba(0,0,0,0.3);
        }
        @keyframes fvw-fadein {
            from { opacity: 0; transform: translateY(8px); }
            to { opacity: 1; transform: translateY(0); }
        }
        .fvw-recording { background: #e94560; }
        .fvw-processing { background: #2d3a5c; }
        .fvw-info { background: #4ecca3; color: #1a1a2e; }
        .fvw-error { background: #c0392b; }
        .fvw-waveform {
            width: 80px;
            height: 24px;
            display: block;
        }
        .fvw-spinner {
            width: 14px; height: 14px;
            border: 2px solid rgba(255,255,255,0.3);
            border-top-color: white; border-radius: 50%;
            animation: fvw-spin 0.6s linear infinite;
        }
        @keyframes fvw-spin { to { transform: rotate(360deg); } }
    `;
    overlayRoot.appendChild(style);

    overlayEl = document.createElement('div');
    overlayEl.className = 'fvw-pill';
    overlayIcon = document.createElement('div');
    waveformCanvas = document.createElement('canvas');
    waveformCanvas.className = 'fvw-waveform';
    waveformCanvas.style.display = 'none';
    waveformCtx = waveformCanvas.getContext('2d');
    overlayText = document.createElement('span');
    overlayEl.appendChild(overlayIcon);
    overlayEl.appendChild(waveformCanvas);
    overlayEl.appendChild(overlayText);
    overlayRoot.appendChild(overlayEl);

    document.documentElement.appendChild(overlayHost);
}

function showOverlay(state, message) {
    ensureOverlay();
    overlayHost.style.display = '';
    overlayIcon.className = '';
    overlayIcon.style.display = '';

    switch (state) {
        case 'recording':
            overlayIcon.style.display = 'none';
            waveformCanvas.style.display = '';
            overlayText.textContent = 'Recording...';
            overlayEl.className = 'fvw-pill fvw-recording';
            break;
        case 'processing':
            waveformCanvas.style.display = 'none';
            overlayIcon.style.display = '';
            overlayIcon.className = 'fvw-spinner';
            overlayText.textContent = 'Transcribing...';
            overlayEl.className = 'fvw-pill fvw-processing';
            break;
        case 'info':
            waveformCanvas.style.display = 'none';
            overlayIcon.style.display = 'none';
            overlayText.textContent = message || 'Done';
            overlayEl.className = 'fvw-pill fvw-info';
            break;
        case 'error':
            waveformCanvas.style.display = 'none';
            overlayIcon.style.display = 'none';
            overlayText.textContent = message || 'Error';
            overlayEl.className = 'fvw-pill fvw-error';
            break;
    }
}

function hideOverlay() {
    if (overlayHost) overlayHost.style.display = 'none';
}

// ── Waveform visualization (Web Audio API) ─────────────────────────────────

function startWaveform(stream) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioContext.createMediaStreamSource(stream);
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);

    const rect = waveformCanvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    waveformCanvas.width = rect.width * dpr;
    waveformCanvas.height = rect.height * dpr;
    waveformCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    drawWaveform(rect.width, rect.height);
}

function drawWaveform(w, h) {
    const bufLen = analyser.frequencyBinCount;
    const data = new Uint8Array(bufLen);
    analyser.getByteTimeDomainData(data);

    waveformCtx.clearRect(0, 0, w, h);

    // Center reference line
    waveformCtx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    waveformCtx.lineWidth = 1;
    waveformCtx.beginPath();
    waveformCtx.moveTo(0, h / 2);
    waveformCtx.lineTo(w, h / 2);
    waveformCtx.stroke();

    // Waveform — white on the red pill
    waveformCtx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    waveformCtx.lineWidth = 2;
    waveformCtx.beginPath();
    const sliceWidth = w / bufLen;
    let x = 0;
    for (let i = 0; i < bufLen; i++) {
        const v = data[i] / 128.0;
        const y = (v * h) / 2;
        if (i === 0) waveformCtx.moveTo(x, y);
        else waveformCtx.lineTo(x, y);
        x += sliceWidth;
    }
    waveformCtx.stroke();

    waveformAnimId = requestAnimationFrame(() => drawWaveform(w, h));
}

function stopWaveform() {
    if (waveformAnimId) {
        cancelAnimationFrame(waveformAnimId);
        waveformAnimId = null;
    }
    if (audioContext) {
        audioContext.close();
        audioContext = null;
        analyser = null;
    }
}
