#!/usr/bin/env node
// Sign the built .xpi through addons.mozilla.org, safely re-runnable.
//
// `web-ext sign` gives up when approval is slow, and a rerun can never
// recover: AMO already has that version, so the upload gets a 409.  This does
// the same API calls web-ext does (lib/util/submit-addon.js, AMO API v5), plus
// one branch: if the version already exists, find it and carry on waiting.
//
//   node ci/amo-sign.mjs <unsigned.xpi> <out-dir>
//
// Env: AMO_JWT_ISSUER, AMO_JWT_SECRET (Developer Hub → Manage API Keys)
//      AMO_CHANNEL      unlisted (default) or listed
//      AMO_WAIT_MIN     minutes to wait for approval (default 40)
//      AMO_BASE_URL     default https://addons.mozilla.org/api/v5/ (tests point it elsewhere)
//
// Exit 0 with the signed file in <out-dir>; 1 on any failure, with a sentence
// saying what to do.  "Still waiting for approval" is a failure too, but a
// rerun later picks it up where it left off.

import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';

const [xpiPath, outDir] = process.argv.slice(2);
const { AMO_JWT_ISSUER: iss, AMO_JWT_SECRET: secret } = process.env;
const channel = process.env.AMO_CHANNEL || 'unlisted';
const waitMs = Number(process.env.AMO_WAIT_MIN || 40) * 60000;
const poll = Number(process.env.AMO_POLL_MS || 10000);
const base = new URL(process.env.AMO_BASE_URL || 'https://addons.mozilla.org/api/v5/');

function die(msg) { console.error(`amo-sign: ${msg}`); process.exit(1); }
if (!xpiPath || !outDir) die('usage: node ci/amo-sign.mjs <unsigned.xpi> <out-dir>');
if (!iss || !secret) die('AMO_JWT_ISSUER and AMO_JWT_SECRET must be set');
if (!['listed', 'unlisted'].includes(channel)) die(`AMO_CHANNEL must be listed or unlisted, not ${channel}`);

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
const guid = manifest.browser_specific_settings.gecko.id;
const version = manifest.version;
const addonUrl = new URL(`addons/addon/${encodeURIComponent(guid)}/`, base);

// HS256 JWT, as AMO wants it: iss = the key, short-lived, a fresh jti each time
const b64url = (b) => Buffer.from(b).toString('base64url');
function jwt() {
    const iat = Math.floor(Date.now() / 1000);
    const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = b64url(JSON.stringify({ iss, jti: randomUUID(), iat, exp: iat + 300 }));
    const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
    return `${head}.${body}.${sig}`;
}

async function api(url, { method = 'GET', body, json } = {}) {
    const headers = { Authorization: `JWT ${jwt()}`, Accept: 'application/json' };
    if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    const r = await fetch(url, { method, headers, body });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, ok: r.ok, data };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(`amo-sign: ${m}`);

async function upload() {
    const form = new FormData();
    form.set('channel', channel);
    form.set('upload', new Blob([readFileSync(xpiPath)]), basename(xpiPath));
    const up = await api(new URL('addons/upload/', base), { method: 'POST', body: form });
    if (!up.ok) die(`upload refused (${up.status}): ${JSON.stringify(up.data)}`);
    say(`uploaded, validating (upload ${up.data.uuid})`);
    for (const until = Date.now() + 300000; Date.now() < until; await sleep(Math.min(poll, 5000))) {
        const d = await api(new URL(`addons/upload/${up.data.uuid}/`, base));
        if (!d.ok) die(`validation check failed (${d.status}): ${JSON.stringify(d.data)}`);
        if (!d.data.processed) continue;
        if (!d.data.valid) die(`validation failed: ${JSON.stringify(d.data.validation, null, 2)}`);
        return up.data.uuid;
    }
    die('validation took over 5 minutes; rerun the pipeline');
}

// The existing version of this number, any channel, or null
async function findVersion() {
    let url = new URL('versions/?filter=all_with_unlisted&page_size=50', addonUrl);
    while (url) {
        const r = await api(url);
        if (!r.ok) die(`listing versions failed (${r.status}): ${JSON.stringify(r.data)}`);
        const hit = r.data.results.find((v) => v.version === version);
        if (hit) return hit;
        url = r.data.next ? new URL(r.data.next) : null;
    }
    return null;
}

async function submitOrFind() {
    const existing = await findVersion();
    if (existing) {
        if (existing.channel && existing.channel !== channel) {
            die(`${version} is already on AMO in the ${existing.channel} channel; bump the version`);
        }
        say(`${version} is already on AMO (version ${existing.id}); picking it up`);
        return existing.id;
    }
    const uuid = await upload();
    const r = await api(addonUrl, { method: 'PUT', json: { version: { upload: uuid } } });
    if (r.status === 409) {                       // lost a race with another run
        const again = await findVersion();
        if (again) return again.id;
    }
    if (!r.ok) die(`submission refused (${r.status}): ${JSON.stringify(r.data)}`);
    say(`submitted ${version} to the ${channel} channel (version ${r.data.version.id})`);
    return r.data.version.id;
}

async function waitForSigned(id) {
    const url = new URL(`versions/${id}/`, addonUrl);
    let last = '';
    for (const until = Date.now() + waitMs; ; await sleep(poll)) {
        const r = await api(url);
        if (!r.ok) die(`version check failed (${r.status}): ${JSON.stringify(r.data)}`);
        const file = r.data.file || {};
        if (file.status === 'public' && file.url) return file.url;
        if (file.status === 'disabled') die(`Mozilla rejected or disabled ${version}; see ${r.data.edit_url || 'the Developer Hub'}`);
        if (file.status !== last) { say(`waiting for approval (file status: ${file.status || 'none yet'})`); last = file.status; }
        if (Date.now() > until) {
            die(`${version} is still waiting for Mozilla's approval after ${waitMs / 60000} min.  ` +
                `Nothing is lost: rerun this pipeline later and it picks up from here.  ` +
                `Status: ${r.data.edit_url || 'Developer Hub'}`);
        }
    }
}

async function download(fileUrl) {
    const r = await fetch(fileUrl, { headers: { Authorization: `JWT ${jwt()}` } });
    if (!r.ok) die(`download of the signed file failed (${r.status})`);
    mkdirSync(outDir, { recursive: true });
    const dest = join(outDir, basename(new URL(fileUrl).pathname));
    writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
    say(`signed: ${dest}`);
}

const id = await submitOrFind();
await download(await waitForSigned(id));
