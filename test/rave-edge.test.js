// Right-edge strip: a theme can give SoundCloud's page a CLASSIC scrollbar (SCI: body::-webkit-scrollbar { width: 2px }
// + SoundCloud's body overflow-y: scroll). position:fixed; inset:0 stops at the scrollbar, so the overlay was 2 css px
// short and the page's scrollbar (orange thumb, #121212 track) showed down the right edge; the canvas buffer was also
// sized from innerWidth (scrollbar included) and stretched over the narrower box. While the overlay is open the page's
// scrollbars must be hidden, and back when it closes.
const test = require("node:test");
const assert = require("node:assert/strict");
const { makeEnv } = require("./rave-env");

const html = (env) => env.win.document.documentElement;
const styleEl = (env) => html(env).children.find((c) => c.id === "tunely-rave-noscroll") || null;

test("open hides the page's scrollbars (viewport + body, standard and -webkit-), close restores them", () => {
  const env = makeEnv();
  assert.equal(html(env).classList.contains("tunely-rave-open"), false);
  env.api().open({});
  assert.equal(html(env).classList.contains("tunely-rave-open"), true, "class on <html> while open");
  const css = styleEl(env) && styleEl(env).textContent;
  assert.ok(css, "a style element is mounted");
  for (const re of [
    /html\.tunely-rave-open\s*,\s*html\.tunely-rave-open\s+body\s*\{[^}]*scrollbar-width:\s*none\s*!important/,
    /html\.tunely-rave-open::-webkit-scrollbar\s*,\s*html\.tunely-rave-open\s+body::-webkit-scrollbar\s*\{[^}]*display:\s*none\s*!important/,
  ]) assert.match(css, re);
  assert.doesNotMatch(css, /overflow/, "no overflow change: the page keeps its scroll position");
  env.advance(500);
  env.api().close();
  assert.equal(html(env).classList.contains("tunely-rave-open"), false, "scrollbars back after close");
  env.api().open({});
  assert.equal(html(env).children.filter((c) => c.id === "tunely-rave-noscroll").length, 1, "style mounted once");
  env.api().close();
});

test("headless pop-out feeding (overlay closed) leaves the page's scrollbars alone", () => {
  const env = makeEnv({ frames: true });
  assert.equal(env.api().popout(true), true);
  env.advance(500);
  assert.equal(html(env).classList.contains("tunely-rave-open"), false);
  env.api().open({});
  assert.equal(html(env).classList.contains("tunely-rave-open"), true);
  env.api().close(); // the pop-out keeps running
  assert.equal(html(env).classList.contains("tunely-rave-open"), false);
  env.api().popout(false);
});
