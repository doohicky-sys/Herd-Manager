// Tests for the Cloudflare upload function (functions/imgbb-upload.js) — run with: npm run test:function
// The function file uses ES-module syntax inside a .js file, so it's copied to a temp .mjs and imported.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = path.join(os.tmpdir(), `imgbb-fn-${process.pid}.mjs`);
fs.copyFileSync(path.join(here, '..', 'functions', 'imgbb-upload.js'), tmp);
const { onRequest } = await import(pathToFileURL(tmp).href);
let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

const GOOD = 'aaa.bbb.ccc', ORIGIN = 'https://herd-manager-2qd.pages.dev';
const PNG_B64 = Buffer.concat([Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]), Buffer.alloc(200, 1)]).toString('base64');
const TEXT_B64 = Buffer.from('<?php echo "not an image"; ?> padding padding padding').toString('base64');
let supaCalls = 0, imgbbBodies = [];
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.includes('/auth/v1/user')) { supaCalls++; const tok = (opts.headers.Authorization || '').replace('Bearer ', ''); return tok === GOOD ? new Response('{"id":"u1"}', { status: 200 }) : new Response('{}', { status: 401 }); }
  if (url.startsWith('https://api.imgbb.com/')) { imgbbBodies.push(opts.body); return new Response(JSON.stringify({ success: true, data: { url: 'https://i.ibb.co/x/y.jpg', thumb: { url: 'https://i.ibb.co/x/t.jpg' } } }), { status: 200 }); }
  throw new Error('unexpected fetch ' + url);
};
const env = { IMGBB_KEY: 'SECRET-KEY' };
const call = (init, ctxEnv = env) => onRequest({ request: new Request('https://herd-manager-2qd.pages.dev/imgbb-upload', init), env: ctxEnv });
const form = (b64) => { const f = new FormData(); f.append('image', b64); return f; };
const hdr = (extra = {}) => ({ Authorization: `Bearer ${GOOD}`, 'Sec-Fetch-Site': 'same-origin', ...extra });

let r = await call({ method: 'POST', body: form(PNG_B64) });
ok(r.status === 401, 'F1 no sign-in (plain curl) is refused with 401 — this was the open door');
ok(imgbbBodies.length === 0, 'F2 …and nothing was sent to ImgBB');
r = await call({ method: 'POST', headers: { Authorization: 'Bearer not-a-jwt' }, body: form(PNG_B64) });
ok(r.status === 401, 'F3 malformed token refused');
r = await call({ method: 'POST', headers: { Authorization: 'Bearer xxx.yyy.zzz', 'Sec-Fetch-Site': 'same-origin' }, body: form(PNG_B64) });
ok(r.status === 401, 'F4 well-formed but invalid token refused (Supabase says no)');
r = await call({ method: 'POST', headers: hdr(), body: form(PNG_B64) });
let j = await r.json();
ok(r.status === 200 && j.success && j.data.url.startsWith('https://i.ibb.co/'), 'F5 signed-in upload of a real image succeeds');
ok(imgbbBodies.length === 1 && imgbbBodies[0].get('key') === 'SECRET-KEY', 'F6 the server-side ImgBB key is attached');
ok(JSON.stringify(j).indexOf('SECRET-KEY') === -1, 'F7 the key never appears in the response');
const before = supaCalls; await call({ method: 'POST', headers: hdr(), body: form(PNG_B64) });
ok(supaCalls === before, 'F8 a verified token is cached (no extra Supabase round trip per photo)');
r = await call({ method: 'POST', headers: hdr(), body: form(TEXT_B64) });
ok(r.status === 400 && imgbbBodies.length === 2, 'F9 a non-image (script in disguise) is rejected before reaching ImgBB');
const big = Buffer.concat([Buffer.from([0xFF,0xD8,0xFF]), Buffer.alloc(11 * 1024 * 1024)]).toString('base64');
r = await call({ method: 'POST', headers: hdr(), body: form(big) });
ok(r.status === 413, 'F10 oversized upload refused (413)');
r = await call({ method: 'POST', headers: hdr({ 'Content-Type': 'application/json' }), body: JSON.stringify({ image: 'https://evil.example/secret.png' }) });
ok(r.status === 400, 'F11 URL re-upload refuses non-ImgBB addresses (no free fetch-anything proxy)');
r = await call({ method: 'POST', headers: hdr({ 'Content-Type': 'application/json' }), body: JSON.stringify({ image: 'http://169.254.169.254/latest/meta-data' }) });
ok(r.status === 400, 'F12 internal/metadata URLs refused');
r = await call({ method: 'POST', headers: hdr({ 'Content-Type': 'application/json' }), body: JSON.stringify({ image: 'https://i.ibb.co/abc123/photo.jpg' }) });
ok(r.status === 200, 'F13 re-uploading an existing ImgBB photo (the "optimise" feature) still works');
r = await call({ method: 'POST', headers: hdr({ 'Sec-Fetch-Site': 'cross-site' }), body: form(PNG_B64) });
ok(r.status === 403, 'F14 a request driven from another website is refused');
r = await call({ method: 'POST', headers: hdr({ Origin: ORIGIN }), body: form(PNG_B64) });
ok(r.headers.get('Access-Control-Allow-Origin') === ORIGIN, 'F15 the app\'s own origin is echoed back for CORS');
r = await call({ method: 'POST', headers: hdr({ Origin: 'https://evil.example', 'Sec-Fetch-Site': 'same-origin' }), body: form(PNG_B64) });
ok(r.headers.get('Access-Control-Allow-Origin') === null, 'F16 foreign origins get no CORS permission (no wildcard)');
r = await call({ method: 'OPTIONS', headers: { Origin: ORIGIN } });
ok(r.status === 204 && /Authorization/.test(r.headers.get('Access-Control-Allow-Headers')), 'F17 preflight allows the Authorization header');
r = await call({ method: 'GET' });
ok(r.status === 405, 'F18 GET still refused');
r = await call({ method: 'POST', headers: hdr(), body: form(PNG_B64) }, {});
ok(r.status === 500, 'F19 missing IMGBB_KEY gives a clear server error');
const f2 = new FormData(); f2.append('image', new File([new Uint8Array([0xFF,0xD8,0xFF,0xE0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16])], 'p.jpg', { type: 'image/jpeg' }));
r = await call({ method: 'POST', headers: hdr(), body: f2 });
ok(r.status === 200, 'F20 a real file upload (multipart File) works');
const f3 = new FormData(); f3.append('image', new File([new TextEncoder().encode('<script>alert(1)</script>')], 'x.jpg', { type: 'image/jpeg' }));
r = await call({ method: 'POST', headers: hdr(), body: f3 });
ok(r.status === 400, 'F21 a file named .jpg that isn\'t an image is rejected by content, not by its name');
fs.unlinkSync(tmp);
console.log(fail ? `\n${fail} FAILED` : '\nALL FUNCTION CHECKS PASSED'); process.exit(fail ? 1 : 0);
