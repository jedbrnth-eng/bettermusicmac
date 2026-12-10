// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// RFC 4180 CSV writer for stats export (no dependency for this). Quotes when needed, always
// CRLF line endings, UTF-8 BOM on request so Numbers/Excel detect the encoding.

function cell(v) {
  const s = v == null ? "" : String(v);
  // CSV formula injection: a cell starting with = + - @ (or a tab) would execute in Excel/Numbers
  // when the exported file is opened; neutralize it with a leading apostrophe (OWASP).
  const guarded = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return/[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

/** toCsv([["a","b"],[1,2]]) -> "a,b\r\n1,2\r\n" */
function toCsv(rows, opts = {}) {
  const body = (Array.isArray(rows) ? rows : [])
    .map((r) => (Array.isArray(r) ? r : [r]).map(cell).join(","))
    .join("\r\n");
  return body ? `${rows.length ? body + "\r\n" : ""}` : "";
}

function withBom(csv) { return "\uFEFF" + csv; }

module.exports = { toCsv, withBom };
