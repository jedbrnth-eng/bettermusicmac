"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { toCsv, withBom } = require("../core/csv");

test("quotes cells containing commas, quotes or newlines (RFC 4180)", () => {
  assert.strictEqual(toCsv([["a", "b,c"], ["say \"hi\"", "two\nlines"]]), 'a,"b,c"\r\n"say ""hi""","two\nlines"\r\n');
  assert.strictEqual(toCsv([[1, null, ""]]), "1,,\r\n");
  assert.strictEqual(toCsv([]), "");
});

test("cells starting with = + - @ are neutralized (no formula injection)", () => {
  assert.strictEqual(toCsv([["=cmd|' /C calc'!A0"]]), "'=cmd|' /C calc'!A0\r\n");
  assert.strictEqual(toCsv([["-2", "+1", "@x"]]), "'-2,'+1,'@x\r\n");
  assert.strictEqual(toCsv([["safe"]]), "safe\r\n");
});

test("BOM prepended on request", () => {
  assert.ok(withBom("x").startsWith("\uFEFF"));
});
