// scripts/testClaim.js  |  npm run test:claim
// Tests the Claim Verification Question from start to finish against a throw-away in-memory database.
process.env.DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret';
process.env.MATCH_THRESHOLD = '60';

const http = require('http');
const bcrypt = require('bcrypt');
const app = require('../server');
const db = require('../config/db');
const User = require('../models/User');
const LostItem = require('../models/LostItem');

const results = [];
const check = (name, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? '  -> ' + extra : ''}`);

const server = http.createServer(app).listen(0, async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const json = (r) => r.json().catch(() => ({}));
  const call = (method, url, { token, body, form } = {}) =>
    fetch(base + url, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: form || (body ? JSON.stringify(body) : undefined)
    });
  const form = (fields) => {
    const f = new FormData();
    Object.entries(fields).forEach(([k, v]) => v !== undefined && f.append(k, v));
    return f;
  };
  const register = async (name, email, role = 'teacher') => {
    await call('POST', '/api/auth/register', { body: { name, email, password: 'secret1', role } });
    return (await json(await call('POST', '/api/auth/login', { body: { email, password: 'secret1' } }))).token;
  };

  const lostFields = (extra = {}) => ({
    itemName: 'Casio Calculator', category: 'electronics', description: 'Black Casio scientific calculator',
    keywords: 'calculator,casio', dateLost: '2026-11-01', location: 'Library',
    verificationQuestion: 'What sticker is attached to the back of your calculator?',
    verificationAnswer: 'Hello Kitty', ...extra
  });
  const foundFields = { category: 'electronics', description: 'Black Casio scientific calculator', keywords: 'calculator,casio', dateFound: '2026-11-02', location: 'Library' };

  try {
    const owner = await register('Olivia Owner', 'owner@example.com');
    const finder = await register('Felix Finder', 'finder@example.com');
    const other = await register('Randy Random', 'random@example.com');
    User.create({ name: 'Admin', email: 'admin@example.com', password: await bcrypt.hash('adminpass', 10), role: 'admin' });
    const admin = (await json(await call('POST', '/api/auth/login', { body: { email: 'admin@example.com', password: 'adminpass' } }))).token;

    // ---------- 1. Lost report: the question and answer are required ----------
    let r = await call('POST', '/api/lost', { token: owner, form: form(lostFields({ verificationQuestion: undefined })) });
    check('lost report without a question -> 400', r.status === 400, (await json(r)).message);
    r = await call('POST', '/api/lost', { token: owner, form: form(lostFields({ verificationAnswer: undefined })) });
    check('lost report without an answer -> 400', r.status === 400, (await json(r)).message);
    r = await call('POST', '/api/lost', { token: owner, form: form(lostFields({ verificationAnswer: '   ' })) });
    check('blank answer -> 400', r.status === 400);
    r = await call('POST', '/api/lost', { token: owner, form: form(lostFields({ verificationQuestion: 'Color?' })) });
    check('too-short question -> 400', r.status === 400, (await json(r)).message);
    r = await call('POST', '/api/lost', { token: owner, form: form(lostFields({ verificationAnswer: '!!' })) });
    check('answer with no letters or numbers -> 400', r.status === 400);
    r = await call('POST', '/api/lost', { token: owner, form: form(lostFields({ verificationAnswer: 'What sticker is attached to the back of your calculator?' })) });
    check('answer identical to the question -> 400', r.status === 400);
    r = await call('POST', '/api/lost', { token: owner, form: form(lostFields({ verificationQuestion: 'q'.repeat(300) })) });
    check('over-long question -> 400', r.status === 400);
    check('nothing was saved by the refused forms', db.prepare('SELECT COUNT(*) n FROM lost_items').get().n === 0);

    // ---------- 2. A valid report; the answer is kept private ----------
    r = await call('POST', '/api/lost', { token: owner, form: form(lostFields()) });
    let d = await json(r);
    const lostId = d.data && d.data.id;
    check('lost report with a question is saved', r.status === 201 && lostId);
    check('the reply shows the question', d.data.verificationQuestion === 'What sticker is attached to the back of your calculator?');
    const reply = JSON.stringify(d);
    check('the reply never contains the answer or a hash', !/hello\s*kitty/i.test(reply) && !reply.includes('$2') && !/verificationAnswer|verification_answer/.test(reply));
    const stored = db.prepare('SELECT verification_answer a FROM lost_items WHERE id = ?').get(lostId).a;
    check('the answer is stored only as a bcrypt hash', /^\$2[aby]\$/.test(stored) && !/kitty/i.test(stored));
    r = await call('GET', '/api/lost/my', { token: owner });
    const mine = JSON.stringify(await json(r));
    check("owner's My Reports shows the question but never the answer", mine.includes('sticker is attached') && !/kitty/i.test(mine) && !mine.includes('$2'));

    // ---------- 3. A finder reports the item: it matches ----------
    r = await call('POST', '/api/found', { token: finder, form: form(foundFields) });
    d = await json(r);
    const foundId = d.data.id;
    check('found report matches the lost report', d.autoMatched === true);
    r = await call('GET', '/api/found/my', { token: finder });
    let list = await json(r);
    check('finder sees claimRequired=true, claimVerified=false', list[0].claimRequired === true && list[0].claimVerified === false);
    check('/found/my never carries the question or the answer', !JSON.stringify(list).includes('sticker is attached') && !/kitty/i.test(JSON.stringify(list)));

    // ---------- 4. Who may read the question ----------
    r = await call('GET', `/api/found/${foundId}/claim`);
    check('no login -> 401', r.status === 401);
    r = await call('GET', `/api/found/${foundId}/claim`, { token: other });
    check("another user can't read it (404)", r.status === 404);
    r = await call('GET', `/api/found/${foundId}/claim`, { token: owner });
    check("even the lost report's owner uses their own pages, not this one (404)", r.status === 404);
    r = await call('GET', `/api/found/${foundId}/claim`, { token: admin });
    check('admins are not the finder either (404)', r.status === 404);
    r = await call('GET', '/api/found/abc/claim', { token: finder });
    check('bad id -> 400', r.status === 400);
    r = await call('GET', `/api/found/${foundId}/claim`, { token: finder });
    d = await json(r);
    check('the finder gets the question and attempts', r.status === 200 && d.required && d.question.includes('sticker') && d.attemptsLeft === 3 && d.verified === false);
    check('the claim info has no answer or hash', !/kitty/i.test(JSON.stringify(d)) && !JSON.stringify(d).includes('$2'));

    // ---------- 5. Admin sees "waiting", can't approve ----------
    r = await call('GET', '/api/admin/matches', { token: admin });
    list = await json(r);
    check('admin sees verification status "waiting" and the question', list[0].verification.status === 'waiting' && list[0].verification.question.includes('sticker'));
    check('admin matches never carry the answer or a hash', !/kitty/i.test(JSON.stringify(list)) && !JSON.stringify(list).includes('$2'));
    r = await call('PUT', `/api/admin/approve/${foundId}`, { token: admin });
    check('admin cannot approve before verification (409)', r.status === 409, (await json(r)).message);

    // ---------- 6. Wrong answers and the attempt limit ----------
    r = await call('POST', `/api/found/${foundId}/claim`, { token: finder, body: {} });
    check('empty answer -> 400 (and not counted)', r.status === 400);
    r = await call('POST', `/api/found/${foundId}/claim`, { token: finder, body: { answer: { $ne: 1 } } });
    check('an answer that is not text -> 400', r.status === 400);
    r = await call('POST', `/api/found/${foundId}/claim`, { token: other, body: { answer: 'Hello Kitty' } });
    check("someone else can't answer for the finder (404)", r.status === 404);
    r = await call('POST', `/api/found/${foundId}/claim`, { token: finder, body: { answer: 'Spongebob' } });
    d = await json(r);
    check('wrong answer #1 -> 400, 2 attempts left', r.status === 400 && d.attemptsLeft === 2 && d.verified === false, d.message);
    r = await call('POST', `/api/found/${foundId}/claim`, { token: finder, body: { answer: 'hello' } });
    d = await json(r);
    check('wrong answer #2 -> 400, 1 attempt left', r.status === 400 && d.attemptsLeft === 1, d.message);
    r = await call('GET', '/api/admin/matches', { token: admin });
    check('admin sees the failed attempts', (await json(r))[0].verification.failedAttempts === 2);
    r = await call('POST', `/api/found/${foundId}/claim`, { token: finder, body: { answer: 'Minion' } });
    d = await json(r);
    check('wrong answer #3 -> 429, locked', r.status === 429 && d.locked === true && d.attemptsLeft === 0, d.message);
    r = await call('POST', `/api/found/${foundId}/claim`, { token: finder, body: { answer: 'Hello Kitty' } });
    check('while locked even the CORRECT answer is refused (429)', r.status === 429);
    r = await call('GET', '/api/admin/matches', { token: admin });
    check('admin sees "locked"', (await json(r))[0].verification.status === 'locked');
    r = await call('PUT', `/api/admin/approve/${foundId}`, { token: admin });
    check('a locked claim cannot be approved either (409)', r.status === 409);

    // the lock survives re-reporting: decline, then the same person reports again
    r = await call('PUT', `/api/admin/decline/${foundId}`, { token: admin });
    check('admin can decline a failed claim', r.status === 200);
    r = await call('POST', '/api/found', { token: finder, form: form(foundFields) });
    d = await json(r);
    const again = d.data.id;
    check('re-reporting matches the lost report again', d.autoMatched === true);
    r = await call('POST', `/api/found/${again}/claim`, { token: finder, body: { answer: 'Hello Kitty' } });
    check('re-reporting does NOT reset the attempt limit (429)', r.status === 429);

    // ---------- 7. Correct answer by a different finder ----------
    const finder2 = await register('Fiona Finder', 'finder2@example.com');
    r = await call('PUT', `/api/admin/decline/${again}`, { token: admin });
    r = await call('POST', '/api/found', { token: finder2, form: form(foundFields) });
    d = await json(r);
    const found2 = d.data.id;
    check('a second finder is matched', d.autoMatched === true);

    // six guesses at the same moment: no more than 3 may even be checked
    const burst = await Promise.all(Array.from({ length: 6 }, (_, i) =>
      call('POST', `/api/found/${found2}/claim`, { token: finder2, body: { answer: 'wrong' + i } })));
    const codes = burst.map((x) => x.status);
    check('6 simultaneous wrong guesses -> only 3 are counted, the rest locked', codes.filter((c) => c === 400 || c === 429).length === 6 && codes.filter((c) => c === 429).length >= 3, codes.join());
    const counted = db.prepare('SELECT COUNT(*) n FROM claim_attempts WHERE user_id = ? AND lost_id = ?').get(User.findByEmail('finder2@example.com').id, lostId).n;
    check('the database counted exactly 3 of the 6 guesses', counted === 3, String(counted));
    r = await call('POST', `/api/found/${found2}/claim`, { token: finder2, body: { answer: 'Hello Kitty' } });
    check('after the burst she is locked, even with the right answer', r.status === 429);

    // fresh scenario so the correct answer path is clean
    r = await call('POST', '/api/lost', { token: owner, form: form(lostFields({ itemName: 'Blue Umbrella', category: 'accessories', description: 'Blue folding umbrella', keywords: 'umbrella', location: 'Gym', verificationQuestion: 'What is written on the handle of your umbrella?', verificationAnswer: 'Property of Mama!' })) });
    const lost3 = (await json(r)).data.id;
    r = await call('POST', '/api/found', { token: finder, form: form({ category: 'accessories', description: 'Blue folding umbrella', keywords: 'umbrella', dateFound: '2026-11-02', location: 'Gym' }) });
    d = await json(r);
    const found3 = d.data.id;
    check('umbrella pair matched', d.autoMatched === true && d.data.matchedWith === lost3);
    r = await call('POST', `/api/found/${found3}/claim`, { token: finder, body: { answer: 'property   of MAMA' } });
    d = await json(r);
    check('correct answer (different capitals/spaces/punctuation) -> verified', r.status === 200 && d.verified === true, d.message);
    r = await call('GET', '/api/found/my', { token: finder });
    check('finder sees claimVerified=true', (await json(r)).find((x) => x.id === found3).claimVerified === true);
    r = await call('GET', '/api/admin/matches', { token: admin });
    const entry = (await json(r)).find((x) => x.id === found3);
    check('admin sees "passed" with the time', entry.verification.status === 'passed' && !!entry.verification.verifiedAt);
    r = await call('POST', `/api/found/${found3}/claim`, { token: finder, body: { answer: 'anything' } });
    check('answering again after passing stays verified (200)', r.status === 200 && (await json(r)).verified === true);
    r = await call('PUT', `/api/admin/approve/${found3}`, { token: admin });
    check('admin approves after verification', r.status === 200);
    r = await call('GET', '/api/lost/my', { token: owner });
    check('the lost report is now "returned"', (await json(r)).find((x) => x.id === lost3).status === 'returned');
    r = await call('GET', `/api/found/${found3}/claim`, { token: finder });
    check('a returned report has no open claim (409)', r.status === 409);

    // ---------- 8. Older reports without a question keep working ----------
    const legacy = LostItem.create({ userId: User.findByEmail('owner@example.com').id, itemName: 'Old notebook', category: 'books', description: 'Green notebook', keywords: ['notebook'], dateLost: '2026-10-30', location: 'Room 5' });
    check('older-style lost report has no question', legacy.verificationQuestion === null && legacy.hasVerification === false);
    r = await call('POST', '/api/found', { token: finder, form: form({ category: 'books', description: 'Green notebook', keywords: 'notebook', dateFound: '2026-11-02', location: 'Room 5' }) });
    d = await json(r);
    const found4 = d.data.id;
    check('it still matches', d.autoMatched === true);
    r = await call('GET', `/api/found/${found4}/claim`, { token: finder });
    d = await json(r);
    check('claim info says "not required"', r.status === 200 && d.required === false && d.question === null);
    r = await call('GET', '/api/admin/matches', { token: admin });
    check('admin sees "not-required"', (await json(r)).find((x) => x.id === found4).verification.status === 'not-required');
    r = await call('PUT', `/api/admin/approve/${found4}`, { token: admin });
    check('admin approves it as before', r.status === 200);

    // ---------- 9. Pending claims are not exposed ----------
    r = await call('POST', '/api/found', { token: finder, form: form({ category: 'clothing', description: 'Red hoodie', dateFound: '2026-11-02', location: 'Hall' }) });
    const lonely = (await json(r)).data.id;
    r = await call('GET', `/api/found/${lonely}/claim`, { token: finder });
    check('an unmatched found report has no claim yet (409)', r.status === 409);
    check('database: attempts are recorded', db.prepare('SELECT COUNT(*) n FROM claim_attempts').get().n >= 6);

    // ---------- 10. Request Manual Verification (the finder cannot answer the question) ----------
    const REASON = 'I found it in the hallway and I never saw the owner, so I do not know the sticker.';
    const EVIDENCE = 'It has a small crack near the cap and a blue strap. I can show it at the guidance office.';
    const pair = async (lostExtra, foundExtra, who = finder) => {
      let x = await call('POST', '/api/lost', { token: owner, form: form(lostFields(lostExtra)) });
      const lostRow = (await json(x)).data;
      x = await call('POST', '/api/found', { token: who, form: form({ dateFound: '2026-11-02', ...foundExtra }) });
      const foundRow = await json(x);
      return { lostId: lostRow.id, foundId: foundRow.data.id, matched: foundRow.autoMatched === true };
    };
    const manual = (id, token, body) => call('POST', `/api/found/${id}/claim/manual`, { token, body });
    const bottle = await pair(
      { itemName: 'Student ID holder', category: 'documents', description: 'Blue student ID holder with a strap', keywords: 'id,holder,strap', location: 'Gate', verificationQuestion: 'What name is written inside the holder?', verificationAnswer: 'Santos Jr' },
      { category: 'documents', description: 'Blue student ID holder with a strap', keywords: 'id,holder,strap', location: 'Gate' });
    check('manual scenario: pair matched', bottle.matched);

    r = await call('PUT', `/api/admin/approve/${bottle.foundId}`, { token: admin });
    check('before any request the admin still cannot approve (409)', r.status === 409);

    // who may ask, and what is refused
    r = await manual(bottle.foundId, null, { reason: REASON });
    check('manual request: no login -> 401', r.status === 401);
    r = await manual(bottle.foundId, other, { reason: REASON });
    check("manual request: another user -> 404", r.status === 404);
    r = await manual(bottle.foundId, owner, { reason: REASON });
    check("manual request: the lost report's owner -> 404", r.status === 404);
    r = await manual(bottle.foundId, admin, { reason: REASON });
    check('manual request: an admin is not the finder (404)', r.status === 404);
    r = await call('POST', '/api/found/abc/claim/manual', { token: finder, body: { reason: REASON } });
    check('manual request: bad id -> 400', r.status === 400);
    r = await manual(lonely, finder, { reason: REASON });
    check('manual request: an unmatched found report -> 409', r.status === 409);
    r = await manual(bottle.foundId, finder, {});
    check('manual request: no explanation -> 400', r.status === 400, (await json(r)).message);
    r = await manual(bottle.foundId, finder, { reason: '   ' });
    check('manual request: blank explanation -> 400', r.status === 400);
    r = await manual(bottle.foundId, finder, { reason: 'too short' });
    check('manual request: too-short explanation -> 400', r.status === 400, (await json(r)).message);
    r = await manual(bottle.foundId, finder, { reason: 'x'.repeat(601) });
    check('manual request: over-long explanation -> 400', r.status === 400);
    r = await manual(bottle.foundId, finder, { reason: { $ne: 1 } });
    check('manual request: explanation that is not text -> 400', r.status === 400);
    r = await manual(bottle.foundId, finder, { reason: REASON, evidence: ['a'] });
    check('manual request: evidence that is not text -> 400', r.status === 400);
    r = await manual(bottle.foundId, finder, { reason: REASON, evidence: 'y'.repeat(1001) });
    check('manual request: over-long evidence -> 400', r.status === 400);
    check('nothing was saved by the refused requests', db.prepare('SELECT manual_requested_at m FROM found_items WHERE id = ?').get(bottle.foundId).m === null);

    // it does not touch the attempt limit
    r = await call('POST', `/api/found/${bottle.foundId}/claim`, { token: finder, body: { answer: 'Reyes' } });
    d = await json(r);
    check('answering still works first: wrong answer #1 -> 2 attempts left', r.status === 400 && d.attemptsLeft === 2);

    // a valid request
    r = await manual(bottle.foundId, finder, { reason: '  ' + REASON + '  ', evidence: EVIDENCE });
    d = await json(r);
    check('manual request accepted', r.status === 200 && d.manual && d.manual.requested === true, d.message);
    check('the saved text is trimmed and returned to the finder only', d.manual.reason === REASON && d.manual.evidence === EVIDENCE);
    check('the attempts are exactly as they were (2 left, not locked)', d.attemptsLeft === 2 && d.locked === false && d.verified === false);
    check('it does NOT mark the claim as verified', d.verified === false && db.prepare('SELECT claim_verified_at v FROM found_items WHERE id = ?').get(bottle.foundId).v === null);
    r = await call('GET', '/api/found/my', { token: finder });
    list = await json(r);
    const mineF = list.find((x) => x.id === bottle.foundId);
    check('the report stays "matched" (never approved automatically)', mineF.status === 'matched' && mineF.manualRequested === true && mineF.claimVerified === false);
    check('/found/my carries the flag but never the explanation text', !JSON.stringify(list).includes('hallway') && !JSON.stringify(list).includes('blue strap'));
    r = await call('GET', '/api/lost/my', { token: owner });
    check("the owner's My Reports never shows the finder's explanation", !JSON.stringify(await json(r)).includes('hallway'));
    r = await call('GET', `/api/found/${bottle.foundId}/claim`, { token: finder });
    d = await json(r);
    check('the finder can read their own request again', d.manual && d.manual.reason === REASON && d.attemptsLeft === 2);
    r = await manual(bottle.foundId, finder, { reason: REASON });
    check('a second request is refused (409), nothing is overwritten', r.status === 409 && db.prepare('SELECT manual_request_reason r FROM found_items WHERE id = ?').get(bottle.foundId).r === REASON);

    // the three-attempt system still runs after the request
    r = await call('POST', `/api/found/${bottle.foundId}/claim`, { token: finder, body: { answer: 'Reyes' } });
    r = await call('POST', `/api/found/${bottle.foundId}/claim`, { token: finder, body: { answer: 'Cruz' } });
    d = await json(r);
    check('wrong answers after the request are still counted and still lock at 3 (429)', r.status === 429 && d.locked === true && d.manual && d.manual.requested === true);
    check('being locked does not delete or reject the request', db.prepare('SELECT manual_requested_at m FROM found_items WHERE id = ?').get(bottle.foundId).m !== null);

    // what the admin sees
    r = await call('GET', '/api/admin/matches', { token: admin });
    list = await json(r);
    const adminView = list.find((x) => x.id === bottle.foundId);
    check('admin sees status "manual" (it wins over "locked")', adminView.verification.status === 'manual', adminView.verification.status);
    check('admin sees the explanation, the evidence and the time', adminView.verification.manual.reason === REASON && adminView.verification.manual.evidence === EVIDENCE && !!adminView.verification.manual.requestedAt);
    check('the request is not repeated at the top level of the match', adminView.manualRequest === undefined);
    check('admin matches still never carry the answer or a hash', !/santos/i.test(JSON.stringify(list)) && !JSON.stringify(list).includes('$2'));
    check('admin still sees the three attempts that were used', adminView.verification.failedAttempts === 3);

    // the administrator decides
    r = await call('PUT', `/api/admin/approve/${bottle.foundId}`, { token: finder });
    check('a normal user cannot approve (403)', r.status === 403);
    r = await call('PUT', `/api/admin/approve/${bottle.foundId}`, { token: admin });
    check('admin CAN approve after reviewing a manual request', r.status === 200);
    r = await call('GET', '/api/lost/my', { token: owner });
    check('only then does the lost report become "returned"', (await json(r)).find((x) => x.id === bottle.lostId).status === 'returned');

    // Reject path: the admin declines a manual request
    const rej = await pair(
      { itemName: 'Chemistry book', category: 'books', description: 'Chemistry textbook grade 10', keywords: 'chemistry,textbook', location: 'Room 7', verificationQuestion: 'Whose name is on the first page?', verificationAnswer: 'Dela Rosa' },
      { category: 'books', description: 'Chemistry textbook grade 10', keywords: 'chemistry,textbook', location: 'Room 7' });
    check('reject scenario: pair matched', rej.matched);
    r = await manual(rej.foundId, finder, { reason: REASON });
    check('manual request without evidence is fine (evidence is optional)', r.status === 200 && (await json(r)).manual.evidence === '');
    r = await call('PUT', `/api/admin/decline/${rej.foundId}`, { token: admin });
    check('admin can reject a manual request (the found report is removed)', r.status === 200 && !db.prepare('SELECT id FROM found_items WHERE id = ?').get(rej.foundId));
    check('the lost report goes back to waiting', db.prepare('SELECT status s FROM lost_items WHERE id = ?').get(rej.lostId).s === 'pending');

    // Locked BEFORE asking: the request is still possible
    const lk = await pair(
      { itemName: 'Flash drive', category: 'others', description: 'Red USB flash drive 32GB', keywords: 'usb,flashdrive', location: 'Lab', verificationQuestion: 'What file is on the drive?', verificationAnswer: 'Thesis Final' },
      { category: 'others', description: 'Red USB flash drive 32GB', keywords: 'usb,flashdrive', location: 'Lab' }, finder2);
    check('lock scenario: pair matched', lk.matched);
    for (const wrong of ['a1', 'b2', 'c3']) await call('POST', `/api/found/${lk.foundId}/claim`, { token: finder2, body: { answer: wrong } });
    r = await call('GET', `/api/found/${lk.foundId}/claim`, { token: finder2 });
    check('three wrong answers lock the claim', (await json(r)).locked === true);
    r = await manual(lk.foundId, finder2, { reason: REASON, evidence: EVIDENCE });
    check('a locked finder can still request Manual Verification', r.status === 200);
    r = await call('GET', '/api/admin/matches', { token: admin });
    check('admin sees it as "manual", not rejected', (await json(r)).find((x) => x.id === lk.foundId).verification.status === 'manual');
    r = await call('POST', `/api/found/${lk.foundId}/claim`, { token: finder2, body: { answer: 'Thesis Final' } });
    check('the lock itself is unchanged: even the right answer is refused (429)', r.status === 429);

    // A correct answer after a manual request: it passes normally and the request stays visible
    const both = await pair(
      { itemName: 'Pencil case', category: 'electronics', description: 'Grey pencil case with a zipper', keywords: 'pencilcase,zipper', location: 'Quad', verificationQuestion: 'What is drawn on the zipper tag?', verificationAnswer: 'A star' },
      { category: 'electronics', description: 'Grey pencil case with a zipper', keywords: 'pencilcase,zipper', location: 'Quad' });
    check('answer-after-request scenario: pair matched', both.matched);
    await manual(both.foundId, finder, { reason: REASON });
    r = await call('POST', `/api/found/${both.foundId}/claim`, { token: finder, body: { answer: 'a STAR' } });
    check('a correct answer after the request verifies normally', r.status === 200 && (await json(r)).verified === true);
    r = await call('GET', '/api/admin/matches', { token: admin });
    const bothView = (await json(r)).find((x) => x.id === both.foundId);
    check('admin sees "passed" and can still read the earlier request', bothView.verification.status === 'passed' && bothView.verification.manual.reason === REASON);
    r = await manual(both.foundId, finder, { reason: REASON });
    check('a verified claim cannot ask for manual verification (409)', r.status === 409);

    // Reports without a question never need it
    const legacy2 = LostItem.create({ userId: User.findByEmail('owner@example.com').id, itemName: 'Old ruler', category: 'documents', description: 'Wooden ruler', keywords: ['ruler'], dateLost: '2026-10-30', location: 'Room 9' });
    r = await call('POST', '/api/found', { token: finder, form: form({ category: 'documents', description: 'Wooden ruler', keywords: 'ruler', dateFound: '2026-11-02', location: 'Room 9' }) });
    d = await json(r);
    if (d.autoMatched && d.data.matchedWith === legacy2.id) {
      r = await manual(d.data.id, finder, { reason: REASON });
      check('a report with no verification question cannot ask for it (409)', r.status === 409);
    }
  } catch (error) {
    check('test run crashed', false, error.stack);
  } finally {
    server.close();
    console.log(results.join('\n'));
    const failed = results.filter((x) => x.startsWith('FAIL')).length;
    console.log(failed ? `\n${failed} FAILED` : `\nALL ${results.length} CHECKS PASSED`);
    process.exit(failed ? 1 : 0);
  }
});
