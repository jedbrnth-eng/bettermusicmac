const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const html = fs.readFileSync(path.join(__dirname, "..", "app", "index.html"), "utf8");
const ui = fs.readFileSync(path.join(__dirname, "..", "app", "lib", "js", "ui.js"), "utf8");

const directives = (h) => Object.fromEntries(/Content-Security-Policy"\s+content="([^"]+)"/.exec(h)[1].split(";").map((d) => d.trim()).filter(Boolean).map((d) => { const [k, ...v] = d.split(/\s+/); return [k, v]; }));
const mini = fs.readFileSync(path.join(__dirname, "..", "src", "mini", "mini.html"), "utf8");

test("shell CSP is a real policy: scripts only from 'self', nothing else allowed by default", () => {
  const d = directives(html);
  assert.deepEqual(d["script-src"], ["'self'"]);
  assert.deepEqual(d["default-src"], ["'none'"]);
  assert.deepEqual(d["connect-src"], ["'none'"]); // the shell does no network I/O of its own
  assert.deepEqual(d["frame-src"], ["'none'"]);
  assert.deepEqual(d["object-src"], ["'none'"]);
  assert.deepEqual(d["base-uri"], ["'none'"]);
  assert.ok(d["img-src"].every((v) => ["'self'", "https://*.sndcdn.com", "data:"].includes(v)), "img-src: " + d["img-src"]);
  for (const [k, v] of Object.entries(d)) if (k !== "style-src") assert.ok(!v.some((x) => /unsafe-/.test(x)), k + " must not allow unsafe-*");
});
test("mini-player CSP: script-src 'self' only, no default network", () => {
  const d = directives(mini);
  assert.deepEqual(d["script-src"], ["'self'"]);
  assert.deepEqual(d["default-src"], ["'none'"]);
  assert.deepEqual(d["style-src"], ["'self'"]);
  for (const [k, v] of Object.entries(d)) assert.ok(!v.some((x) => /unsafe-/.test(x)), k + " must not allow unsafe-*");
  assert.doesNotMatch(mini, /<style|\sstyle\s*=/i, "no inline styles in the mini-player");
});
test("no inline event handler attributes remain in the shell", () => {
  assert.deepEqual(html.match(/\son[a-z]+\s*=\s*"/gi) || [], []);
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/i); // no inline <script> blocks
});
test("every data-click target is whitelisted and defined", () => {
  const used = new Set([...html.matchAll(/data-click="(\w+)"/g)].map((m) => m[1]));
  const allow = /CLICK_ACTIONS = (\[[^\]]*\])/.exec(ui);
  assert.ok(allow, "CLICK_ACTIONS list");
  const list = JSON.parse(allow[1]);
  const scripts = ["settings", "app", "startup", "ui", "patchnotes", "downloads", "palette"].map((n) => fs.readFileSync(path.join(__dirname, "..", "app", "lib", "js", n + ".js"), "utf8")).join("\n");
  for (const n of used) {
    assert.ok(list.includes(n), `${n} whitelisted`);
    assert.match(scripts, new RegExp(`function\\s+${n}\\s*\\(`), `${n} defined`);
  }
});

test("shell scripts use no Node globals (the shell is sandboxed; only ../core helpers via tunelyRequire)", () => {
  const dir = path.join(__dirname, "..", "app", "lib", "js");
  for (const f of ["settings", "app", "startup", "ui", "patchnotes", "LSDB", "downloads", "palette"]) {
    const src = fs.readFileSync(path.join(dir, f + ".js"), "utf8").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(src, /(?<![\w.])require\(/, f + ": bare require()");
    assert.doesNotMatch(src, /\b(ipcRenderer|nodeIntegration|__dirname|process\.|Buffer\.|child_process)\b/, f + ": node-ism");
    for (const m of src.matchAll(/tunelyRequire\("([^"]+)"\)/g)) assert.match(m[1], /^\.\.\/core\/[\w-]+$/, f + ": " + m[1]);
  }
});

test("shell scripts never write HTML from data (textContent / DOM nodes only)", () => {
  const dir = path.join(__dirname, "..", "app", "lib", "js");
  for (const f of ["settings", "app", "startup", "ui", "patchnotes", "LSDB", "downloads", "palette"]) {
    const src = fs.readFileSync(path.join(dir, f + ".js"), "utf8").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(src, /\.(innerHTML|outerHTML)\s*[+]?=|insertAdjacentHTML|document\.write/, f + ": HTML sink");
  }
});
