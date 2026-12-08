// AMO listing screenshots, 1280×800, staged with made-up text.
// The real content.js and options.html run in headless Firefox with a fake
// mic (a test tone) and a stubbed `browser` API; transcripts are scripted.
//
//   cd test && node screenshots.mjs        → ../amo/screenshots/*.png
import { firefox } from 'playwright-core';
import { readFileSync, mkdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const out = new URL('amo/screenshots/', root).pathname;
mkdirSync(out, { recursive: true });

const SAID = 'Tried the overnight method this weekend and the crust came out perfect. '
    + 'My kitchen is cold too, so the second rise took an extra forty minutes.';
const NOTE = 'Remember to buy stakes and twine on Saturday, and ask Priya whether the seed swap is still on for the twelfth.';

// Partial n shows the first n/steps of the words, like live text catching up
const stub = (sentence, mode = 'review') => `
const attach = Element.prototype.attachShadow;
Element.prototype.attachShadow = function (o) { return (this.__root = attach.call(this, { ...o, mode: 'open' })); };
window.__n = 0;
window.browser = {
  storage: { local: { get: async () => ({ insertMode: '${mode}', liveModel: '' }) }, onChanged: { addListener() {} } },
  runtime: {
    onMessage: { addListener(fn) { window.__onMsg = fn; } },
    sendMessage: async (m) => {
      if (m.action !== 'transcribe-partial') return;
      const words = ${JSON.stringify(sentence)}.split(' ');
      const n = Math.min(words.length, Math.ceil(words.length * ++window.__n / 6));
      await new Promise(r => setTimeout(r, 150));
      return { text: words.slice(0, n).join(' ') };
    },
  },
};`;

const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; font: 16px/1.55 Georgia, "DejaVu Serif", serif; color: #2b2622; background: #f6f1ea; }
  header { background: #3d5a4a; color: #f6f1ea; padding: 14px 48px; font: 600 18px system-ui, sans-serif; letter-spacing: .02em; }
  header span { font-weight: 400; opacity: .75; margin-left: 12px; font-size: 15px; }
  main { max-width: 760px; margin: 28px auto; padding: 0 24px; }
  h1 { font-size: 28px; margin: 0 0 4px; } .meta { color: #7a6f66; font: 14px system-ui, sans-serif; margin-bottom: 18px; }
  .post { background: #fff; border-radius: 8px; padding: 18px 22px; margin-bottom: 18px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
  .who { font: 600 14px system-ui, sans-serif; color: #3d5a4a; margin-bottom: 6px; }
  textarea { width: 100%; box-sizing: border-box; height: 96px; font: 16px/1.5 system-ui, sans-serif; padding: 10px 12px; border: 1px solid #c9bfb4; border-radius: 6px; }
  button { margin-top: 10px; font: 600 14px system-ui, sans-serif; background: #3d5a4a; color: #fff; border: 0; border-radius: 6px; padding: 8px 18px; }
  p { margin: 0 0 14px; }
</style></head><body>${body}</body></html>`;

const forum = page(`<header>Hearth &amp; Crumb <span>Community forum</span></header><main>
  <h1>Overnight sourdough for cold kitchens</h1><div class="meta">Baking › Bread · 14 replies</div>
  <div class="post"><div class="who">marguerite_bakes</div><p>After a winter of flat loaves I finally have a schedule that works when the kitchen sits around 17°C. Mix at 8pm, stretch and fold twice before bed, shape in the morning.</p></div>
  <div class="post"><div class="who">Reply</div><textarea id="reply" placeholder="Write a reply…"></textarea><button>Post reply</button></div>
</main>`);

const article = page(`<header>The Patient Gardener <span>Notes from a small plot</span></header><main>
  <h1>Staking tomatoes before they sprawl</h1><div class="meta">March 3 · 6 min read</div>
  <p>Every year I promise myself I'll stake the tomatoes early, and every year they get ahead of me. By the time the first trusses set, the plants are leaning on each other like tired commuters, and untangling them snaps more stems than it saves.</p>
  <p>This year the stakes go in at planting. A single two-metre stake per plant, driven in before the roots spread, so nothing gets speared later. Tie loosely with soft twine in a figure eight: one loop around the stake, one around the stem, so the stem can thicken without being strangled.</p>
  <p>Cordon varieties get their side shoots pinched out weekly. Bush types are left alone; they were never going to stay tidy, and that's fine.</p>
</main>`);

const browser = await firefox.launch({
    headless: true,
    firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true },
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });

async function scene(html, sentence) {
    const p = await ctx.newPage();
    await p.route('http://localhost/', (r) => r.fulfill({ contentType: 'text/html', body: html }));
    await p.goto('http://localhost/');
    await p.addScriptTag({ content: stub(sentence) });
    await p.addScriptTag({ content: read('content.js') });
    await p.waitForTimeout(100);
    return p;
}
const shot = (p, name) => p.screenshot({ path: out + name }).then(() => console.log('wrote', name));
const liveWords = (p) => p.evaluate(() => document.getElementById('fvw-draft-host')?.__root.querySelector('textarea')?.value.split(' ').length || 0);

// 1 and 2: forum reply, live text mid-sentence, then the final in review
{
    const p = await scene(forum, SAID);
    await p.focus('#reply');
    await p.keyboard.down('Alt'); await p.keyboard.down('r');
    for (let i = 0; i < 100 && (await liveWords(p)) < 12; i++) await p.waitForTimeout(100);
    await p.waitForTimeout(150);
    await shot(p, '1-live-text.png');
    await p.keyboard.up('r'); await p.keyboard.up('Alt');
    await p.waitForTimeout(300);
    await p.evaluate((t) => window.__onMsg({ action: 'insert-text', text: t }), SAID);
    await p.waitForTimeout(300);
    await shot(p, '2-review.png');
    await p.close();
}

// 3: no text box: the editor opens in the corner and copies
{
    const p = await scene(article, NOTE);
    await p.mouse.click(640, 600);   // focus the page, not a field
    await p.keyboard.down('Alt'); await p.keyboard.down('r');
    await p.waitForTimeout(1200);
    await p.keyboard.up('r'); await p.keyboard.up('Alt');
    await p.waitForTimeout(300);
    await p.evaluate((t) => window.__onMsg({ action: 'insert-text', text: t }), NOTE);
    await p.waitForTimeout(300);
    await shot(p, '3-no-text-box.png');
    await p.close();
}

// 4: settings, after "Fetch models" against a made-up server
{
    const p = await ctx.newPage();
    const files = { 'options.html': 'text/html', 'options.js': 'text/javascript', 'endpoint.js': 'text/javascript' };
    await p.route('http://localhost/**', (r) => {
        const f = new URL(r.request().url()).pathname.slice(1);
        if (f === '') return r.fulfill({ contentType: 'text/html', body: `<!doctype html><body style="margin:0;background:#e7e5ea;font:15px system-ui,sans-serif">
            <div style="width:620px;margin:40px auto;border-radius:10px;overflow:hidden;box-shadow:0 6px 24px rgba(0,0,0,.18)">
            <iframe src="/options.html" style="display:block;width:620px;height:720px;border:0"></iframe></div></body>` });
        if (f === 'options.html') return r.fulfill({ contentType: 'text/html', body: read(f).replace('<script src="endpoint.js">', `<script>
            const store = { endpoint: 'https://voice.example.com', model: 'Systran/faster-whisper-large-v3', language: '',
                vocabulary: 'Priya, sourdough, levain, Kubernetes', insertMode: 'review', liveModel: 'Systran/faster-distil-whisper-small.en' };
            window.browser = { storage: { local: { get: async () => ({ ...store }), set: async (o) => Object.assign(store, o) } } };
            </script><script src="endpoint.js">`) });
        if (files[f]) return r.fulfill({ contentType: files[f], body: read(f) });
        if (f.startsWith('icons/')) return r.fulfill({ contentType: f.endsWith('.webp') ? 'image/webp' : 'image/png', body: readFileSync(new URL(f, root)) });
        r.fulfill({ status: 404, body: '' });
    });
    await p.route('https://voice.example.com/v1/models', (r) => r.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ data: [{ id: 'Systran/faster-whisper-large-v3' }, { id: 'Systran/faster-distil-whisper-small.en' }, { id: 'Systran/faster-whisper-base' }] }) }));
    await p.goto('http://localhost/');
    const f = p.frameLocator('iframe');
    await f.locator('#fetch-models').click();
    await p.waitForTimeout(500);
    await shot(p, '4-settings.png');
    await p.close();
}

await browser.close();
