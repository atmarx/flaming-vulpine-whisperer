// Drives content.js in headless Firefox with a stubbed `browser` API.
import { firefox } from 'playwright-core';
import { readFileSync } from 'node:fs';

const contentJs = readFileSync(new URL('../content.js', import.meta.url), 'utf8');

const html = `<!doctype html><html><body style="height:2000px">
<textarea id="t" style="width:400px;height:80px">hello world</textarea>
<div id="ce" contenteditable="true" style="width:400px;border:1px solid">alpha omega</div>
<input id="pw" type="password">
</body></html>`;

// opts.live: liveModel setting; opts.partialDelay: ms before a live result returns
const stub = (mode, opts = {}) => `
window.__keys = 0;
document.addEventListener('keydown', () => { window.__keys++; });  // a page shortcut handler
// Tests only: open the shadow roots so we can read the editor
const attach = Element.prototype.attachShadow;
Element.prototype.attachShadow = function (o) { return (this.__root = attach.call(this, { ...o, mode: 'open' })); };
window.__sent = [];
window.browser = {
  storage: { local: { get: async () => ({ insertMode: '${mode}', liveModel: ${JSON.stringify(opts.live ?? '')} }) }, onChanged: { addListener() {} } },
  runtime: {
    onMessage: { addListener(fn) { window.__onMsg = fn; } },
    sendMessage: async (m) => {
      window.__sent.push(m.action);
      if (m.action !== 'transcribe-partial') return;
      const n = window.__sent.filter(a => a === 'transcribe-partial').length;
      await new Promise(r => setTimeout(r, ${opts.partialDelay ?? 20}));
      return { text: 'partial ' + n };
    },
  },
};`;

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + detail}`);
  if (!ok) failures++;
};

const browser = await firefox.launch({
  headless: true,
  // A fake mic (a tone) so real MediaRecorder recordings run without prompts
  firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true },
});

async function fresh(mode, opts) {
  const page = await browser.newPage();
  // getUserMedia needs a secure context; localhost counts
  await page.route('http://localhost/', (r) => r.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('http://localhost/');
  await page.addScriptTag({ content: stub(mode, opts) });
  await page.addScriptTag({ content: contentJs });
  await page.waitForTimeout(50);
  return page;
}
const send = (page, text) => page.evaluate((t) => window.__onMsg({ action: 'insert-text', text: t }), text);
const active = (page) => page.evaluate(() => document.activeElement?.id);

// 1. Review mode: caret restored, edits kept, Enter inserts
{
  const page = await fresh('review');
  await page.focus('#t');
  await page.evaluate(() => { const t = document.getElementById('t'); t.setSelectionRange(6, 6); });
  await page.evaluate(() => captureTarget());
  await send(page, 'there');
  check('draft opens and takes focus', (await active(page)) === 'fvw-draft-host', await active(page));
  const keysBefore = await page.evaluate(() => window.__keys);
  await page.keyboard.type(' friend');
  check('page shortcut handlers do not see draft typing', (await page.evaluate(() => window.__keys)) === keysBefore);
  await send(page, 'again');   // second dictation appends
  await page.keyboard.press('Enter');
  const v = await page.$eval('#t', (t) => t.value);
  check('Enter inserts edited text at original caret', v === 'hello there friend again world', JSON.stringify(v));
  check('focus returns to field', (await active(page)) === 't', await active(page));
  await page.close();
}

// 2. Esc discards and restores focus
{
  const page = await fresh('review');
  await page.focus('#t');
  await page.evaluate(() => captureTarget());
  await send(page, 'nope');
  await page.keyboard.press('Escape');
  check('Esc leaves field unchanged', (await page.$eval('#t', (t) => t.value)) === 'hello world');
  check('Esc returns focus to field', (await active(page)) === 't', await active(page));
  check('draft hidden after Esc', await page.evaluate(() => document.getElementById('fvw-draft-host').style.display === 'none'));
  await page.close();
}

// 3. contentEditable: caret range survives the editor taking focus
{
  const page = await fresh('review');
  await page.evaluate(() => {
    const ce = document.getElementById('ce'); ce.focus();
    const r = document.createRange(); r.setStart(ce.firstChild, 6); r.collapse(true);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    captureTarget();
  });
  await send(page, 'beta');
  await page.keyboard.press('Enter');
  const v = await page.$eval('#ce', (e) => e.textContent);
  check('contentEditable insert at saved caret', v.replace(/ /g, ' ') === 'alpha beta omega', JSON.stringify(v));
  await page.close();
}

// 4. Direct mode inserts straight in, no editor
{
  const page = await fresh('direct');
  await page.focus('#t');
  await page.evaluate(() => { document.getElementById('t').setSelectionRange(11, 11); captureTarget(); });
  await send(page, 'direct');
  check('direct mode inserts', (await page.$eval('#t', (t) => t.value)) === 'hello worlddirect ');
  check('direct mode opens no editor', await page.evaluate(() => !document.getElementById('fvw-draft-host') || document.getElementById('fvw-draft-host').style.display === 'none'));
  await page.close();
}

// 5. Direct mode, unsupported field (password) falls back to the editor instead of dropping text
{
  const page = await fresh('direct');
  await page.focus('#pw');
  await page.evaluate(() => captureTarget());
  await send(page, 'secret');
  check('direct mode w/o valid field falls back to editor', (await active(page)) === 'fvw-draft-host', await active(page));
  check('password field untouched', (await page.$eval('#pw', (e) => e.value)) === '');
  await page.close();
}

// 6. Editor placement stays inside the viewport
{
  const page = await fresh('review');
  await page.focus('#t');
  await page.evaluate(() => captureTarget());
  await send(page, 'where am i');
  const box = await page.evaluate(() => {
    const h = document.getElementById('fvw-draft-host');
    return { left: parseFloat(h.style.left), top: parseFloat(h.style.top), vw: innerWidth, vh: innerHeight };
  });
  check('editor positioned in viewport', box.left >= 0 && box.top >= 0 && box.left < box.vw && box.top < box.vh, JSON.stringify(box));
  await page.close();
}

// ── Live text ───────────────────────────────────────────────────────────────

const editor = (page) => page.evaluate(() => {
  const h = document.getElementById('fvw-draft-host');
  const ta = h?.__root.querySelector('textarea');
  return h && { shown: h.style.display !== 'none', value: ta.value, readOnly: ta.readOnly,
                live: h.__root.querySelector('.card').classList.contains('live') };
});
const pill = (page) => page.evaluate(() => document.getElementById('fvw-overlay-host')?.__root.querySelector('span')?.textContent);
const sent = (page, action) => page.evaluate((a) => window.__sent.filter(x => x === a).length, action);
const holdAltR = async (page) => { await page.keyboard.down('Alt'); await page.keyboard.down('r'); };
const releaseAltR = async (page) => { await page.keyboard.up('r'); await page.keyboard.up('Alt'); };

// 7. Review mode: editor opens on press, shows live text, final replaces it
{
  const page = await fresh('review');
  await page.focus('#t');
  await page.evaluate(() => document.getElementById('t').setSelectionRange(11, 11));
  await holdAltR(page);
  await page.waitForTimeout(300);
  let ed = await editor(page);
  check('editor opens as soon as recording starts', ed?.shown && ed.live, JSON.stringify(ed));
  check('Insert button is labelled while listening', await page.evaluate(() =>
    document.getElementById('fvw-draft-host').__root.querySelector('button.primary').textContent === 'Insert'));
  check('focus stays in the page while listening', (await active(page)) === 't', await active(page));
  await page.waitForTimeout(1500);
  ed = await editor(page);
  check('live text shows while still talking', /^partial \d+$/.test(ed.value) && ed.readOnly, JSON.stringify(ed));
  await page.keyboard.press('Escape');
  check('Esc while recording does not discard', (await editor(page)).shown);
  await releaseAltR(page);
  await page.waitForFunction(() => window.__sent.includes('transcribe'));
  await send(page, 'final words');
  ed = await editor(page);
  check('final text replaces the live text', ed.value === 'final words' && !ed.readOnly && !ed.live, JSON.stringify(ed));
  check('editor takes focus once final lands', (await active(page)) === 'fvw-draft-host', await active(page));
  await page.keyboard.press('Enter');
  const v = await page.$eval('#t', (t) => t.value);
  check('live session inserts only the final text', v === 'hello worldfinal words ', JSON.stringify(v));
  await page.close();
}

// 8. Appending: live text goes after what's already in the editor
{
  const page = await fresh('review');
  await page.focus('#t');
  await page.evaluate(() => captureTarget());
  await send(page, 'one');
  await holdAltR(page);
  await page.waitForTimeout(1200);
  const ed = await editor(page);
  check('live text appends after existing draft', /^one partial \d+$/.test(ed.value), JSON.stringify(ed));
  await releaseAltR(page);
  await page.waitForFunction(() => window.__sent.includes('transcribe'));
  await send(page, 'two');
  check('final appends to existing draft', (await editor(page)).value === 'one two');
  await page.close();
}

// 9. A live result that lands after release is dropped; no speech closes the editor
{
  const page = await fresh('review', { partialDelay: 900 });
  await page.focus('#t');
  await holdAltR(page);
  await page.waitForTimeout(1000);          // first live request is in flight
  await releaseAltR(page);
  await page.waitForTimeout(1000);          // ...and has now come back
  check('late live result ignored after release', (await editor(page)).value === '', JSON.stringify(await editor(page)));
  await page.evaluate(() => window.__onMsg({ action: 'info', message: 'No speech detected' }));
  check('no speech closes an editor opened just for this', !(await editor(page)).shown);
  check('field untouched', (await page.$eval('#t', (t) => t.value)) === 'hello world');
  await page.close();
}

// 10. Live off: editor still opens on press, but nothing extra is sent
{
  const page = await fresh('review', { live: 'off' });
  await page.focus('#t');
  await holdAltR(page);
  await page.waitForTimeout(1500);
  check('live off: editor opens on press', (await editor(page))?.shown);
  check('live off: no live requests', (await sent(page, 'transcribe-partial')) === 0);
  await releaseAltR(page);
  await page.waitForFunction(() => window.__sent.includes('transcribe'));
  await send(page, 'plain');
  check('live off: final lands as before', (await editor(page)).value === 'plain');
  await page.close();
}

// 11. Server error keeps the live text instead of losing it
{
  const page = await fresh('review');
  await page.focus('#t');
  await holdAltR(page);
  await page.waitForTimeout(1200);
  await releaseAltR(page);
  await page.waitForFunction(() => window.__sent.includes('transcribe'));
  await page.evaluate(() => window.__onMsg({ action: 'error', message: 'Server 500' }));
  const ed = await editor(page);
  check('error keeps live text, editable', ed.shown && /^partial \d+$/.test(ed.value) && !ed.readOnly, JSON.stringify(ed));
  await page.close();
}

// 12. Alt+R again before the previous final arrives: no duplicated words
{
  const page = await fresh('review');
  await page.focus('#t');
  await holdAltR(page);
  await page.waitForTimeout(1000);
  await releaseAltR(page);
  await page.waitForFunction(() => window.__sent.includes('transcribe'));
  await holdAltR(page);                      // second recording starts...
  await page.waitForTimeout(100);
  await send(page, 'first');                 // ...then the first final lands
  let ed = await editor(page);
  check('first final lands while second records', ed.value === 'first' && ed.live, JSON.stringify(ed));
  await page.waitForTimeout(1200);
  ed = await editor(page);
  check('second live text follows the first final', /^first partial \d+$/.test(ed.value), JSON.stringify(ed));
  await releaseAltR(page);
  await page.waitForFunction(() => window.__sent.filter(a => a === 'transcribe').length === 2);
  await send(page, 'second');
  ed = await editor(page);
  check('back-to-back recordings join cleanly', ed.value === 'first second' && !ed.live, JSON.stringify(ed));
  await page.close();
}

// 13. Cadence: a fast server gets a new pass every ~0.4s; the editor draws the waveform
{
  const page = await fresh('review');
  await page.focus('#t');
  await holdAltR(page);
  await page.waitForTimeout(2200);
  const n = await sent(page, 'transcribe-partial');
  check('live passes every ~0.4s on a fast server', n >= 4 && n <= 6, String(n));
  const inked = await page.evaluate(() => {
    const c = document.getElementById('fvw-draft-host').__root.querySelector('canvas.wave');
    if (!c || !c.width || getComputedStyle(c).display === 'none') return -1;
    const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let on = 0; for (let i = 3; i < px.length; i += 4) if (px[i]) on++;
    return on;
  });
  check('editor shows the waveform while live', inked > 50, String(inked));
  await releaseAltR(page);
  await page.waitForFunction(() => window.__sent.includes('transcribe'));
  await send(page, 'done');
  check('waveform hides once final lands', await page.evaluate(() =>
    getComputedStyle(document.getElementById('fvw-draft-host').__root.querySelector('canvas.wave')).display === 'none'));
  await page.close();
}

// 14. A slow server: never more than one pass in flight
{
  const page = await fresh('review', { partialDelay: 600 });
  await page.evaluate(() => {
    window.__inflight = 0; window.__maxInflight = 0;
    const orig = browser.runtime.sendMessage;
    browser.runtime.sendMessage = async (m) => {
      if (m.action !== 'transcribe-partial') return orig(m);
      window.__maxInflight = Math.max(window.__maxInflight, ++window.__inflight);
      try { return await orig(m); } finally { window.__inflight--; }
    };
  });
  await page.focus('#t');
  await holdAltR(page);
  await page.waitForTimeout(2500);
  check('one live pass in flight at a time', (await page.evaluate(() => window.__maxInflight)) === 1);
  const n = await sent(page, 'transcribe-partial');
  check('slow server gets passes back to back', n >= 3 && n <= 4, String(n));
  await releaseAltR(page);
  await page.close();
}

// 15. Direct mode: no editor; the pill shows what it's hearing
{
  const page = await fresh('direct');
  await page.focus('#t');
  await holdAltR(page);
  await page.waitForTimeout(1200);
  check('direct mode: pill shows live text', /^partial \d+$/.test(await pill(page) || ''), await pill(page));
  check('direct mode: no editor while live', !(await editor(page))?.shown);
  await releaseAltR(page);
  await page.close();
}

await browser.close();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
