// Seeds a small demo data set into the LOCAL throwaway API (localhost:3001).
// Seeds two demo clients and projects (one the Employee is assigned to, one not).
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
const API = API_ORIGIN + '/api/v1';
const j = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };

async function login(id, pw) {
  for (let n = 0; n < 30; n++) {
    const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) });
    if (r.status === 200) return (await r.json()).accessToken;
    await new Promise((z) => setTimeout(z, 5000));
  }
  throw new Error('login failed');
}

(async () => {
  const t = await login('admin@trendyinterios.in', ADMIN_PASSWORD);
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t };
  const get = async (p) => j(await fetch(API + p, { headers: H }));
  const post = async (p, b) => { const r = await fetch(API + p, { method: 'POST', headers: H, body: JSON.stringify(b) }); return { status: r.status, body: await j(r) }; };

  const users = await get('/users');
  const list = Array.isArray(users) ? users : users.data ?? [];
  const byEmail = Object.fromEntries(list.map((u) => [u.email, u]));
  const emp = byEmail['emp@trendyinterios.in'], head = byEmail['head@trendyinterios.in'], gm = byEmail['gm@trendyinterios.in'];
  console.log('users:', Object.keys(byEmail).join(', '));

  const existing = await get('/clients');
  if ((Array.isArray(existing) ? existing : existing.data ?? []).length) { console.log('clients already exist, skipping seed'); return; }

  const c1 = await post('/clients', { name: 'Ramesh Kumar', phone: '+919876543210', email: 'ramesh@example.com', address: '12 Anna Nagar, Chennai', leadSource: 'referral', whatsappOptIn: false });
  const c2 = await post('/clients', { name: 'Divya Nair', phone: '+919845012345', email: 'divya@example.com', address: '7 Indiranagar, Bengaluru', whatsappOptIn: false });
  console.log('clients:', c1.status, c2.status);

  const soon = new Date(Date.now() + 45 * 864e5).toISOString();
  const p1 = await post('/projects', { clientId: c1.body._id, title: 'Kumar 3BHK Full Interiors', targetDate: soon, assignedTeamIds: [emp._id, head._id, gm._id].filter(Boolean) });
  const p2 = await post('/projects', { clientId: c2.body._id, title: 'Nair Modular Kitchen', targetDate: soon, assignedTeamIds: [head._id, gm._id].filter(Boolean) });
  console.log('projects:', p1.status, p2.status, '\n  A (employee IS assigned):', p1.body.title, '\n  B (employee NOT assigned):', p2.body.title);
  if (p1.status >= 300) console.log(JSON.stringify(p1.body).slice(0, 300));
})();
