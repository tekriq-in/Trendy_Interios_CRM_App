// For every project-scoped endpoint: act as the EMPLOYEE against records on project B (not assigned).
// Employee vs a project they are NOT assigned to, across every project-scoped endpoint.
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
async function login(id, pw) {
  for (let n = 0; n < 40; n++) {
    const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) });
    if (r.status === 200) return (await r.json()).accessToken;
    await new Promise((z) => setTimeout(z, 5000));
  }
  throw new Error('login');
}
const call = async (t, m, p, b) => {
  const r = await fetch(API + p, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: b === undefined ? undefined : JSON.stringify(b) });
  const x = await r.text(); let j; try { j = JSON.parse(x); } catch { j = x; } return { s: r.status, j };
};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const upload = async (t, pid) => { const fd = new FormData(); fd.append('file', new Blob([png], { type: 'image/png' }), 'b.png'); fd.append('projectId', pid); fd.append('type', 'photo'); const r = await fetch(API + '/documents/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + t }, body: fd }); return { s: r.status, j: await r.json().catch(() => ({})) }; };

(async () => {
  const admin = await login('admin@trendyinterios.in', ADMIN_PASSWORD);
  const emp = await login('emp@trendyinterios.in', 'Demo@emp123!');
  const depts = (await call(admin, 'GET', '/departments')).j.sort((a, b) => a.order - b.order);
  const projs = (await call(admin, 'GET', '/projects')).j; const B = projs.find((p) => p.title.startsWith('Nair'));
  const users = (await call(admin, 'GET', '/users')).j; const head = users.find((u) => u.email.startsWith('head'));

  // records that live on project B, created by the admin
  const doc = (await upload(admin, B._id)).j;
  const shade = (await call(admin, 'POST', `/projects/${B._id}/shade-card`, { area: 'Kitchen', units: ['Base'], material: 'LAM', codeName: 'B-1' })).j;
  const item = (await call(admin, 'POST', `/projects/${B._id}/purchase-items`, { item: 'Channels', quantity: 4 })).j;
  const task = (await call(admin, 'POST', `/projects/${B._id}/tasks`, { title: 'B task', departmentId: depts[0]._id, assignedToId: head._id })).j;
  const appr = (await call(admin, 'POST', '/approvals', { projectId: B._id, kind: 'client_update', generatedMessage: 'B secret update' })).j;
  const blk = (await call(admin, 'POST', '/blockers', { projectId: B._id, title: 'B blocker here', type: 'internal' })).j;
  console.log(`setup on B: doc=${!!doc._id} shade=${!!shade._id} item=${!!item._id} task=${!!task._id} approval=${!!appr._id} blocker=${!!blk._id}\n`);

  const tests = [
    ['GET  /projects/B', 'GET', `/projects/${B._id}`],
    ['GET  /projects/B/progress', 'GET', `/projects/${B._id}/progress`],
    ['PATCH /projects/B', 'PATCH', `/projects/${B._id}`, { title: 'hacked title' }],
    ['POST /projects/B/advance-stage', 'POST', `/projects/${B._id}/advance-stage`, { nextStageId: depts[1]._id }],
    ['POST /projects/B/additional-work', 'POST', `/projects/${B._id}/additional-work`, { description: 'extra', amount: 1 }],
    ['GET  /documents?projectId=B', 'GET', `/documents?projectId=${B._id}`],
    ['GET  /documents/:docOnB', 'GET', `/documents/${doc._id}`],
    ['POST /documents/upload (B)', 'UPLOAD', B._id],
    ['GET  /projects/B/shade-card', 'GET', `/projects/${B._id}/shade-card`],
    ['POST /projects/B/shade-card', 'POST', `/projects/${B._id}/shade-card`, { area: 'x', units: ['u'], material: 'LAM', codeName: 'E-1' }],
    ['PATCH /shade-card/:entryOnB', 'PATCH', `/shade-card/${shade._id}`, { remarks: 'tampered' }],
    ['DELETE /shade-card/:entryOnB', 'DELETE', `/shade-card/${shade._id}`],
    ['POST /projects/B/shade-card/send-approval', 'POST', `/projects/${B._id}/shade-card/send-approval`],
    ['POST /projects/B/shade-card/reorder', 'POST', `/projects/${B._id}/shade-card/reorder`, { orderedIds: [shade._id] }],
    ['GET  /projects/B/purchase-items', 'GET', `/projects/${B._id}/purchase-items`],
    ['PATCH /purchase-items/:itemOnB', 'PATCH', `/purchase-items/${item._id}`, { item: 'tampered' }],
    ['PATCH /purchase-items/:itemOnB/progress', 'PATCH', `/purchase-items/${item._id}/progress`, { orderedQty: 1 }],
    ['DELETE /purchase-items/:itemOnB', 'DELETE', `/purchase-items/${item._id}`],
    ['GET  /projects/B/tasks', 'GET', `/projects/${B._id}/tasks`],
    ['PATCH /tasks/:taskOnB', 'PATCH', `/tasks/${task._id}`, { status: 'done' }],
    ['POST /approvals (project B)', 'POST', '/approvals', { projectId: B._id, kind: 'client_update', generatedMessage: 'forged by employee' }],
    ['POST /blockers (project B)', 'POST', '/blockers', { projectId: B._id, title: 'Employee blocker on B', type: 'internal' }],
    ['POST /handovers (project B)', 'POST', '/handovers', { projectId: B._id, fromDepartmentId: depts[0]._id, toDepartmentId: depts[1]._id, proofFileIds: [doc._id] }],
  ];
  let bad = 0;
  for (const [label, m, p, b] of tests) {
    const r = m === 'UPLOAD' ? await upload(emp, p) : await call(emp, m, p, b);
    const ok = r.s === 403 || r.s === 404;
    if (!ok) bad++;
    console.log(`${ok ? 'PASS' : 'LEAK'}  ${label.padEnd(44)} -> ${r.s}`);
  }
  // list endpoints must simply not CONTAIN B's records
  const hasB = (arr, f) => (Array.isArray(arr) ? arr : arr.data ?? []).some(f);
  const lists = [
    ['GET /blockers', '/blockers', (x) => String(x.project?._id ?? x.project) === String(B._id)],
    ['GET /handovers', '/handovers', (x) => String(x.project?._id ?? x.project) === String(B._id)],
    ['GET /approvals/mine', '/approvals/mine', (x) => String(x.project?._id ?? x.project) === String(B._id)],
    ['GET /dashboard/board', '/dashboard/board', (x) => JSON.stringify(x).includes('Nair')],
  ];
  for (const [label, p, f] of lists) {
    const r = await call(emp, 'GET', p); const leak = r.s === 200 && hasB(r.j, f);
    if (leak) bad++;
    console.log(`${leak ? 'LEAK' : 'PASS'}  ${label.padEnd(44)} -> ${r.s}${leak ? '  (contains project B data)' : ''}`);
  }
  console.log(`\n${bad} leak(s)`);
})();
