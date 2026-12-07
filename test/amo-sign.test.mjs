// Drives ci/amo-sign.mjs against a fake AMO API: fresh submit, a version
// that's already there (the 1.2.3 rerun), slow approval, rejection, wrong
// channel.  Every request must carry a valid HS256 JWT.
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = new URL('../ci/amo-sign.mjs', import.meta.url).pathname;
const VERSION = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url))).version;
const GUID = 'flaming-vulpine-whisperer@xram.net';
const ISS = 'user:12345:67', SECRET = 'not-a-real-secret';
const SIGNED = 'PK-signed-bytes';

function jwtOk(h) {
    const m = /^JWT (.+)\.(.+)\.(.+)$/.exec(h || '');
    if (!m) return false;
    const sig = createHmac('sha256', SECRET).update(`${m[1]}.${m[2]}`).digest('base64url');
    const body = JSON.parse(Buffer.from(m[2], 'base64url'));
    return sig === m[3] && body.iss === ISS && body.exp > Date.now() / 1000 && !!body.jti;
}

// state: { existing: null | {id, channel}, approveAfter: n polls, final: 'public' | 'disabled' }
function fakeAmo(state) {
    const log = [];
    let polls = 0, submitted = null;
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://x');
        log.push(`${req.method} ${url.pathname}`);
        const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
        if (!jwtOk(req.headers.authorization)) return send(401, { detail: 'bad jwt' });
        const addon = `/api/v5/addons/addon/${encodeURIComponent(GUID)}/`;
        let chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            const body = Buffer.concat(chunks).toString();
            if (req.method === 'GET' && url.pathname === addon + 'versions/') {
                if (url.searchParams.get('filter') !== 'all_with_unlisted') return send(400, {});
                const v = state.existing || submitted;
                return send(200, { next: null, results: v ? [{ id: v.id, version: VERSION, channel: v.channel }, { id: 1, version: '0.9' }] : [{ id: 1, version: '0.9' }] });
            }
            if (req.method === 'POST' && url.pathname === '/api/v5/addons/upload/') {
                if (!body.includes('name="channel"') || !body.includes('name="upload"')) return send(400, {});
                return send(201, { uuid: 'u-1', processed: false });
            }
            if (req.method === 'GET' && url.pathname === '/api/v5/addons/upload/u-1/') return send(200, { processed: true, valid: true });
            if (req.method === 'PUT' && url.pathname === addon) {
                if (JSON.parse(body).version.upload !== 'u-1') return send(400, {});
                submitted = { id: 999, channel: 'unlisted' };
                return send(201, { version: { id: 999, edit_url: 'https://amo/edit/999' } });
            }
            const vm = new RegExp(`^${addon.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}versions/(\\d+)/$`).exec(url.pathname);
            if (req.method === 'GET' && vm) {
                polls++;
                const status = polls > state.approveAfter ? state.final : 'unreviewed';
                return send(200, { id: +vm[1], edit_url: 'https://amo/edit', file: { status, url: status === 'public' ? `http://127.0.0.1:${server.address().port}/files/fvw-${VERSION}.xpi` : null } });
            }
            if (req.method === 'GET' && url.pathname === `/files/fvw-${VERSION}.xpi`) { res.writeHead(200); return res.end(SIGNED); }
            send(404, { detail: 'no route ' + url.pathname });
        });
    });
    return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, log })));
}

function run(port, env = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'amo-sign-'));
    const xpi = join(dir, 'unsigned.xpi'); writeFileSync(xpi, 'PK-unsigned');
    const out = join(dir, 'signed');
    return new Promise((resolve) => execFile('node', [SCRIPT, xpi, out], {
        env: { ...process.env, AMO_JWT_ISSUER: ISS, AMO_JWT_SECRET: SECRET, AMO_BASE_URL: `http://127.0.0.1:${port}/api/v5/`, AMO_POLL_MS: '20', ...env },
    }, (err, stdout, stderr) => {
        let files = []; try { files = readdirSync(out); } catch { }
        resolve({ code: err ? err.code : 0, out: stdout + stderr, files, signed: files[0] && readFileSync(join(out, files[0]), 'utf8') });
    }));
}

let fails = 0;
function check(name, ok, detail = '') { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '\n     ' + detail}`); }

async function scenario(name, state, env, expect) {
    const { server, log } = await fakeAmo(state);
    const r = await run(server.address().port, env);
    server.close();
    expect(r, log, (cond, what) => check(`${name}: ${what}`, cond, r.out.trim() + '\n     ' + log.join(', ')));
}

await scenario('fresh version', { existing: null, approveAfter: 2, final: 'public' }, {}, (r, log, ok) => {
    ok(r.code === 0, 'exits 0');
    ok(log.includes('POST /api/v5/addons/upload/') && log.some((l) => l.startsWith('PUT ')), 'uploads and submits');
    ok(r.signed === SIGNED, 'downloads the signed file');
});
await scenario('already on AMO (the 1.2.3 rerun)', { existing: { id: 6818263, channel: 'unlisted' }, approveAfter: 1, final: 'public' }, {}, (r, log, ok) => {
    ok(r.code === 0, 'exits 0');
    ok(!log.some((l) => l.includes('/upload/') || l.startsWith('PUT ')), 'no second upload');
    ok(log.some((l) => l.endsWith('/versions/6818263/')), 'polls the existing version');
    ok(r.signed === SIGNED, 'downloads the signed file');
});
await scenario('approval slower than the wait', { existing: null, approveAfter: 1e9, final: 'public' }, { AMO_WAIT_MIN: '0.003' }, (r, log, ok) => {
    ok(r.code === 1, 'exits 1');
    ok(/still waiting.*rerun this pipeline later/s.test(r.out), 'says a rerun picks it up');
    ok(r.files.length === 0, 'no file');
});
await scenario('rejected', { existing: null, approveAfter: 0, final: 'disabled' }, {}, (r, log, ok) => {
    ok(r.code === 1 && /rejected or disabled/.test(r.out), 'exits 1 and says rejected');
});
await scenario('same version in the other channel', { existing: { id: 5, channel: 'listed' }, approveAfter: 0, final: 'public' }, {}, (r, log, ok) => {
    ok(r.code === 1 && /bump the version/.test(r.out), 'exits 1 and says bump the version');
});

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log('all amo-sign checks passed');
