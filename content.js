// Flaming Vulpine Whisperer — Content Script
// Records audio in page context (where mic permissions work),
// sends to background for Whisper API transcription.

let isHolding = false;
let target = null;          // { el, sel } — where the text is going
let mediaRecorder = null;
let audioChunks = [];
let recordingStartTime = null;
let session = 0;            // bumps per recording, so late live results are dropped
let liveState = null;       // { session, mimeType, busy, sentAt, stopped } while live text runs

// Live text: while recording, re-send the audio so far and show what comes
// back. A new pass goes out as soon as the last answer is back and there's
// enough new sound, one request in flight at a time, so a fast server
// updates every ~0.4s and a slow one just updates less often. Works with
// any server; no streaming API needed. (Same scheme as overheard's chat.)
const LIVE_MIN_NEW_MS = 400;
const LIVE_MAX_MS = 120000;  // each pass re-sends everything; stop growing past 2 min

// 'review' = floating editor before insert (default); 'direct' = straight in
let insertMode = 'review';
let liveModel = '';         // 'off' | '' (same as main model) | a model id
browser.storage.local.get(['insertMode', 'liveModel']).then(s => {
    insertMode = s.insertMode || 'review';
    liveModel = s.liveModel ?? '';
});
browser.storage.onChanged.addListener((changes) => {
    if (changes.insertMode) insertMode = changes.insertMode.newValue || 'review';
    if (changes.liveModel) liveModel = changes.liveModel.newValue ?? '';
});

// ── Keyboard: hold Alt+R to record ──────────────────────────────────────────

document.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.altKey && e.code === 'KeyR') {
        e.preventDefault();
        e.stopPropagation();
        if (!isHolding) {
            isHolding = true;
            captureTarget();
            startRecording(true);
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
                captureTarget();
                startRecording();
            }
            break;
        case 'insert-text':
            hideOverlay();
            // Direct mode still falls back to the editor when there's no
            // field to land in, so dictation is never silently dropped.
            if (insertMode === 'direct' && !draft.isOpen() && insertIntoTarget(msg.text)) break;
            draft.addText(msg.text);
            break;
        case 'info':
            draft.stopLive(false);   // "No speech detected": drop the live guess
            showOverlay('info', msg.message);
            setTimeout(hideOverlay, 2000);
            break;
        case 'error':
            draft.stopLive(true);    // keep the live text; better than nothing
            showOverlay('error', msg.message);
            setTimeout(hideOverlay, 4000);
            break;
    }
});

// ── Recording (runs in page context — mic permissions work here) ────────────

async function startRecording(fromHold = false) {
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

        // Let go before the mic was ready (e.g. answering the permission
        // prompt)? Then there's nothing to record.
        if (fromHold && !isHolding) {
            stream.getTracks().forEach(t => t.stop());
            return;
        }

        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : 'audio/webm';

        mediaRecorder = new MediaRecorder(stream, { mimeType });
        audioChunks = [];
        recordingStartTime = Date.now();
        const mySession = ++session;

        mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) audioChunks.push(e.data);
            maybeSendLive();
        };

        mediaRecorder.onstop = async () => {
            liveState = null;
            stopWaveform();
            stream.getTracks().forEach(t => t.stop());

            // Discard recordings shorter than 300ms
            const duration = Date.now() - recordingStartTime;
            if (duration < 300) {
                draft.stopLive(false);
                hideOverlay();
                return;
            }

            showOverlay('processing');
            if (draft.isLive()) draft.setNote('Finishing…');

            const audio = await blobToBase64(new Blob(audioChunks, { type: mimeType }));
            browser.runtime.sendMessage({ action: 'transcribe', audio, mimeType });
        };

        mediaRecorder.start(100);
        showOverlay('recording');
        startWaveform(stream);

        // Review mode: the editor is up from the first moment, not after release
        if (insertMode === 'review' || draft.isOpen()) draft.startLive();
        liveState = liveModel === 'off' ? null
            : { session: mySession, mimeType, busy: false, sentAt: recordingStartTime, stopped: false };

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

function isRecording(mySession) {
    return mySession === session && mediaRecorder && mediaRecorder.state === 'recording';
}

// Called on every recorder chunk (~100ms) and whenever an answer comes back
async function maybeSendLive() {
    const l = liveState;
    if (!l || l.busy || l.stopped || !isRecording(l.session)) return;
    const now = Date.now();
    if (now - l.sentAt < LIVE_MIN_NEW_MS || !audioChunks.length) return;
    if (now - recordingStartTime > LIVE_MAX_MS) {
        l.stopped = true;
        if (draft.isLive()) draft.setNote('Live text paused — the full transcript comes when you let go');
        return;
    }
    l.busy = true;
    l.sentAt = now;
    let res;
    try {
        const audio = await blobToBase64(new Blob(audioChunks, { type: l.mimeType }));
        res = await browser.runtime.sendMessage({ action: 'transcribe-partial', audio, mimeType: l.mimeType });
    } catch (_) {
        l.stopped = true;            // live text is a bonus; the final still happens
        return;
    } finally {
        l.busy = false;
    }
    if (!isRecording(l.session)) return;
    if (!res || res.error) { l.stopped = true; return; }
    if (res.text) showLive(res.text);
    maybeSendLive();                 // enough new sound piled up while we waited? go again
}

function showLive(text) {
    if (draft.isLive()) {
        draft.setLive(text);
    } else {
        // Direct mode: the pill shows the tail of what it's hearing
        overlayText.textContent = text.length > 48 ? '…' + text.slice(-47) : text;
    }
}

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

function recordingNow() {
    return !!(mediaRecorder && mediaRecorder.state === 'recording');
}

function stopRecording() {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
    }
}

// ── Target tracking ─────────────────────────────────────────────────────────

const TEXT_INPUT_TYPES = ['', 'text', 'search', 'url', 'email', 'tel'];

function isEditable(el) {
    if (!el) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === 'TEXTAREA') return !el.readOnly && !el.disabled;
    if (el.tagName === 'INPUT') {
        return TEXT_INPUT_TYPES.includes((el.getAttribute('type') || '').toLowerCase())
            && !el.readOnly && !el.disabled;
    }
    return false;
}

// Follow focus into open shadow roots (web components)
function deepActiveElement() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) {
        el = el.shadowRoot.activeElement;
    }
    return el;
}

// Remember the field and caret before our editor takes focus.
// While a draft is open, keep the original target — more dictation appends.
function captureTarget() {
    if (draft.isOpen()) return;
    const el = deepActiveElement();
    let sel = null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
        try { sel = { start: el.selectionStart, end: el.selectionEnd }; } catch (_) {}
    } else if (el && el.isContentEditable) {
        const s = window.getSelection();
        if (s.rangeCount) sel = { range: s.getRangeAt(0).cloneRange() };
    }
    target = { el, sel };
}

function restoreTarget() {
    const { el, sel } = target;
    el.focus({ preventScroll: true });
    if (!sel) return;
    try {
        if (sel.range) {
            const s = window.getSelection();
            s.removeAllRanges();
            s.addRange(sel.range);
        } else if (sel.start != null) {
            el.setSelectionRange(sel.start, sel.end);
        }
    } catch (_) { /* field changed under us — insert at its caret */ }
}

// Returns false if there's nowhere to put it
function insertIntoTarget(text) {
    if (!target || !isEditable(target.el) || !target.el.isConnected) return false;
    restoreTarget();
    insertText(target.el, text + ' ');
    return true;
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

// ── Draft editor: review and edit before it lands in the page ──────────────
// Enter inserts, Shift+Enter is a newline, Esc discards. Recording again
// while it's open appends. The page is touched once, with the final text.

const draft = (() => {
    let host = null, card, ta, insertBtn, discardBtn, hint, wave, waveCtx;
    let open = false;
    let live = false;       // recording now; textarea shows text as it forms
    let base = '';          // what was in the editor before this recording

    function build() {
        if (host) return;
        host = document.createElement('div');
        host.id = 'fvw-draft-host';
        const root = host.attachShadow({ mode: 'closed' });

        const style = document.createElement('style');
        style.textContent = `
            :host { all: initial; position: fixed; z-index: 2147483647; }
            .card {
                box-sizing: border-box;
                display: flex; flex-direction: column; gap: 8px;
                padding: 10px;
                background: #1a1a2e;
                border: 1px solid #e94560;
                border-radius: 10px;
                box-shadow: 0 8px 24px rgba(0,0,0,0.4);
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                font-size: 14px;
                color: #eee;
                animation: fvw-fadein 0.15s ease;
            }
            @keyframes fvw-fadein {
                from { opacity: 0; transform: translateY(4px); }
                to { opacity: 1; transform: translateY(0); }
            }
            textarea {
                box-sizing: border-box;
                width: 100%;
                min-height: 4.5em;
                max-height: 40vh;
                resize: vertical;
                padding: 8px;
                border: 1px solid #333;
                border-radius: 6px;
                background: #16213e;
                color: #eee;
                font: inherit;
                line-height: 1.4;
            }
            textarea:focus { outline: none; border-color: #e94560; }
            textarea::placeholder { color: #888; font-style: italic; }
            .card.live textarea { color: #b8b8c8; border-color: #e94560; }
            .card.live { animation: fvw-fadein 0.15s ease, fvw-pulse 1.6s ease-in-out infinite; }
            @keyframes fvw-pulse {
                0%, 100% { box-shadow: 0 8px 24px rgba(0,0,0,0.4); }
                50% { box-shadow: 0 8px 24px rgba(0,0,0,0.4), 0 0 0 3px rgba(233,69,96,0.35); }
            }
            .card.live button { opacity: 0.5; pointer-events: none; }
            .wave { display: none; width: 100%; height: 28px; }
            .card.live .wave { display: block; }
            .row { display: flex; align-items: center; gap: 8px; }
            .hint { flex: 1; font-size: 11px; color: #888; }
            button {
                font: inherit; font-size: 12px; font-weight: 500;
                padding: 5px 12px;
                border-radius: 6px;
                border: 1px solid #333;
                background: #16213e; color: #eee;
                cursor: pointer;
            }
            button:hover { border-color: #e94560; }
            button.primary { background: #e94560; border-color: #e94560; color: white; }
        `;
        root.appendChild(style);

        card = document.createElement('div');
        card.className = 'card';
        ta = document.createElement('textarea');
        ta.spellcheck = true;
        const row = document.createElement('div');
        row.className = 'row';
        hint = document.createElement('span');
        hint.className = 'hint';
        discardBtn = document.createElement('button');
        discardBtn.textContent = 'Discard';
        insertBtn = document.createElement('button');
        insertBtn.className = 'primary';
        row.append(hint, discardBtn, insertBtn);
        wave = document.createElement('canvas');
        wave.className = 'wave';
        waveCtx = wave.getContext('2d');
        card.append(ta, wave, row);
        root.appendChild(card);

        ta.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                commit();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                discard();
            }
        });
        ta.addEventListener('input', place);
        insertBtn.addEventListener('click', commit);
        discardBtn.addEventListener('click', discard);

        // Keep the page from seeing our typing and clicks. Events retarget
        // to the host, which isn't an input, so site shortcuts (GitHub's
        // "s", Gmail's "c") would otherwise fire as you edit.
        for (const type of ['keydown', 'keyup', 'keypress', 'beforeinput', 'input',
                            'paste', 'copy', 'cut', 'mousedown', 'mouseup', 'click',
                            'focusin', 'focusout', 'wheel']) {
            host.addEventListener(type, (e) => e.stopPropagation());
        }
    }

    function hasTarget() {
        return !!(target && isEditable(target.el) && target.el.isConnected);
    }

    function place() {
        const margin = 12;
        const vw = window.innerWidth, vh = window.innerHeight;
        const width = Math.min(520, vw - 2 * margin);
        card.style.width = width + 'px';
        const h = card.offsetHeight || 140;

        const r = hasTarget() ? target.el.getBoundingClientRect() : null;
        let left, top;
        if (r && r.width && r.height && r.bottom > 0 && r.top < vh) {
            left = Math.min(Math.max(r.left, margin), vw - width - margin);
            top = r.bottom + 8;                                  // below the field
            if (top + h > vh - margin) top = r.top - h - 8;      // else above it
            if (top < margin) top = vh - h - margin;             // else pin to bottom
        } else {
            left = vw - width - margin * 2;
            top = vh - h - 72;                                   // above the status pill
        }
        host.style.left = Math.max(margin, left) + 'px';
        host.style.top = Math.max(margin, top) + 'px';
    }

    function join(a, b) {
        const cur = a.replace(/\s+$/, '');
        return cur && b ? cur + ' ' + b : cur || b;
    }

    function show() {
        build();
        if (open) return;
        ta.value = '';
        host.style.display = '';
        if (!host.isConnected) document.documentElement.appendChild(host);
        open = true;
    }

    function ready() {
        const canInsert = hasTarget();
        insertBtn.textContent = canInsert ? 'Insert' : 'Copy';
        hint.textContent = (canInsert ? 'Enter inserts' : 'Enter copies')
            + ' · Shift+Enter newline · Esc discards · Alt+R adds more';
        place();
        ta.focus({ preventScroll: true });
        ta.selectionStart = ta.selectionEnd = ta.value.length;
    }

    function endLive() {
        live = false;
        card.classList.remove('live');
        ta.readOnly = false;
        ta.placeholder = '';
    }

    // Recording started: open (or keep) the editor, read-only until the
    // final text lands. Focus stays where it is until then.
    function startLive() {
        show();
        if (!live) base = ta.value;   // already live: previous final still on its way
        live = true;
        card.classList.add('live');
        ta.readOnly = true;
        ta.placeholder = 'Listening…';
        insertBtn.textContent = hasTarget() ? 'Insert' : 'Copy';
        setNote('Listening… let go of Alt+R to finish');
        place();
    }

    function setLive(text) {
        if (!live) return;
        ta.value = join(base, text);
        ta.scrollTop = ta.scrollHeight;
        place();
    }

    function drawWave(data) {
        if (!live) return;
        const w = wave.clientWidth, h = wave.clientHeight;
        if (!w || !h) return;
        const dpr = window.devicePixelRatio || 1;
        if (wave.width !== Math.round(w * dpr)) {
            wave.width = Math.round(w * dpr);
            wave.height = Math.round(h * dpr);
            waveCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        strokeWave(waveCtx, data, w, h, 'rgba(233, 69, 96, 0.2)', '#e94560');
    }

    function setNote(text) {
        if (hint) hint.textContent = text;
    }

    // Recording ended without a final transcript (too short, no speech,
    // error). keepPartial keeps the live text so a server error isn't a loss.
    function stopLive(keepPartial) {
        if (!live || recordingNow()) return;   // a newer recording owns the editor
        endLive();
        if (!keepPartial) ta.value = base;
        if (!ta.value.trim()) { close(); return; }
        ready();
    }

    function addText(text) {
        if (live) {
            base = join(base, text);       // final replaces the live guess
            ta.value = base;
            // Already recording again? Stay live; the new words go after this.
            if (recordingNow()) { place(); return; }
            endLive();
        } else if (!open) {
            show();
            ta.value = text;
        } else {
            ta.value = join(ta.value, text);
        }
        ready();
    }

    function close() {
        if (!host) return;
        if (live) endLive();
        host.style.display = 'none';
        ta.value = '';
        open = false;
    }

    function discard() {
        if (live) return;        // still recording; let it finish first
        close();
        if (hasTarget()) restoreTarget();
    }

    async function commit() {
        if (live) return;
        const text = ta.value.trim();
        close();
        if (!text) return;
        if (insertIntoTarget(text)) return;
        try {
            await navigator.clipboard.writeText(text);
            showOverlay('info', 'Copied to clipboard');
        } catch (_) {
            showOverlay('error', 'No text field to insert into');
        }
        setTimeout(hideOverlay, 2000);
    }

    return {
        addText, close, startLive, setLive, stopLive, setNote, drawWave,
        isOpen: () => open, isLive: () => live,
    };
})();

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

    // White on the red pill
    strokeWave(waveformCtx, data, w, h, 'rgba(255, 255, 255, 0.2)', 'rgba(255, 255, 255, 0.9)');
    // ...and red in the editor, where you're looking
    draft.drawWave(data);

    waveformAnimId = requestAnimationFrame(() => drawWaveform(w, h));
}

function strokeWave(ctx, data, w, h, lineColor, waveColor) {
    ctx.clearRect(0, 0, w, h);

    // Center reference line
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    ctx.strokeStyle = waveColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    const sliceWidth = w / data.length;
    let x = 0;
    for (let i = 0; i < data.length; i++) {
        const y = (data[i] / 128.0) * h / 2;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        x += sliceWidth;
    }
    ctx.stroke();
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
