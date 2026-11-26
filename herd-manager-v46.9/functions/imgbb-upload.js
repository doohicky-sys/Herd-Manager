// Cloudflare Pages Function — deployed automatically at /imgbb-upload
// (the file's path under /functions IS the route).
//
// Purpose: keep the ImgBB API key server-side. The browser sends us an image,
// we attach the real key, forward to ImgBB and hand back ImgBB's own JSON.
//
// v46.8 hardening — this endpoint used to accept ANY request that lacked a
// Sec-Fetch-Site/Origin header (e.g. plain curl), so anyone who found the URL
// could use it as a free image host on your ImgBB quota. Now:
//   1. A valid Supabase sign-in is REQUIRED (Authorization: Bearer <token>),
//      checked against Supabase itself, so only the signed-in family can upload.
//   2. The upload must really be an image (magic bytes checked), under the size cap.
//   3. The "re-upload from a URL" path only accepts ImgBB's own i.ibb.co links,
//      so it can't be used to make our server fetch arbitrary addresses.
//   4. CORS is no longer a wildcard; only the app's own origin is echoed back.
//
// Environment variables (Cloudflare → Workers & Pages → project → Settings):
//   IMGBB_KEY        (required, encrypted) your ImgBB API key
//   ALLOWED_ORIGINS  (optional) extra comma-separated origins, e.g. a custom domain
//   SUPABASE_URL / SUPABASE_ANON_KEY  (optional) default to this project's public values
//
// KEEP: a single onRequest export dispatching on request.method. Separate
// onRequestPost/onRequestGet exports returned 405 on the deployed site (a real,
// independently reported Cloudflare Pages issue). OPTIONS must also be answered.
const DEFAULT_SUPA_URL = "https://zpbvscpbnazqdsrxbovi.supabase.co";
const DEFAULT_SUPA_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpwYnZzY3BibmF6cWRzcnhib3ZpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkyNDYzMDcsImV4cCI6MjA5NDgyMjMwN30.NhoY86X5tpXDPrUqkxpuqxqader3gk_ACsR-0S1Zk_A";
const DEFAULT_ORIGINS = ["https://herd-manager-2qd.pages.dev"];
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const IBB_URL = /^https:\/\/i\.ibb\.co\/[A-Za-z0-9_\-\/.]+$/;
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

const tokenCache = new Map();   // token -> expiry ms (per isolate; saves a round trip per photo)

export async function onRequest(context) {
  const { request } = context;
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { ...corsHeaders(request, context.env), "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Max-Age": "86400" } });
  }
  if (request.method === "POST") return handlePost(context);
  return jsonError("This endpoint only accepts POST requests.", 405, request, context.env);
}

function allowedOrigins(env) {
  const extra = String((env && env.ALLOWED_ORIGINS) || "").split(",").map(s => s.trim()).filter(Boolean);
  return DEFAULT_ORIGINS.concat(extra);
}
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  return allowedOrigins(env).includes(origin) ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : { "Vary": "Origin" };
}

async function verifyUser(request, env) {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") || "");
  if (!m || m[1].length > 4096 || !JWT_SHAPE.test(m[1])) return false;
  const token = m[1], now = Date.now();
  if ((tokenCache.get(token) || 0) > now) return true;
  try {
    const r = await fetch(`${(env && env.SUPABASE_URL) || DEFAULT_SUPA_URL}/auth/v1/user`, {
      headers: { apikey: (env && env.SUPABASE_ANON_KEY) || DEFAULT_SUPA_KEY, Authorization: `Bearer ${token}` }
    });
    if (!r.ok) return false;
    tokenCache.set(token, now + 60000);
    if (tokenCache.size > 200) tokenCache.clear();
    return true;
  } catch (_) { return false; }
}

async function handlePost(context) {
  const { request, env } = context;

  // Defence in depth (the sign-in below is the real gate): a browser says where a
  // request came from, and a page on another site must not be able to drive this.
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  const origin = request.headers.get("Origin") || "";
  const sameOrigin = fetchSite ? fetchSite === "same-origin" : (!origin || allowedOrigins(env).includes(origin));
  if (!sameOrigin) return jsonError("Requests must come from the Herd Manager app.", 403, request, env);

  if (!(await verifyUser(request, env))) return jsonError("Please sign in again to upload photos.", 401, request, env);

  const contentLength = parseInt(request.headers.get("Content-Length") || "0", 10);
  if (contentLength > MAX_UPLOAD_BYTES * 1.4) return jsonError("That file is too large to upload.", 413, request, env);
  if (!env.IMGBB_KEY) return jsonError("Server is missing IMGBB_KEY — add it in Cloudflare Pages → Settings → Environment variables.", 500, request, env);

  let outgoing;
  try { outgoing = await buildImgbbForm(request); }
  catch (err) { return jsonError(err.message || "Could not read the upload from the request.", err.status || 400, request, env); }
  outgoing.append("key", env.IMGBB_KEY);

  let imgbbResponse;
  try { imgbbResponse = await fetch("https://api.imgbb.com/1/upload", { method: "POST", body: outgoing }); }
  catch (err) { return jsonError("Could not reach ImgBB right now. Please try again.", 502, request, env); }

  // ImgBB's own JSON passes straight through; 02-photos.js already reads it.
  return new Response(await imgbbResponse.text(), {
    status: imgbbResponse.status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders(request, env) }
  });
}

// ── What counts as an image ─────────────────────────────────────────────
function sniffImage(b) {                       // b: first bytes
  if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return true;                                  // JPEG
  if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return true;                  // PNG
  if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return true;                  // GIF
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return true; // WebP
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4D) return true;                                                    // BMP
  return false;
}
function reject(message, status) { const e = new Error(message); e.status = status || 400; return e; }
function checkBase64Image(str) {
  const s = String(str).replace(/\s+/g, "");
  if (!s || !/^[A-Za-z0-9+\/]+={0,2}$/.test(s)) throw reject("That doesn't look like an image.");
  if (s.length * 0.75 > MAX_UPLOAD_BYTES) throw reject("That file is too large to upload.", 413);
  let head; try { head = Uint8Array.from(atob(s.slice(0, 24)), c => c.charCodeAt(0)); } catch (_) { throw reject("That doesn't look like an image."); }
  if (!sniffImage(head)) throw reject("Only JPEG, PNG, GIF, WebP or BMP images can be uploaded.");
  return s;
}

// Accepts multipart/form-data with an "image" field (base64 string or file), or
// JSON { image } holding base64 or an i.ibb.co URL (the "optimise" path).
async function buildImgbbForm(request) {
  const contentType = request.headers.get("content-type") || "";
  const out = new FormData();
  if (contentType.includes("multipart/form-data")) {
    const image = (await request.formData()).get("image");
    if (!image) throw reject("No 'image' field in the upload.");
    if (typeof image === "string") { out.append("image", checkBase64Image(image)); return out; }
    if (image.size > MAX_UPLOAD_BYTES) throw reject("That file is too large to upload.", 413);
    if (!sniffImage(new Uint8Array(await image.slice(0, 16).arrayBuffer()))) throw reject("Only JPEG, PNG, GIF, WebP or BMP images can be uploaded.");
    out.append("image", image);
    return out;
  }
  if (contentType.includes("application/json")) {
    const body = await request.json();
    if (!body || typeof body.image !== "string" || !body.image) throw reject("No 'image' value in the JSON body.");
    if (/^https?:/i.test(body.image)) {
      if (!IBB_URL.test(body.image)) throw reject("Only existing ImgBB photos can be re-uploaded.");
      out.append("image", body.image);
    } else out.append("image", checkBase64Image(body.image));
    return out;
  }
  throw reject(`Unsupported content type: ${contentType || "(none)"}`);
}

function jsonError(message, status, request, env) {
  return new Response(JSON.stringify({ success: false, error: { message } }), {
    status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders(request, env) }
  });
}
