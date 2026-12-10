// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Local patch notes. BetterMusicMac never phones home for updates.
const patchnotes = [
  {
    title: "BetterMusicMac " + clientVersion,
    changes: [
      "- Forked from BetterSoundCloud 0.7.1 (Alireza Karimi Jafari, MIT)",
      "- New name, icon and about text",
      "- Night / OLED / Dusk themes, theme registry, six accent colours, no-reload theme switching",
      "- Floating mini-player (Cmd/Ctrl+Shift+M), tray controls, now-playing tooltip",
      "- Listening Stats (local only) and a Shortcuts reference",
      "- App menu with playback, navigation and theme accelerators; media keys registered once",
      "- Safer: removed remote update-check script, Ace served locally, no Node access in the SoundCloud view, escaped lyrics, URL policy for popups",
      "- Fixed: lyrics offline/404 crash, a theme filename case, SCI probe error spam, macOS tray icon",
    ],
    date: "Oct 2026",
    link: "https://github.com/jedbrnth-eng/enhanced-soundcloud-mac",
  },
  {
    title: "Full history",
    changes: ["- Every BetterMusicMac change is a merged pull request in the BetterMusicMac repository."],
    date: "Oct 2026 -",
    link: "https://github.com/jedbrnth-eng/enhanced-soundcloud-mac/pulls?q=is%3Apr+is%3Amerged",
  },
];

document.getElementById("currentversion").textContent = "V" + clientVersion;
document.getElementById("latestversion").textContent = "Offline build - no update checks";

const patchnotesdiv = document.getElementById("changenote");
patchnotesdiv.appendChild(document.createElement("hr"));
for (const patch of patchnotes) {
  const notediv = document.createElement("div");
  notediv.classList.add("note");
  const title = document.createElement("h3");
  title.textContent = patch.title;
  notediv.appendChild(title);
  for (const change of patch.changes) {
    const p = document.createElement("p");
    p.textContent = change;
    notediv.appendChild(p);
  }
  const date = document.createElement("span");
  date.classList.add("date");
  date.textContent = patch.date;
  notediv.appendChild(date);
  const a = document.createElement("a");
  a.href = patch.link;
  a.target = "_blank";
  a.appendChild(notediv);
  patchnotesdiv.appendChild(a);
  patchnotesdiv.appendChild(document.createElement("hr"));
}
