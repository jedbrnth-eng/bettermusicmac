// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Curated MilkDrop presets for Rave mode, picked from butterchurn-presets 2.4.7 (MIT) base pack (100 presets).
// Measured offline in Electron: each preset rendered 300 frames at 960x540 against a synthetic 128 BPM track (no audio
// device), mean relative luminance read back per frame. Kept: <= 1 WCAG flash/s with no limiter (most 0), median
// luminance 0.012..0.7 (no near-black or near-white presets), median frame <= 7 ms on an M-series Mac. Also dropped:
// a "high speed" demo, a static grey one, the widest full-frame luminance swings, and one by name.
// Live cold opens in BetterMusicMac (real music, muted) found presets that stay near-black there despite the offline median;
// those are dropped too (see the Rave dark guard in plugins/rave.js): "shifter - dark tides bdrv mix 2".
// Full cold-open scan, 2026-11-07 (all 50 entries, real music, two runs each, live BetterMusicMac harness): dropped 5 more that
// stay near-black on open in either run (mean < 0.01 AND lit < 0.15) or in both runs (mean < 0.01 or lit < 0.15):
// "Flexi + Martin - astral projection", "Aderrasi + Geiss - Airhandler (Kali Mix) - Canvas Mix",
// "Phat+fiShbRaiN+Eo.S_Mandala_Chasers_remix", "_Rovastar + Geiss - Hurricane Nightmare (Posterize Mix)",
// "flexi - mom, why the sky looks different today". No preset hit the flash limiter (max raw 1 flash/s).
// Owner review on a TV, 2026-11-23: dropped "martin - fruit machine" (reads as a still image, barely moves with the music).
// Order: calm (fewest swings) to energetic. The in-app flash limiter still runs on every frame of every preset.
const MILK_PRESETS = Object.freeze([
  "flexi + geiss - pogo cubes vs. tokamak vs. game of life [stahls jelly 4.5 finish]",
  "suksma - heretical crosscut playpen",
  "Flexi + Martin - cascading decay swing",
  "Cope - The Neverending Explosion of Red Liquid Fire",
  "Martin - liquid arrows",
  "flexi - swing out on the spiral",
  "Martin - QBikal - Surface Turbulence IIb",
  "Flexi - mindblob mix",
  "_Geiss - untitled",
  "martin - castle in the air",
  "Geiss - Thumb Drum",
  "Flexi - area 51",
  "Eo.S. + Phat - cubetrace - v2",
  "Unchained & Rovastar - Wormhole Pillars (Hall of Shadows mix)",
  "martin - glass corridor",
  "flexi + amandio c - organic [random mashup]",
  "$$$ Royal - Mashup (431)",
  "martin - ghost city",
  "Flexi - smashing fractals [acid etching mix]",
  "Flexi - infused with the spiral",
  "flexi + amandio c - organic12-3d-2.milk",
  "cope + martin - mother-of-pearl",
  "Flexi, fishbrain, Geiss + Martin - tokamak witchery",
  "flexi - bouncing balls [double mindblob neon mix]",
  "high-altitude basket unraveling - singh grooves nitrogen argon nz+",
  "flexi - what is the matrix",
  "fiShbRaiN + Flexi - witchcraft 2.0",
  "Eo.S. + Zylot - skylight (Stained Glass Majesty mix)",
  "martin [shadow harlequins shape code] - fata morgana",
  "TonyMilkdrop - Leonardo Da Vinci's Balloon [Flexi - merry-go-round + techstyle]",
  "flexi - patternton, district of media, capitol of the united abstractions of fractopia",
  "_Aderrasi - Wanderer in Curved Space - mash0000 - faclempt kibitzing meshuggana schmaltz (Geiss color mix)",
  "martin - bombyx mori",
  "Flexi + stahlregen - jelly showoff parade",
  "martin, flexi, fishbrain + sto - enterstate [random mashup]",
  "Flexi + amandio c - piercing 05 - Kopie (2) - Kopie",
  "suksma - vector exp 1 - couldn′t not",
  "martin - infinity (2010 update)",
  "Flexi - predator-prey-spirals",
  "Flexi, martin + geiss - dedicated to the sherwin maxawow",
]);

module.exports = { MILK_PRESETS };
