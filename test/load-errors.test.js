const test = require("node:test");
const assert = require("node:assert/strict");
const { describeLoadFailure } = require("../core/load-errors");

test("offline / DNS / timeout on the main frame shows the notice", () => {
  for (const errorCode of [-106, -105, -102, -109, -118, -7, -2, -324, -200]) {
    const r = describeLoadFailure({ errorCode, isMainFrame: true });
    assert.ok(r, `code ${errorCode}`);
    assert.ok(r.title && r.hint);
  }
});
test("aborted loads (user clicked another link) and sub-frame failures are ignored", () => {
  assert.equal(describeLoadFailure({ errorCode: -3, isMainFrame: true }), null);
  assert.equal(describeLoadFailure({ errorCode: -105, isMainFrame: false }), null);
  assert.equal(describeLoadFailure({ errorCode: 0, isMainFrame: true }), null);
  assert.equal(describeLoadFailure(null), null);
});
test("connection problems get network wording, others a generic one", () => {
  assert.match(describeLoadFailure({ errorCode: -106, isMainFrame: true }).title, /offline|connect/i);
  assert.match(describeLoadFailure({ errorCode: -501, isMainFrame: true }).title, /load/i);
});

const { createNoticeState } = require("../core/load-errors");
test("notice state: the error page's own did-finish-load must not hide the notice", () => {
  const n = createNoticeState();
  n.onStart();
  assert.ok(n.onFail({ errorCode: -312, isMainFrame: true }));
  assert.equal(n.onFinish(), false, "finish of the error page keeps the notice");
  n.onStart(); // retry
  assert.ok(n.onFail({ errorCode: -106, isMainFrame: true }));
  assert.equal(n.onFinish(), false);
  n.onStart(); // retry succeeds
  assert.equal(n.onFinish(), true);
});
test("notice state: aborted/sub-frame failures don't suppress hiding", () => {
  const n = createNoticeState();
  n.onStart();
  assert.equal(n.onFail({ errorCode: -3, isMainFrame: true }), null);
  assert.equal(n.onFinish(), true);
});
