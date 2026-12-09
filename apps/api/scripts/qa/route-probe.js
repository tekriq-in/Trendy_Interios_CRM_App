// Probes every API route discovered from the controller sources.
// 1) no token  -> should be 401 (except known public routes)
// 2) admin + malformed input -> must never be 5xx
// 3) employee token -> lists routes an Employee can reach (for manual authz review)
// Discovers every route from the controller sources; flags unauthenticated routes, 5xx on malformed input and Employee writes. Usage: node route-probe.js <path to apps/api/src/modules>
// QA tooling: creates data and sends malformed input. LOCAL USE ONLY.
const API_ORIGIN = process.env.QA_API || 'http://localhost:3001';
const QA_HOST = new URL(API_ORIGIN).hostname;
if (!['localhost', '127.0.0.1'].includes(QA_HOST) && process.env.QA_ALLOW_REMOTE !== '1') {
  console.error('Refusing to run against a non-local API (' + API_ORIGIN + '). These scripts write test data.');
  process.exit(1);
}
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
  console.error('Set QA_ADMIN_PASSWORD to the local admin password (SEED_MD_PASSWORD of your local API).');
  process.exit(1);
}
const fs = require('fs');
const path = require('path');

const API = API_ORIGIN;
const SRC = process.argv[2];
const PUBLIC = [/^POST \/api\/v1\/auth\/(login|refresh)/, /\/webhooks?\//, /^GET \/health/, /mock-drive/];

function walk(d, out = []) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.controller.ts')) out.push(p);
  }
  return out;
}

const routes = [];
for (const file of walk(SRC)) {
  const s = fs.readFileSync(file, 'utf8');
  const prefix = (s.match(/@Controller\(\s*['"`]([^'"`]*)['"`]/) || [, ''])[1];
  const re = /@(Get|Post|Patch|Put|Delete)\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)/g;
  let m;
  while ((m = re.exec(s))) {
    const sub = m[2] || '';
    const p = ('/api/v1/' + prefix + '/' + sub).replace(/\/+/g, '/').replace(/\/$/, '');
    routes.push({ method: m[1].toUpperCase(), path: p, file: path.basename(file) });
  }
}

const fill = (p, v) => p.replace(/:[A-Za-z]+/g, v);

async function call(method, p, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  try {
    const r = await fetch(API + p, {
      method,
      headers,
      body: ['GET', 'DELETE'].includes(method) ? undefined : JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(20000),
    });
    let t = '';
    try { t = (await r.text()).slice(0, 140); } catch {}
    return { status: r.status, text: t };
  } catch (e) {
    return { status: 0, text: String(e.message).slice(0, 100) };
  }
}

async function login(id, pw) {
  for (let n = 0; n < 40; n++) {
    const r = await fetch(API + '/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) });
    if (r.status === 200) return (await r.json()).accessToken;
    await new Promise((z) => setTimeout(z, 5000));
  }
  throw new Error('login failed');
}

(async () => {
  const admin = await login('admin@trendyinterios.in', ADMIN_PASSWORD);
  const emp = await login('emp@trendyinterios.in', 'Demo@emp123!');
  console.log(`routes discovered: ${routes.length}; admin token: ${!!admin}; emp token: ${!!emp}`);

  const unprotected = [], fiveXX = [], empOk = [];
  const bodies = [
    {},
    { projectId: 'not-an-id', fromDepartmentId: 'x', toDepartmentId: 'y', proofFileIds: 'nope', title: 123, email: {}, status: [], clientRequestId: { $ne: null } },
    { proofFileIds: ['bad'], members: 'x', name: null, password: {} },
  ];

  for (const r of routes) {
    const key = `${r.method} ${r.path}`;
    // 1) unauthenticated
    const u = await call(r.method, fill(r.path, '64b000000000000000000001'), null, {});
    if (u.status !== 401 && !PUBLIC.some((re) => re.test(key))) {
      unprotected.push(`${key} -> ${u.status} ${u.text.slice(0, 60)}`);
    }
    // 2) admin + junk
    for (const idv of ['not-an-id', '64b000000000000000000001']) {
      for (const b of bodies) {
        const a = await call(r.method, fill(r.path, idv), admin, b);
        if (a.status >= 500 || a.status === 0) {
          fiveXX.push(`${key} [id=${idv}] body=${JSON.stringify(b).slice(0, 40)} -> ${a.status} ${a.text.slice(0, 70)}`);
          break;
        }
      }
    }
    // 3) employee
    const e = await call(r.method, fill(r.path, '64b000000000000000000001'), emp, {});
    if (e.status < 400 && r.method !== 'GET') empOk.push(`${key} -> ${e.status}`);
  }

  console.log('\n=== UNPROTECTED (no token, not 401) ===');
  console.log(unprotected.join('\n') || 'none');
  console.log('\n=== 5xx / crash with admin + malformed input ===');
  const seen = new Set();
  console.log(fiveXX.filter((x) => { const k = x.split(' [')[0]; if (seen.has(k)) return false; seen.add(k); return true; }).join('\n') || 'none');
  console.log(`(total 5xx routes: ${seen.size})`);
  console.log('\n=== Employee succeeded on a WRITE route (review) ===');
  console.log(empOk.join('\n') || 'none');
})();
