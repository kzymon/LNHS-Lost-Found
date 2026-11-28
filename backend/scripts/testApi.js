// scripts/testApi.js  |  npm run test:api
// Runs the whole backend against a throw-away in-memory database (nothing is saved).
process.env.DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret';
process.env.MATCH_THRESHOLD = '60';

const http = require('http');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const app = require('../server');
const User = require('../models/User');
const { uploadsDir } = require('../middleware/upload');

const results = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? '  -> ' + extra : ''}`);

// 1x1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

const server = http.createServer(app).listen(0, async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const created = [];
  const json = (r) => r.json().catch(() => ({}));
  const call = (method, url, { token, body, form } = {}) =>
    fetch(base + url, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: form || (body ? JSON.stringify(body) : undefined)
    });
  const makeForm = (fields, photo) => {
    const f = new FormData();
    // Every lost report now needs a Claim Verification Question (see scripts/testClaim.js for that feature).
    if ('dateLost' in fields && fields.verificationQuestion === undefined) {
      fields = { ...fields, verificationQuestion: 'What sticker is on the back of it?', verificationAnswer: 'star sticker' };
    }
    Object.entries(fields).forEach(([k, v]) => f.append(k, v));
    if (photo) f.append('photo', new Blob([photo], { type: 'image/png' }), 'pic.png');
    return f;
  };

  try {
    // ---- accounts ----
    let r = await call('POST', '/api/auth/register', { body: { name: 'Maria Cruz', email: 'Maria@Example.com', password: 'secret1', role: 'student', lrn: '123456789012' } });
    check('register a student', r.status === 201);
    r = await call('POST', '/api/auth/register', { body: { name: 'Maria Again', email: 'maria@example.com', password: 'secret1', role: 'student', lrn: '999999999999' } });
    check('same email (any capitals) is refused', r.status === 409, (await json(r)).message);
    r = await call('POST', '/api/auth/register', { body: { name: 'Other Student', email: 'o@example.com', password: 'secret1', role: 'student', lrn: '123456789012' } });
    check('same LRN is refused', r.status === 409, (await json(r)).message);
    r = await call('POST', '/api/auth/register', { body: { name: 'Mr Reyes', email: 'reyes@example.com', password: 'secret1', role: 'teacher' } });
    check('teacher can register without an LRN', r.status === 201);
    r = await call('POST', '/api/auth/register', { body: { name: 'Ms Santos', email: 'santos@example.com', password: 'secret1', role: 'staff' } });
    check('a second teacher/staff without LRN is fine too', r.status === 201);
    r = await call('POST', '/api/auth/register', { body: { name: 'Hacker', email: 'h@example.com', password: 'secret1', role: 'admin' } });
    check('cannot register as admin', r.status === 400);

    r = await call('POST', '/api/auth/login', { body: { email: 'maria@example.com', password: 'wrong-pass' } });
    check('wrong password -> 401', r.status === 401, (await json(r)).message);
    r = await call('POST', '/api/auth/login', { body: { email: 'nobody@example.com', password: 'secret1' } });
    check('unknown email -> same 401', r.status === 401);
    r = await call('POST', '/api/auth/login', { body: { email: 'MARIA@example.com', password: 'secret1' } });
    let d = await json(r);
    const maria = d.token;
    check('login works (email not case-sensitive)', r.status === 200 && !!maria && d.user.role === 'student' && !('password' in d.user));
    r = await call('POST', '/api/auth/login', { body: { email: 'reyes@example.com', password: 'secret1' } });
    const reyes = (await json(r)).token;
    r = await call('GET', '/api/auth/me', { token: maria });
    check('/me returns the user', (await json(r)).user.name === 'Maria Cruz');

    // admin account (the same thing npm run seed:admin does)
    User.create({ name: 'Admin', email: 'admin@example.com', password: await bcrypt.hash('adminpass', 10), role: 'admin' });
    r = await call('POST', '/api/auth/login', { body: { email: 'admin@example.com', password: 'adminpass' } });
    const admin = (await json(r)).token;

    // ---- found item first, then a lost item that matches it (reverse matching) ----
    r = await call('POST', '/api/found', { token: reyes, form: makeForm({ category: 'accessories', description: 'black wallet', keywords: ' Black , LEATHER ', dateFound: '2026-11-02', location: 'Canteen' }, PNG) });
    d = await json(r);
    check('found item saved (with photo)', r.status === 201 && d.data.id && d.data.keywords.join() === 'black,leather' && /\.png$/.test(d.data.image));
    check('no lost item yet -> not matched', d.autoMatched === false && d.data.status === 'pending');
    if (d.data.image) created.push(d.data.image);
    const foundId = d.data.id;
    check('the uploaded photo can be opened', (await fetch(`${base}/uploads/${d.data.image}`)).status === 200);

    r = await call('POST', '/api/lost', { token: maria, form: makeForm({ itemName: 'Black Wallet', category: 'accessories', keywords: 'leather', dateLost: '2026-11-01', location: 'canteen' }) });
    d = await json(r);
    check('lost item saved and auto-matched to the earlier found item', r.status === 201 && d.autoMatched === true && d.matchScore >= 90, `score ${d.matchScore}`);
    check('lost item is now "matched"', d.data.status === 'matched');
    const lostId = d.data.id;

    // a weak candidate must NOT match (same category only = 40 points)
    r = await call('POST', '/api/found', { token: admin, form: makeForm({ category: 'accessories', dateFound: '2026-10-25', location: 'Library' }) });
    check('a found item with nothing in common is saved unmatched', (await json(r)).autoMatched === false);
    r = await call('POST', '/api/lost', { token: maria, form: makeForm({ itemName: 'Pencil case', category: 'accessories', dateLost: '2026-01-01', location: 'Gym' }) });
    d = await json(r);
    check('same category alone is not enough to match', d.autoMatched === false && d.matchScore === 40, `score ${d.matchScore}`);

    // my reports
    r = await call('GET', '/api/lost/my', { token: maria });
    let list = await json(r);
    check('my lost reports (newest first)', list.length === 2 && list[0].itemName === 'Pencil case' && list[1].status === 'matched');
    r = await call('GET', '/api/found/my', { token: reyes });
    list = await json(r);
    check('my found reports show status matched', list.length === 1 && list[0].status === 'matched' && list[0].matchedWith === lostId);
    r = await call('GET', '/api/found/my', { token: maria });
    check("people only see their own reports", (await json(r)).length === 0);

    // ---- admin ----
    r = await call('GET', '/api/admin/matches', { token: maria });
    check('students cannot open admin routes', r.status === 403);
    r = await call('GET', '/api/admin/matches', { token: admin });
    list = await json(r);
    check('admin sees the match with both people', list.length === 1 && list[0].matchedWith.user.email === 'maria@example.com' && list[0].user.name === 'Mr Reyes' && list[0].matchScore >= 90);
    r = await call('GET', '/api/admin/unmatched', { token: admin });
    d = await json(r);
    check('admin sees the unmatched lost item with its owner', d.lost.length === 1 && d.lost[0].itemName === 'Pencil case' && d.lost[0].user.name === 'Maria Cruz');
    check('admin sees the unmatched found item with who found it', d.found.length === 1 && d.found[0].location === 'Library' && d.found[0].user.name === 'Admin');

    r = await call('PUT', '/api/admin/approve/abc', { token: admin });
    check('approve with a bad id -> 400', r.status === 400);
    // Claim Verification: the admin can't approve until the finder answers the owner's question.
    r = await call('PUT', `/api/admin/approve/${foundId}`, { token: admin });
    check('approve is blocked until the finder passes the verification question', r.status === 409, (await json(r)).message);
    r = await call('POST', `/api/found/${foundId}/claim`, { token: reyes, body: { answer: 'Star Sticker!' } });
    check('finder answers the question correctly', r.status === 200 && (await json(r)).verified === true);
    r = await call('PUT', `/api/admin/approve/${foundId}`, { token: admin });
    d = await json(r);
    check('approve & return works (email not configured -> noted, not an error)', r.status === 200 && d.emailSent === false && /not set up/.test(d.emailNote));
    r = await call('PUT', `/api/admin/approve/${foundId}`, { token: admin });
    check('approving twice is refused', r.status === 404);
    r = await call('GET', '/api/admin/matches', { token: admin });
    check('returned item leaves the admin list', (await json(r)).length === 0);
    r = await call('GET', '/api/lost/my', { token: maria });
    list = await json(r);
    check('history is kept: lost item now "returned"', list.find((x) => x.id === lostId).status === 'returned');

    // ---- found item arriving after a lost one (normal direction) ----
    r = await call('POST', '/api/found', { token: reyes, form: makeForm({ category: 'accessories', keywords: 'pencil', dateFound: '2026-01-02', location: 'Gym' }) });
    d = await json(r);
    check('new found item matches the waiting lost item', d.autoMatched === true && d.data.matchedWith !== null, `score ${d.matchScore}`);
    r = await call('POST', '/api/found', { token: reyes, form: makeForm({ category: 'accessories', keywords: 'pencil', dateFound: '2026-01-02', location: 'Gym' }) });
    check('a lost item can only be matched once', (await json(r)).autoMatched === false);

    // ---- admin: list and delete accounts ----
    r = await call('GET', '/api/admin/users', { token: maria });
    check('students cannot list accounts', r.status === 403);
    r = await call('GET', '/api/admin/users', { token: admin });
    let people = await json(r);
    const mariaRow = people.find((u) => u.email === 'maria@example.com');
    check('admin lists accounts with report counts and no passwords',
      r.status === 200 && people.length >= 4 && mariaRow.lostCount === 2 && !people.some((u) => 'password' in u));
    const idOf = (list, email) => list.find((u) => u.email === email).id;

    const signUp = async (name, email, lrn) => {
      await call('POST', '/api/auth/register', { body: { name, email, password: 'secret1', role: 'student', lrn } });
      const res = await call('POST', '/api/auth/login', { body: { email, password: 'secret1' } });
      return (await json(res)).token;
    };
    const pia = await signUp('Pia Lim', 'pia@example.com', '111111111111');
    const leo = await signUp('Leo Tan', 'leo@example.com', '222222222222');

    // Leo finds a charger (with photo), Pia lost one -> matched
    r = await call('POST', '/api/found', { token: leo, form: makeForm({ category: 'electronics', keywords: 'charger', dateFound: '2026-11-02', location: 'Gym' }, PNG) });
    d = await json(r);
    const leoPhoto = d.data.image;
    r = await call('POST', '/api/lost', { token: pia, form: makeForm({ itemName: 'Phone charger', category: 'electronics', keywords: 'charger', dateLost: '2026-11-01', location: 'gym' }) });
    d = await json(r);
    check('setup: Pia\'s lost charger matched Leo\'s found charger', d.autoMatched === true);

    r = await call('DELETE', '/api/admin/users/' + idOf(people = await (await call('GET', '/api/admin/users', { token: admin })).json(), 'leo@example.com'), { token: maria });
    check('students cannot delete accounts', r.status === 403);

    r = await call('DELETE', '/api/admin/users/' + idOf(people, 'leo@example.com'), { token: admin });
    d = await json(r);
    check('admin deletes Leo (1 found report removed)', r.status === 200 && d.removedFound === 1 && d.removedLost === 0, JSON.stringify(d));
    check("Leo's photo file is deleted from disk", leoPhoto && !fs.existsSync(path.join(uploadsDir, leoPhoto)));
    r = await call('POST', '/api/auth/login', { body: { email: 'leo@example.com', password: 'secret1' } });
    check('deleted account can no longer log in', r.status === 401);
    r = await call('GET', '/api/lost/my', { token: leo });
    check('a deleted account\'s saved login stops working (401)', r.status === 401);
    r = await call('GET', '/api/lost/my', { token: pia });
    list = await json(r);
    check("Pia's report is released back to 'pending' (not stuck)", list.length === 1 && list[0].status === 'pending');

    // Now delete the OTHER side: Reyes finds it again, then Pia is deleted
    r = await call('POST', '/api/found', { token: reyes, form: makeForm({ category: 'electronics', keywords: 'charger', dateFound: '2026-11-02', location: 'Gym' }) });
    check('setup: Reyes\'s found charger matched Pia\'s lost one', (await json(r)).autoMatched === true);
    r = await call('DELETE', '/api/admin/users/' + idOf(people = await (await call('GET', '/api/admin/users', { token: admin })).json(), 'pia@example.com'), { token: admin });
    d = await json(r);
    check('admin deletes Pia (1 lost report removed)', r.status === 200 && d.removedLost === 1);
    r = await call('GET', '/api/admin/matches', { token: admin });
    check("no half-broken match is left in the admin list", (await json(r)).every((m) => m.category !== 'electronics' && m.matchedWith));
    r = await call('GET', '/api/admin/unmatched', { token: admin });
    d = await json(r);
    check("Reyes's found item is waiting again in 'unmatched'", d.found.some((f) => f.user.name === 'Mr Reyes' && f.category === 'electronics'));

    // ---- admin: edit an account (fix typos) ----
    const ana = await signUp('Ana Cruzz', 'ana.typo@example.com', '333333333333');
    people = await (await call('GET', '/api/admin/users', { token: admin })).json();
    const anaId = idOf(people, 'ana.typo@example.com');
    const edit = (id, body, token = admin) => call('PUT', '/api/admin/users/' + id, { token, body });

    r = await edit(anaId, { name: 'Ana Cruz', email: 'ana@example.com', role: 'student', lrn: '333333333333' }, maria);
    check('students cannot edit accounts', r.status === 403);
    r = await edit(anaId, { name: 'Ana Cruz', email: 'Ana@Example.com', role: 'student', lrn: '333333333333' });
    d = await json(r);
    check('admin fixes the name and email typo', r.status === 200 && d.user.name === 'Ana Cruz' && d.user.email === 'ana@example.com' && !('password' in d.user), JSON.stringify(d));
    r = await call('POST', '/api/auth/login', { body: { email: 'ana@example.com', password: 'secret1' } });
    check('she can log in with the corrected email and the same password', r.status === 200);
    r = await call('POST', '/api/auth/login', { body: { email: 'ana.typo@example.com', password: 'secret1' } });
    check('the old (typo) email no longer works', r.status === 401);
    r = await edit(anaId, { name: 'Ana Cruz', email: 'maria@example.com', role: 'student', lrn: '333333333333' });
    check('cannot take another account\'s email', r.status === 409, (await json(r)).message);
    r = await edit(anaId, { name: 'Ana Cruz', email: 'ana@example.com', role: 'student', lrn: '123456789012' });
    check('cannot take another account\'s LRN', r.status === 409, (await json(r)).message);
    r = await edit(anaId, { name: 'Ana Cruz', email: 'not-an-email', role: 'student', lrn: '333333333333' });
    check('bad email is refused', r.status === 400);
    r = await edit(anaId, { name: 'Ana Cruz', email: 'ana@example.com', role: 'student', lrn: '123' });
    check('a student LRN must be 12 digits', r.status === 400);
    r = await edit(anaId, { name: 'Ana Cruz', email: 'ana@example.com', role: 'admin', lrn: '' });
    check('cannot promote someone to admin by editing', r.status === 400);
    r = await edit(anaId, { name: 'Ana Cruz', email: 'ana@example.com', role: 'teacher', lrn: '' });
    d = await json(r);
    check('change role to teacher and leave the LRN empty', r.status === 200 && d.user.role === 'teacher' && d.user.lrn === null);
    r = await edit(anaId, { name: 'Ana Cruz', email: 'ana@example.com', role: 'student', lrn: '' });
    check('...but a student must keep an LRN', r.status === 400);
    r = await edit(idOf(people, 'admin@example.com'), { name: 'Admin X', email: 'admin@example.com', role: 'teacher', lrn: '' });
    check('admin accounts cannot be edited from the panel', r.status === 403);
    r = await edit(99999, { name: 'Nobody', email: 'n@example.com', role: 'student', lrn: '444444444444' });
    check('editing a missing account -> 404', r.status === 404);
    r = await edit('abc', { name: 'Nobody', email: 'n@example.com', role: 'student', lrn: '444444444444' });
    check('editing with a bad id -> 400', r.status === 400);

    // ---- admin: decline a match / delete a false unmatched report ----
    const sam = await signUp('Sam Go', 'sam@example.com', '555555555555');
    const tess = await signUp('Tess Uy', 'tess@example.com', '666666666666');
    r = await call('POST', '/api/found', { token: tess, form: makeForm({ category: 'clothing', keywords: 'jacket', dateFound: '2026-11-02', location: 'Gym' }, PNG) });
    d = await json(r);
    const tessFoundId = d.data.id, tessPhoto = d.data.image;
    r = await call('POST', '/api/lost', { token: sam, form: makeForm({ itemName: 'Blue jacket', category: 'clothing', keywords: 'jacket', dateLost: '2026-11-01', location: 'gym' }) });
    d = await json(r);
    const samLostId = d.data.id;
    check('setup: Sam\'s jacket matched Tess\'s found jacket', d.autoMatched === true);

    r = await call('PUT', '/api/admin/decline/' + tessFoundId, { token: sam });
    check('students cannot decline a match', r.status === 403);
    r = await call('PUT', '/api/admin/decline/abc', { token: admin });
    check('decline with a bad id -> 400', r.status === 400);
    r = await call('PUT', '/api/admin/decline/' + tessFoundId, { token: admin });
    d = await json(r);
    check('admin declines the match', r.status === 200 && d.lostId === samLostId && d.foundId === tessFoundId, JSON.stringify(d));
    r = await call('GET', '/api/admin/matches', { token: admin });
    check('declined pair leaves the matched list', !(await json(r)).some((m) => m.id === tessFoundId));
    r = await call('GET', '/api/admin/unmatched', { token: admin });
    d = await json(r);
    check('the lost report is back in Unmatched and the declined found report is gone', d.lost.some((x) => x.id === samLostId) && !d.found.some((x) => x.id === tessFoundId));
    r = await call('GET', '/api/lost/my', { token: sam });
    check("Sam's report is 'pending' again", (await json(r))[0].status === 'pending');
    r = await call('GET', '/api/found/my', { token: tess });
    list = await json(r);
    check("Tess's declined found report is deleted", list.length === 0);
    r = await call('PUT', '/api/admin/decline/' + tessFoundId, { token: admin });
    check('declining twice -> 404', r.status === 404);
    r = await call('PUT', '/api/admin/approve/' + tessFoundId, { token: admin });
    check('a declined pair can no longer be approved', r.status === 404);

    // delete the false reports
    r = await call('DELETE', '/api/admin/unmatched/found/' + tessFoundId, { token: sam });
    check('students cannot delete reports', r.status === 403);
    r = await call('DELETE', '/api/admin/unmatched/found/' + tessFoundId, { token: admin });
    check('the declined found report is already gone (declining deletes it) -> 404', r.status === 404);
    check('its photo file is deleted from disk', tessPhoto && !fs.existsSync(path.join(uploadsDir, tessPhoto)));
    r = await call('GET', '/api/found/my', { token: tess });
    check('the report is gone for its owner', (await json(r)).length === 0);
    r = await call('DELETE', '/api/admin/unmatched/found/' + tessFoundId, { token: admin });
    check('deleting it again -> 404', r.status === 404);
    r = await call('DELETE', '/api/admin/unmatched/lost/' + samLostId, { token: admin });
    check('admin deletes the false lost report', r.status === 200);
    r = await call('GET', '/api/admin/unmatched', { token: admin });
    d = await json(r);
    check('they no longer appear in Unmatched', !d.lost.some((x) => x.id === samLostId) && !d.found.some((x) => x.id === tessFoundId));
    r = await call('GET', '/api/lost/my', { token: maria });
    const matchedLost = (await json(r)).find((x) => x.status === 'matched');
    r = await call('DELETE', '/api/admin/unmatched/lost/' + matchedLost.id, { token: admin });
    check('a MATCHED report cannot be deleted this way (decline first)', r.status === 404);
    r = await call('DELETE', '/api/admin/unmatched/pencils/1', { token: admin });
    check('unknown report type -> 400', r.status === 400);
    r = await call('DELETE', '/api/admin/unmatched/lost/abc', { token: admin });
    check('bad report id -> 400', r.status === 400);

    // protections
    r = await call('DELETE', '/api/admin/users/' + idOf(people, 'admin@example.com'), { token: admin });
    check("admin can't delete their own account", r.status === 400);
    User.create({ name: 'Admin Two', email: 'admin2@example.com', password: await bcrypt.hash('adminpass', 10), role: 'admin' });
    people = await (await call('GET', '/api/admin/users', { token: admin })).json();
    r = await call('DELETE', '/api/admin/users/' + idOf(people, 'admin2@example.com'), { token: admin });
    check("admin can't delete another admin from the panel", r.status === 403);
    r = await call('DELETE', '/api/admin/users/99999', { token: admin });
    check('deleting a missing account -> 404', r.status === 404);
    r = await call('DELETE', '/api/admin/users/abc', { token: admin });
    check('deleting with a bad id -> 400', r.status === 400);

    // ---- safety ----
    const bad = new FormData();
    bad.append('itemName', 'x'); bad.append('category', 'books'); bad.append('dateLost', '2026-11-01'); bad.append('location', 'y');
    bad.append('photo', new Blob(['hi'], { type: 'text/plain' }), 'x.txt');
    r = await call('POST', '/api/lost', { token: maria, form: bad });
    check('a non-image upload is refused', r.status === 400);
    r = await call('POST', '/api/lost', { token: maria, form: makeForm({ category: 'books', dateLost: '2026-11-01', location: 'y' }, PNG) });
    const leftover = fs.readdirSync(uploadsDir).filter((f) => f !== '.gitkeep' && !created.includes(f));
    check('invalid form -> 400 and its photo is deleted again', r.status === 400 && leftover.length === 0, leftover.join());
    r = await call('POST', '/api/lost', { token: 'garbage', form: makeForm({}) });
    check('bad token -> 401', r.status === 401);
  } catch (error) {
    check('test run crashed', false, error.stack);
  } finally {
    created.forEach((file) => fs.rmSync(path.join(uploadsDir, file), { force: true }));
  }

  console.log(results.join('\n'));
  const failed = results.filter((line) => line.startsWith('FAIL')).length;
  console.log(failed ? `\n${failed} FAILED` : '\n✅ all API tests passed');
  server.close(() => process.exit(failed ? 1 : 0));
});
