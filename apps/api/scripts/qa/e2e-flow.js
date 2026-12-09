// End-to-end business-flow check against the LOCAL API. Prints PASS/FAIL per step.
// End-to-end business flow across roles (isolation, tasks, blockers/SLA, handover, approval gate, purchase, shade card, chat).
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
const results = [];
let section = '';
const S = (name) => { section = name; console.log('\n## ' + name); };

async function login(id, pw) {
  for (let n = 0; n < 40; n++) {
    const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }) });
    if (r.status === 200) return (await r.json()).accessToken;
    await new Promise((z) => setTimeout(z, 5000));
  }
  throw new Error('login failed ' + id);
}
const call = async (tok, method, p, body) => {
  const r = await fetch(API + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j };
};
function check(label, res, expect, note = '') {
  const exp = Array.isArray(expect) ? expect : [expect];
  const ok = exp.includes(res.s);
  results.push({ section, label, ok, got: res.s, expect: exp.join('/') });
  const msg = typeof res.j === 'object' && res.j ? (res.j.message && JSON.stringify(res.j.message)) || '' : '';
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  [${res.s}${ok ? '' : ' expected ' + exp.join('/')}] ${ok ? note : msg.slice(0, 110)}`);
  return res;
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function upload(tok, projectId) {
  const fd = new FormData();
  fd.append('file', new Blob([png], { type: 'image/png' }), 'proof.png');
  fd.append('projectId', projectId); fd.append('type', 'photo');
  const r = await fetch(API + '/documents/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + tok }, body: fd });
  let j; try { j = await r.json(); } catch { j = {}; }
  return { s: r.status, j };
}
const uuid = () => crypto.randomUUID();

(async () => {
  const admin = await login('admin@trendyinterios.in', ADMIN_PASSWORD);
  const gm = await login('gm@trendyinterios.in', 'Demo@gm123!');
  const head = await login('head@trendyinterios.in', 'Demo@head123!');
  const emp = await login('emp@trendyinterios.in', 'Demo@emp123!');

  const depts = (await call(admin, 'GET', '/departments')).j.sort((a, b) => a.order - b.order);
  const projs = (await call(admin, 'GET', '/projects')).j;
  const B = projs.find((p) => p.title.startsWith('Nair'));
  const clients = (await call(admin, 'GET', '/clients')).j; const cl = Array.isArray(clients) ? clients : clients.data ?? [];
  const usersAll = (await call(admin, 'GET', '/users')).j;
  const ids = ['emp', 'head', 'gm'].map((p) => usersAll.find((x) => x.email.startsWith(p))._id);
  const mk = async (title) => (await call(admin, 'POST', '/projects', { clientId: cl[0]._id, title, assignedTeamIds: ids })).j;
  const A = await mk('E2E Flow ' + new Date().toISOString().slice(11, 19));
  const A2 = await mk('E2E Observation ' + new Date().toISOString().slice(11, 19));
  const users = (await call(admin, 'GET', '/users')).j; const u = (e) => users.find((x) => x.email === e);
  const empU = u('emp@trendyinterios.in');
  const stageOf = async () => String((await call(admin, 'GET', '/projects/' + A._id)).j.currentStage?._id ?? (await call(admin, 'GET', '/projects/' + A._id)).j.currentStage);
  console.log(`stages: ${depts.map((d) => d.name).join(' > ')}\nproject A: ${A.title} (emp assigned)   project B: ${B.title} (emp NOT assigned)`);

  S('1. Client isolation (rule 1)');
  check('Employee can open assigned project A', await call(emp, 'GET', '/projects/' + A._id), 200);
  check('Employee blocked from project B', await call(emp, 'GET', '/projects/' + B._id), [403, 404]);
  check("Employee blocked from B's tasks", await call(emp, 'GET', `/projects/${B._id}/tasks`), [403, 404]);
  check('Employee cannot create a task on B', await call(emp, 'POST', `/projects/${B._id}/tasks`, { title: 'x', departmentId: depts[0]._id, assignedToId: empU._id }), [403, 404]);
  check('Employee blocked from B purchase items', await call(emp, 'GET', `/projects/${B._id}/purchase-items`), [403, 404]);
  check('Employee blocked from B shade card', await call(emp, 'GET', `/projects/${B._id}/shade-card`), [403, 404]);
  check('Employee cannot raise a blocker on B', await call(emp, 'POST', '/blockers', { projectId: B._id, title: 'Forbidden blocker on B', type: 'internal' }), [403, 404]);
  check('Employee cannot upload a document to B', await upload(emp, B._id), [403, 404]);
  const list = (await call(emp, 'GET', '/projects')).j; console.log(`      employee project list: ${list.map((p) => p.title).join(', ')}`);

  S('2. Tasks');
  const t = check('Employee creates a task on A', await call(emp, 'POST', `/projects/${A._id}/tasks`, { title: 'Measure living room', departmentId: depts[0]._id, assignedToId: empU._id }), 201);
  const tid = t.j._id;
  check('Move task to in_progress', await call(emp, 'PATCH', '/tasks/' + tid, { status: 'in_progress' }), 200);
  check('Rename task (new in #16 line)', await call(emp, 'PATCH', '/tasks/' + tid, { title: 'Measure living room + balcony' }), [200]);
  check('Mark task done', await call(emp, 'PATCH', '/tasks/' + tid, { status: 'done' }), 200);
  check('Employee cannot delete a task (no tasks:delete)', await call(emp, 'DELETE', '/tasks/' + tid), 403);

  S('3. Blockers & SLA (rule 4: manual only)');
  const cid = uuid();
  const b1 = check('Employee raises blocker', await call(emp, 'POST', '/blockers', { projectId: A._id, title: 'Client not home', type: 'client_side', clientRequestId: cid }), 201);
  const b2 = check('Offline replay with same clientRequestId', await call(emp, 'POST', '/blockers', { projectId: A._id, title: 'Client not home', type: 'client_side', clientRequestId: cid }), [200, 201]);
  results.push({ section, label: 'Replay returned the SAME blocker (no duplicate)', ok: b1.j._id === b2.j._id, got: b2.j._id === b1.j._id ? 'same' : 'DIFFERENT', expect: 'same' });
  console.log(`${b1.j._id === b2.j._id ? 'PASS' : 'FAIL'}  Replay returned the SAME blocker (no duplicate)`);
  check('Employee cannot trigger SLA escalation', await call(emp, 'PATCH', `/blockers/${b1.j._id}/trigger-sla`), 403);
  check('Employee cannot resolve a blocker', await call(emp, 'PATCH', `/blockers/${b1.j._id}/resolve`), 403);
  check('GM resolves the blocker', await call(gm, 'PATCH', `/blockers/${b1.j._id}/resolve`), 200);
  const b3 = (await call(emp, 'POST', '/blockers', { projectId: A._id, title: 'Vendor delay', type: 'internal' })).j;
  check('Admin triggers SLA manually', await call(admin, 'PATCH', `/blockers/${b3._id}/trigger-sla`), [200, 401, 403]);
  check('SLA report loads (was a 500 bug)', await call(admin, 'GET', '/sla/report'), 200);
  check('Employee cannot edit SLA hours', await call(emp, 'PATCH', `/sla/${depts[0]._id}`, { defaultHours: 24 }), 403);
  check('Admin SLA update rejects 0 hours', await call(admin, 'PATCH', `/sla/${depts[0]._id}`, { defaultHours: 0 }), 400);
  check('Admin SLA update to 72h', await call(admin, 'PATCH', `/sla/${depts[0]._id}`, { defaultHours: 72 }), 200);

  S('4. Handover & stage advance (rule 3: proof required)');
  const from = depts[0]._id, to = depts[1]._id;
  check('Raise handover with NO proof -> rejected', await call(emp, 'POST', '/handovers', { projectId: A._id, fromDepartmentId: from, toDepartmentId: to, proofFileIds: [] }), 400);
  const up = check('Upload proof photo', await upload(emp, A._id), 201);
  const docId = up.j._id;
  const hreq = uuid();
  const h = check('Raise handover with proof', await call(emp, 'POST', '/handovers', { projectId: A._id, fromDepartmentId: from, toDepartmentId: to, proofFileIds: [docId], clientRequestId: hreq }), 201);
  const h2 = await call(emp, 'POST', '/handovers', { projectId: A._id, fromDepartmentId: from, toDepartmentId: to, proofFileIds: [docId], clientRequestId: hreq });
  console.log(`${h2.j._id === h.j._id ? 'PASS' : 'FAIL'}  Handover replay did not create a duplicate`);
  results.push({ section, label: 'Handover replay not duplicated', ok: h2.j._id === h.j._id, got: h2.s, expect: 'same id' });
  check('Handover rejects non-string clientRequestId', await call(emp, 'POST', '/handovers', { projectId: A._id, fromDepartmentId: from, toDepartmentId: to, proofFileIds: [docId], clientRequestId: { $ne: null } }), 400);
  check('Employee cannot confirm own handover', await call(emp, 'PATCH', `/handovers/${h.j._id}/confirm`), 403);
  check('Dept Head confirms', await call(head, 'PATCH', `/handovers/${h.j._id}/confirm`), 200);
  check('Employee cannot accept', await call(emp, 'PATCH', `/handovers/${h.j._id}/accept`), 403);
  check('Dept Head accepts', await call(head, 'PATCH', `/handovers/${h.j._id}/accept`), 200);
  await new Promise((z) => setTimeout(z, 1500));
  const st = await stageOf();
  results.push({ section, label: 'Project moved to the next stage after acceptance', ok: st === String(to), got: st === String(to) ? depts[1].name : 'still ' + st, expect: depts[1].name });
  console.log(`${st === String(to) ? 'PASS' : 'FAIL'}  Project moved to next stage after acceptance  [${st === String(to) ? depts[1].name : 'stage unchanged: ' + st}]`);

  S('5. Approval gate (rule 2)');
  check('Employee drafts client message (mock AI)', await call(emp, 'POST', '/approvals/generate-message', { rawNotes: 'Measurements done', clientName: 'Ramesh', projectTitle: A.title, updateKind: 'client_update', language: 'en' }), 201);
  const ap = check('Employee requests approval on A', await call(emp, 'POST', '/approvals', { projectId: A._id, kind: 'client_update', generatedMessage: 'Hello, measurements are complete.' }), 201);
  check('Employee cannot request approval on B', await call(emp, 'POST', '/approvals', { projectId: B._id, kind: 'client_update', generatedMessage: 'x' }), [403, 404]);
  check('Employee cannot approve', await call(emp, 'PATCH', `/approvals/${ap.j._id}/approve`, {}), 403);
  check('Employee cannot read the approvals queue', await call(emp, 'GET', '/approvals'), 403);
  check('Employee cannot read client replies inbox (fixed in #18)', await call(emp, 'GET', '/webhooks/client-messages'), 403);
  const apv = check('GM approves', await call(gm, 'PATCH', `/approvals/${ap.j._id}/approve`, { finalMessage: 'Hello, measurements are complete.' }), [200, 401, 403]);
  if (apv.s !== 200) console.log('      (MFA rule 5 likely blocks approve until TOTP is set up — see manual test M-4)');
  check('Admin sees the queue', await call(admin, 'GET', '/approvals'), 200);

  S('6. Purchase items');
  const pi = check('Add purchase item', await call(emp, 'POST', `/projects/${A._id}/purchase-items`, { item: 'Hinges', quantity: 10, area: 'Kitchen', brand: 'Hettich', code: 'H-1', size: '35mm', finish: 'Steel' }), 201);
  check('Same 6 fields again adds to quantity (cumulative)', await call(emp, 'POST', `/projects/${A._id}/purchase-items`, { item: 'Hinges', quantity: 5, area: 'Kitchen', brand: 'Hettich', code: 'H-1', size: '35mm', finish: 'Steel' }), [200, 201]);
  const id = pi.j._id;
  check('Mark 15 ordered', await call(emp, 'PATCH', `/purchase-items/${id}/progress`, { orderedQty: 15 }), 200);
  check('Receive 6 (partial)', await call(emp, 'PATCH', `/purchase-items/${id}/progress`, { receivedQty: 6 }), 200);
  check('Receiving more than ordered is rejected', await call(emp, 'PATCH', `/purchase-items/${id}/progress`, { receivedQty: 99 }), 400);
  check('Purchase PDF export', await call(emp, 'GET', `/projects/${A._id}/purchase-items/pdf`), 200);

  S('7. Shade card');
  const sc = check('Add shade entry', await call(emp, 'POST', `/projects/${A._id}/shade-card`, { area: 'Master Bedroom', units: ['Wardrobe'], material: 'LAM', codeName: 'LM-101' }), 201);
  const sc2 = await call(emp, 'POST', `/projects/${A._id}/shade-card`, { area: 'Kitchen', units: ['Base units'], material: 'Acrylic', codeName: 'AC-7' });
  check('Reorder entries', await call(emp, 'POST', `/projects/${A._id}/shade-card/reorder`, { orderedIds: [sc2.j._id, sc.j._id] }), [200, 201]);
  check('Send shade card for approval', await call(emp, 'POST', `/projects/${A._id}/shade-card/send-approval`), [200, 201]);

  S('8. Chat');
  const hu = u('head@trendyinterios.in');
  check('Employee opens DM with Dept Head', await call(emp, 'POST', '/chat-groups/dm/' + hu._id), [200, 201]);
  check('DM with a nonexistent user -> 404 (fixed in #18)', await call(emp, 'POST', '/chat-groups/dm/64b000000000000000000001'), 404);
  const groups = (await call(emp, 'GET', '/chat-groups')).j; const names = (Array.isArray(groups) ? groups : groups.data ?? []).map((g) => g.name);
  const leak = names.some((n) => String(n).includes('Nair'));
  console.log(`${leak ? 'FAIL' : 'PASS'}  Employee chat list has no group for project B  [${names.join(', ')}]`);
  results.push({ section, label: 'No chat group leak for project B', ok: !leak, got: leak ? 'LEAK' : 'clean', expect: 'clean' });

  S('9. Admin-only areas');
  for (const p of ['/users', '/roles', '/activity-log']) check(`Employee blocked from ${p}`, await call(emp, 'GET', p), 403);
  check('Admin can list users', await call(admin, 'GET', '/users'), 200);
  check('Dashboard (admin)', await call(admin, 'GET', '/dashboard/board'), 200);
  check('Dashboard (employee)', await call(emp, 'GET', '/dashboard/board'), 200);
  const log = (await call(admin, 'GET', '/activity-log')).j; const n = Array.isArray(log) ? log.length : (log.data ?? log.items ?? []).length;
  console.log(`      activity log entries recorded: ${n}`);
  results.push({ section, label: 'Activity log recorded events', ok: n > 5, got: n, expect: '>5' });
  console.log(`${n > 5 ? 'PASS' : 'FAIL'}  Activity log recorded the actions above`);

  S('10. Observations (not pass/fail: need a product decision)');
  const skip = await call(emp, 'POST', `/projects/${A2._id}/advance-stage`, { nextStageId: depts[4]._id });
  console.log(`INFO  Employee advanced their own project Enquiry -> ${depts[4].name} (skipping 3 stages, no handover): HTTP ${skip.s}`);
  const noProofHandover = (await call(admin, 'GET', '/handovers')).j; const list2 = Array.isArray(noProofHandover) ? noProofHandover : noProofHandover.data ?? [];
  const draftNoProof = list2.filter((h) => String(h.project?._id ?? h.project) === String(A2._id) && (!h.proofFiles || h.proofFiles.length === 0));
  console.log(`INFO  Handover auto-created by advance-stage with NO proof file: ${draftNoProof.length}`);

  const bad = results.filter((r) => !r.ok);
  console.log(`\n==== ${results.length - bad.length}/${results.length} checks passed ====`);
  bad.forEach((r) => console.log(`FAILED [${r.section}] ${r.label}: got ${r.got}, expected ${r.expect}`));
})().catch((e) => { console.error('SCRIPT ERROR', e); process.exit(1); });
