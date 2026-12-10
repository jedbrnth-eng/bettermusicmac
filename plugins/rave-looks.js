// Ported from RAVE LIVE (Copyright (c) Jed Brown) by its author for BetterMusicMac.
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// (RAVE LIVE is published separately under its own licence. Its sole author offers this port under BetterMusicMac's licence.)
// Source: https://github.com/jedbrnth-eng/rave-live Sources/RaveLiveApp/VisualsShader.swift (commit fb44b0c),
// Classic presets 15 Galaxy, 19 Northern Lights, 20 Ink Nebula and 32 Silk, translated from Metal to WebGL2 GLSL ES 3.00.
// Changes from the original: no pointer/click input (Silk), no feedback pass (none of these four needs one), and the
// composite pass (tone map + dither) is folded into each fragment shader.
//
// Injected into the SoundCloud page by the shell only when Rave mode opens (plugins/rave.js renders these).
// Plain data: window.__tunelyRaveLooks = { common, looks: [{ id, name, body }] }.
(function () {
  if (window.__tunelyRaveLooks) return;

  const common = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime, uBass, uMid, uKick, uBeat, uBclk, uHue, uVar, uPal, uEnergy;
out vec4 outColor;
#define TIME uTime
#define BASS uBass
#define MID uMid
#define KICK uKick
#define BEAT uBeat
#define BCLK uBclk
#define HUE uHue
#define VAR uVar
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 pal(float t) {
  int k = int(uPal) % 7;
  vec3 a = vec3(0.5), b = vec3(0.5), c = vec3(1.0), d = vec3(0.0, 0.33, 0.67);
  if (k == 1) d = vec3(0.0, 0.10, 0.20);
  else if (k == 2) d = vec3(0.30, 0.20, 0.20);
  else if (k == 3) { c = vec3(1.0, 1.0, 0.5); d = vec3(0.80, 0.90, 0.30); }
  else if (k == 4) { c = vec3(1.0, 0.7, 0.4); d = vec3(0.0, 0.15, 0.20); }
  else if (k == 5) { c = vec3(2.0, 1.0, 0.0); d = vec3(0.50, 0.20, 0.25); }
  else if (k == 6) { a = vec3(0.8, 0.5, 0.4); b = vec3(0.2, 0.4, 0.2); c = vec3(2.0, 1.0, 1.0); d = vec3(0.0, 0.25, 0.25); }
  return a + b * cos(6.28318 * (c * t + d));
}
vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
float vnoise2(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float fbm5(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise2(p); p = vec2(p.x * 1.6 + p.y * 1.2, -p.x * 1.2 + p.y * 1.6); a *= 0.5; } return s; }
vec3 look(vec2 p, float aspect);
void main() {
  float aspect = uRes.x / uRes.y;
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = vec2((uv.x * 2.0 - 1.0) * aspect, uv.y * 2.0 - 1.0);
  vec3 c = max(look(p, aspect), vec3(0.0));
  c = 1.0 - exp(-c * 1.4);
  c += (hash21(gl_FragCoord.xy + fract(uTime) * 37.0) - 0.5) * (2.0 / 255.0);
  outColor = vec4(c, 1.0);
}
`;

  // ---- 19 northern lights: layered curtains over a dark horizon, swaying with the bass
  const northernLights = `
vec3 look(vec2 p, float aspect) {
  float t = TIME;
  vec3 col = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float x = p.x * (0.6 + fi * 0.15) + fi * 3.1;
    float wave = fbm5(vec2(x * 0.8 + t * 0.06 * (1.0 + fi * 0.2), fi + t * 0.03)) * 0.9;
    float base = -0.15 + fi * 0.09 + wave * 0.35 + 0.08 * BASS * sin(x * 2.0 + t);
    float h = p.y - base;
    float curtain = (h > 0.0 ? exp(-h * (2.2 + fi * 0.4)) : exp(h * 45.0));
    float rays = 0.55 + 0.45 * vnoise2(vec2(x * 30.0, t * 0.6 + fi));
    col += pal(HUE + fi * 0.06 + h * 0.4) * curtain * rays * (0.18 + 0.22 * MID) * (1.0 + 0.6 * BEAT);
  }
  float stars = step(0.996, hash21(floor(p * 220.0))) * smoothstep(-0.1, 0.6, p.y);
  col += vec3(stars) * 0.8;
  col *= smoothstep(-0.55, -0.4, p.y);
  col += pal(HUE + 0.5) * 0.04 * smoothstep(-0.4, -0.6, p.y);
  return col;
}`;

  // ---- 32 silk: translucent aurora curtains + swooping ribbons over a glossy black floor (pointer input removed)
  const silk = `
vec3 silkSheet(vec2 p, float aspect, float tb, float t) {
  vec3 col = vec3(0.0);
  float bp = floor(tb) + (1.0 - exp(-6.0 * fract(tb))) / (1.0 - exp(-6.0));
  float sweep = fract(tb * 0.125) * 2.4 - 1.2;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float x = p.x * (0.62 + 0.13 * fi) + fi * 2.7;
    float sway = sin(p.y * 0.9 + tb * 0.11 + fi * 1.7) * 0.16 + sin(p.y * 2.1 - tb * 0.17 + fi * 2.3) * 0.06 + 0.45 * sin(p.x * 0.8 + fi * 2.1 + tb * 0.05) + 0.03 * sin(bp * 1.5708 + fi);
    float sx = x + sway * 1.3;
    float ridge = pow(0.5 + 0.5 * sin(sx * 2.6 + fi * 1.3), 2.5);
    float hem = 0.05 + 0.3 * sin(x * 0.9 + fi * 2.0 + tb * 0.05) - 0.12 * fi + 0.04 * (exp(-fract(tb) * 5.0) - 0.3);
    float a = p.y - hem;
    float body = a > 0.0 ? exp(-a * (0.75 + 0.2 * fi)) : exp(a * 38.0);
    float rays = 0.45 + 0.55 * vnoise2(vec2(sx * 20.0, 1.0 + fi + t * 0.12 + p.y * 0.15));
    float fine = 0.85 + 0.15 * sin(sx * 60.0);
    float lift = 0.55 + 0.9 * BEAT * (0.5 + 0.5 * exp(-abs(a) * 3.0)) + 1.1 * exp(-pow((p.x / aspect - sweep) * 4.0, 2.0)) * 0.5;
    vec3 c = pal(HUE + fi * 0.045 + clamp(a, -0.3, 1.2) * 0.25 + 0.15 * ridge);
    col += c * body * (0.2 + 0.9 * ridge) * rays * fine * lift * 0.3;
    col += pal(HUE + 0.5 + fi * 0.06) * exp(-abs(a) * 30.0) * ridge * 0.9 * (1.0 + 1.5 * BEAT);
  }
  for (int j = 0; j < 2; j++) {
    float fj = float(j);
    float yc = 0.32 * sin(p.x * (0.75 + 0.2 * fj) + fj * 2.4 + tb * (0.07 - 0.03 * fj)) + 0.28 - 0.62 * fj;
    float dy = p.y - yc;
    float tw = cos(p.x * 2.0 + tb * 0.1 + fj * 1.9);
    float thick = 0.02 + 0.05 * abs(tw);
    vec3 c = pal(HUE + 0.3 + fj * 0.3 + 0.2 * tw);
    col += c * exp(-abs(dy) / thick) * (0.22 + 0.18 * BEAT) * (0.4 + 0.6 * abs(tw));
    col += mix(c, vec3(1.0), 0.5) * exp(-abs(dy - thick * 1.2 * clamp(tw * 4.0, -1.0, 1.0)) * 160.0) * 0.45;
  }
  return col;
}
vec3 look(vec2 p, float aspect) {
  float t = TIME, tb = BCLK;
  float fy = -0.66;
  vec3 col;
  if (p.y > fy) col = silkSheet(p, aspect, tb, t);
  else {
    float k = (fy - p.y);
    vec2 q = vec2(p.x + 0.025 * sin(p.y * 38.0 + t * 1.3) * (0.4 + k), fy + k * 0.8);
    col = 0.5 * (silkSheet(q + vec2(0.04, 0.0), aspect, tb, t) + silkSheet(q - vec2(0.04, 0.0), aspect, tb, t)) * 0.5 * exp(-k * 1.8);
    col += pal(HUE + 0.4) * exp(-k * 14.0) * 0.05;
  }
  col += pal(HUE + 0.45) * exp(-abs(p.y - fy) * 45.0) * 0.12 * (1.0 + BEAT);
  col += pal(HUE + 0.6) * (0.015 + 0.02 * vnoise2(vec2(p.x * 4.0, p.y * 1.5 + t * 0.03)));
  col *= smoothstep(1.9, 0.5, length(p * vec2(0.75, 1.0)));
  return col;
}`;

  // ---- 20 ink nebula: domain-warped fbm, bass pushes the warp
  const nebula = `
vec3 look(vec2 p, float aspect) {
  float t = TIME * 0.12;
  vec2 q = p * (1.2 + VAR);
  vec2 w1 = vec2(fbm5(q + vec2(0.0, t)), fbm5(q + vec2(5.2, 1.3) - t));
  vec2 w2 = vec2(fbm5(q + 3.0 * w1 + vec2(1.7, 9.2) + t * 1.5), fbm5(q + 3.0 * w1 + vec2(8.3, 2.8)));
  float f = fbm5(q + (3.0 + 1.1 * BASS) * w2);
  vec3 col = pal(HUE + f * 0.8 + length(w2) * 0.3) * pow(f, 2.2) * (1.7 + 0.8 * BEAT);
  col += pal(HUE + 0.5) * pow(length(w1), 4.0) * 0.5 * (0.6 + 0.6 * KICK);
  return col;
}`;

  // ---- 15 galaxy: logarithmic spiral arms, stars, kick-lit core
  const galaxy = `
vec3 look(vec2 p, float aspect) {
  float t = TIME;
  vec2 q = rot(p, -t * 0.08);
  float r = length(q), a = atan(q.y, q.x);
  float arms = 2.0 + floor(VAR * 3.0);
  float sp = sin(a * arms - log(r + 0.001) * 5.0 + t * 0.4);
  float n = fbm5(q * 4.0 + t * 0.05);
  float dust = smoothstep(0.2, 1.0, sp * 0.5 + 0.5) * exp(-r * 1.6) * (0.4 + 0.8 * n);
  vec3 col = pal(HUE + r * 0.4) * dust * (0.6 + 0.8 * BASS) * (0.8 + 0.5 * KICK);
  vec2 g = q * 90.0;
  float st = step(0.985, hash21(floor(g))) * exp(-length(fract(g) - 0.5) * 9.0) * (0.3 + dust * 4.0);
  col += vec3(1.0) * st;
  col += pal(HUE + 0.1) * exp(-r * 9.0) * (0.6 + 1.6 * KICK);
  return col;
}`;

  window.__tunelyRaveLooks = Object.freeze({
    common,
    looks: Object.freeze([
      Object.freeze({ id: "rl-northern-lights", name: "Northern Lights (RAVE LIVE)", body: northernLights }),
      Object.freeze({ id: "rl-silk", name: "Silk (RAVE LIVE)", body: silk }),
      Object.freeze({ id: "rl-ink-nebula", name: "Ink Nebula (RAVE LIVE)", body: nebula }),
      Object.freeze({ id: "rl-galaxy", name: "Galaxy (RAVE LIVE)", body: galaxy }),
    ]),
  });
})();
