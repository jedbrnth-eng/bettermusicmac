// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// accounts.google.<x> names that are NOT Google's (shared by the google-domains and blocker-cosmetics tests). The #55
// security review's DNS probe (27 Nov 2026) found each of these answering from an address outside Google's ranges:
// parked domains, other people's sites, even 127.0.0.1 and 192.168.1.1. The old rule (accounts.google. plus any two
// letters, co.<two letters> or com.<two letters>) let every one of them open inside BetterMusicMac, which has no address bar.
module.exports = [
  "ax", "co.ag", "co.ca", "co.cc", "co.cn", "co.cz", "co.de", "co.gp", "co.hn", "co.ht", "co.kg", "co.mn", "co.my",
  "co.nr", "co.nu", "co.ph", "co.pl", "co.sc", "co.su", "co.tl", "co.to", "co.tr", "co.uy", "co.vg", "co.ws", "com.cc",
  "com.cz", "com.in", "com.nu", "com.ro", "com.si", "com.tv", "com.vg", "hm",
].map((s) => "accounts.google." + s);
