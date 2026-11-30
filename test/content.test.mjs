// Drives content.js in headless Firefox with a stubbed `browser` API.
import { firefox } from 'playwright-core';
import { readFileSync } from 'node:fs';

const contentJs = readFileSync(new URL('../content.js', import.meta.url), 'utf8');

const html = `<!doctype html><html><body style="height:2000px">
<textarea id="t" style="width:400px;height:80px">hello world</textarea>
<div id="ce" contenteditable="true" style="width:400px;border:1px solid">alpha omega</div>
<input id="pw" type="password">
</body></html>`;

const stub = (mode) => `
window.__keys = 0;
document.addEventListener('keydown', () => { window.__keys++; });  // a page shortcut handler
window.browser = {
  storage: { local: { get: async () => ({ insertMode: '${mode}' }) }, onChanged: { addListener() {} } },
  runtime: { onMessage: { addListener(fn) { window.__onMsg = fn; } }, sendMessage: async () => {} },
};`;

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + detail}`);
  if (!ok) failures++;
};

const browser = await firefox.launch({ headless: true });

async function fresh(mode) {
  const page = await browser.newPage();
  await page.setContent(html);
  await page.addScriptTag({ content: stub(mode) });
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

await browser.close();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
