// Comment bubbles in the Crowd Pulse collector (core/crowd-pulse.js): a cleaned display text is kept per comment ONLY
// while the bubbles setting is on; with it off no comment text is kept at all, and turning it off forgets it.
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../core/crowd-pulse");
const C = require("../core/comment-clean");

const resp = (list) => ({ collection: list.map(([id, t, body]) => ({ kind: "comment", id, track_id: 5, timestamp: t, body, user: { username: "someone", avatar_url: "https://i1.sndcdn.com/a.jpg" } })) });
const BODIES = [[1, 1000, "@dj: TUNE 🔥 https://evil.example"], [2, 2000, "..."], [3, 3000, "\u202Etxet"], [4, 4000, "id?"]];

function hookWin(on) {
  function XHR() { this._l = {}; }
  XHR.prototype.open = function (_m, u) { this.url = u; };
  XHR.prototype.addEventListener = function (t, fn) { (this._l[t] = this._l[t] || []).push(fn); };
  const win = { XMLHttpRequest: XHR, __tunelyPulseOn: true, __tunelyBubblesOn: on, __tunelyCommentClean: on ? C : undefined };
  const db = P.installHook(win);
  const load = (body) => { const x = new win.XMLHttpRequest(); x.open("GET", "https://api-v2.soundcloud.com/tracks/5/comments?limit=200"); x.responseType = ""; x.responseText = JSON.stringify(body); x._l.load[0].call(x); };
  return { win, db, load };
}

test("bubbles OFF: the collector keeps times + kinds only - no body, no text, no user (through the real hook)", () => {
  const { db, load } = hookWin(false);
  load(resp(BODIES));
  const list = P.commentsFor(db, 5);
  assert.equal(list.length, 4);
  for (const c of list) assert.deepEqual(Object.keys(c).sort(), ["id", "k", "t"], JSON.stringify(c));
  assert.ok(!JSON.stringify([...db.byTrack.values()].map((m) => [...m.values()])).match(/TUNE|evil|someone|txet/), "nothing of the text survives");
  assert.deepEqual(P.textsFor(db, 5), []);
  // the heat ribbon still works from the kinds
  assert.deepEqual(list.map((c) => c.k), ["drop", "", "", "id"]);
});

test("bubbles OFF but a cleaner happens to exist in the page: still no text (the flag decides, per response)", () => {
  const { win, db, load } = hookWin(false);
  win.__tunelyCommentClean = C;
  load(resp(BODIES));
  assert.deepEqual(P.textsFor(db, 5), []);
});

test("bubbles ON: cleaned, capped text per comment; junk gets none; never a username", () => {
  const { db, load } = hookWin(true);
  load(resp(BODIES));
  assert.deepEqual(P.textsFor(db, 5), [{ t: 1000, text: "TUNE 🔥" }, { t: 3000, text: "txet" }, { t: 4000, text: "id?" }]);
  const raw = JSON.stringify([...db.byTrack.values()].map((m) => [...m.values()]));
  assert.ok(!/someone|evil|@dj|avatar|\u202E/.test(raw), raw);
  const { db: db2, load: load2 } = hookWin(true);
  load2(resp([[9, 1, "x".repeat(5000) + " y"]]));
  for (const c of P.textsFor(db2, 5)) assert.ok(c.text.length <= P.LIMITS.maxTextLen);
});

test("turning bubbles off forgets the kept text (dropText); turning it on later only adds text to new responses", () => {
  const { win, db, load } = hookWin(true);
  load(resp(BODIES));
  const v = db.version;
  assert.equal(P.dropText(db), 3);
  assert.ok(db.version > v, "version bump so the page re-reads");
  assert.deepEqual(P.textsFor(db, 5), []);
  for (const c of P.commentsFor(db, 5)) assert.equal("text" in c, false);
  win.__tunelyBubblesOn = false;
  load(resp([[10, 5000, "new while off"]]));
  assert.deepEqual(P.textsFor(db, 5), []);
  win.__tunelyBubblesOn = true;
  load(resp([[10, 5000, "new while off"], [11, 6000, "fresh one"]]));
  assert.deepEqual(P.textsFor(db, 5).map((c) => c.text), ["new while off", "fresh one"], "a re-sent comment gets its text once on");
});

test("collectComments with a throwing / non-string cleaner keeps the comment, without text", () => {
  const db = P.createDb();
  P.collectComments(resp([[1, 1, "a b"]]), db, { clean: () => { throw new Error("x"); } });
  P.collectComments(resp([[2, 2, "a b"]]), db, { clean: () => ({ evil: true }) });
  assert.equal(P.commentsFor(db, 5).length, 2);
  assert.deepEqual(P.textsFor(db, 5), []);
});

test("the page script embeds the cleaner the hook looks up (shell -> page contract)", () => {
  const win = {};
  new Function("window", C.pageScript(true))(win);
  assert.equal(win.__tunelyBubblesOn, true);
  assert.equal(typeof win.__tunelyCommentClean.cleanComment, "function");
  const pw = { __tunelyBubblesOn: true, __tunelyPulseDb: P.createDb(), __tunelyPulseLib: P };
  P.collectComments(resp([[1, 1, "kept"]]), pw.__tunelyPulseDb, { clean: C.cleanComment });
  new Function("window", C.pageScript(false))(pw);
  assert.equal(pw.__tunelyBubblesOn, false);
  assert.deepEqual(P.textsFor(pw.__tunelyPulseDb, 5), [], "off forgets the text in the page");
});
