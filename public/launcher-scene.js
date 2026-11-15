// Himmel der Startrampe: Planet, Nebel, Sterne und Lichtfäden, in WebGL2 live gerechnet.
// Nichts davon ist ein Bild. Die Fäden wehen, Lichter laufen sie entlang, der Planet dreht sich,
// alles weicht dem Zeiger leicht aus. launcher.js liest hier auch die Lage des Planeten fürs Layout.

// Ab dieser Fensterbreite setzt launcher.js die Gruppen frei um den Planeten (wie in launcher.css).
const WIDE = 1181;

// Lage des Planeten in CSS-Pixeln. Die Einheit wächst wie ein 16:9-Bild mit „cover“,
// damit die Komposition in jedem Seitenverhältnis gleich bleibt: der Rand liegt bei 31 % der Einheit.
// Schmale Fenster ziehen den Planeten nach links, sonst wäre nur sein dunkles Inneres zu sehen.
export function planetGeometry(width = innerWidth, height = innerHeight) {
  const unit = Math.max(width, height * 16 / 9);
  const r = unit * .32;
  const rim = width >= WIDE ? unit * .31 : Math.min(unit * .31, width * .5);
  return { unit, r, cx: rim - r, cy: height / 2 };
}

// x-Position des Planetenrands auf Höhe y (Viewport-Pixel).
export function limbX(y, geometry = planetGeometry()) {
  const dy = y - geometry.cy;
  return Math.abs(dy) < geometry.r ? geometry.cx + Math.sqrt(geometry.r * geometry.r - dy * dy) : geometry.cx;
}

const QUAD_VERTEX = `#version 300 es
layout(location=0) in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0., 1.); }`;

// Hintergrund: Weltraum mit Nebel, Planet mit Wolkenbändern, Randlicht und Atmosphäre.
// Läuft in einen kleineren Puffer (alles darin ist weich), die feinen Dinge kommen danach in voller Auflösung.
const SKY_FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uRes, uBuf, uShift;
uniform vec3 uPlanet, uTone;
uniform float uTime, uIntro, uToneMix;
out vec4 outColor;

float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), u.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), u.x), u.y);
}
const mat2 TURN = mat2(1.6, 1.2, -1.2, 1.6);
float fbm(vec2 p) { float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a * noise(p); p = TURN * p; a *= .5; } return s; }

float hash31(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), u.x), mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), u.x), u.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), u.x), mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), u.x), u.y), u.z);
}
float fbm3(vec3 p) { float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a * noise3(p); p = p * 2.03 + vec3(11.3, 7.7, 3.1); a *= .5; } return s; }
float fbm3low(vec3 p) { float a = .5, s = 0.; for (int i = 0; i < 3; i++) { s += a * noise3(p); p = p * 2.03 + vec3(11.3, 7.7, 3.1); a *= .5; } return s; }

// Randlicht: oben violett, in der Mitte fast weiß, unten orange.
vec3 rimTint(float angle) {
  vec3 top = vec3(.60, .34, 1.), mid = vec3(1., .74, .92), low = vec3(1., .56, .20);
  vec3 tint = mix(top, mid, smoothstep(-.75, .12, angle));
  tint = mix(tint, low, smoothstep(.12, .7, angle));
  return mix(tint, uTone, uToneMix * .45);
}

vec3 space(vec2 q) {
  vec2 warp = vec2(fbm(q * .62 + vec2(uTime * .007, 0.)), fbm(q * .62 + vec2(4.7, 1.3 - uTime * .006)));
  float n = fbm(q * .82 + warp * 1.6 + vec2(2., 7.));
  float cloud = smoothstep(.40, .80, n);
  float veil = smoothstep(.45, .85, fbm(q * 1.6 - warp * 1.2 + vec2(9., 3.)));
  vec3 col = mix(vec3(.006, .007, .022), vec3(.014, .009, .036), smoothstep(-.6, .9, q.y * .5 + warp.x));
  col += vec3(.21, .075, .50) * cloud * cloud * .95;
  col += vec3(.05, .11, .44) * veil * cloud * .85;
  col += vec3(.55, .14, .42) * pow(cloud, 5.) * .36;
  // Dunkle Staubbahnen geben dem Nebel Tiefe.
  col *= 1. - .55 * smoothstep(.52, .78, fbm(q * 2.3 + warp * 2. + vec2(31., 5.))) * cloud;
  return col;
}

// Alle paar Sekunden zieht eine Sternschnuppe durch den Himmel rechts vom Planeten.
float meteor(vec2 q) {
  float slot = floor(uTime / 11.), travel = fract(uTime / 11.) * 11. / .8;
  if (travel > 1.) return 0.;
  vec2 rnd = vec2(hash21(vec2(slot, 3.)), hash21(vec2(slot, 7.)));
  vec2 dir = normalize(vec2(-.85, .3 + rnd.y * .35));
  vec2 rel = q - (vec2(1.9 + rnd.x * 1.6, -.95 + rnd.y * .8) + dir * travel * 1.2);
  float along = dot(rel, -dir);
  float across = length(rel + dir * along);
  return step(0., along) * smoothstep(.42, 0., along) * exp(-across * across * 60000.) * sin(travel * 3.1416);
}

vec3 planet(vec2 q, float z, vec3 tint, float lit) {
  vec3 n = vec3(q, z);
  float turn = uTime * .009 + .6, c = cos(turn), s = sin(turn);
  vec3 sp = vec3(n.x * c + n.z * s, n.y, n.z * c - n.x * s);
  sp.xy = mat2(.96, -.28, .28, .96) * sp.xy;
  float warp = fbm3low(sp * 1.7 + vec3(0., uTime * .004, 0.));
  float bands = fbm3(vec3(sp.x * 1.3, sp.y * 4.2, sp.z * 1.3) + warp * 1.9);
  float storm = fbm3low(sp * 5.2 + warp * 2.6);
  float tex = smoothstep(.30, .78, bands * .75 + storm * .36);
  float amb = .22 + .78 * smoothstep(-1., 1., q.x);
  vec3 col = vec3(.008, .006, .020);
  col += vec3(.115, .045, .25) * tex * amb * (.35 + .65 * z);
  col += vec3(.018, .028, .10) * (1. - tex) * amb * .45;
  // Die Sonne steht rechts hinter dem Planeten: nur eine schmale Sichel wird hell.
  float diffuse = max(dot(n, normalize(vec3(.58, .04, -.81))), 0.);
  col += tint * diffuse * (.5 + 1.7 * tex) * 1.5 * lit;
  col += tint * pow(1. - z, 5.) * .9 * lit;
  col += vec3(1., .93, .97) * pow(1. - z, 16.) * .85 * lit;
  return col;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uBuf.y - gl_FragCoord.y) * (uRes / uBuf);
  vec2 q = (p - uPlanet.xy - uShift) / uPlanet.z;
  float d = length(q);
  float edge = 1.5 * (uRes.x / uBuf.x) / uPlanet.z;
  float angle = atan(q.y, q.x);
  vec3 tint = rimTint(angle);
  float rise = smoothstep(0., 1., uIntro);
  // Beim Öffnen geht das Licht in der Mitte auf und läuft den Rand entlang.
  float lit = smoothstep(1.95, .45, abs(angle - .04)) * smoothstep(0., .9, rise * 2.6 - abs(angle) * .9) * (.25 + .75 * rise);
  vec3 col = vec3(0.);
  if (d > 1. - edge) {
    col = space((p - uPlanet.xy - uShift * .4) / uPlanet.z) * (.15 + .85 * rise);
    col += vec3(.85, .9, 1.) * meteor(q) * .8 * rise;
    float h = max(d - 1., 0.);
    col += tint * lit * (exp(-h * 62.) * .85 + exp(-h * 13.) * .30 + exp(-h * 3.2) * .085);
    // Wo die Fäden entspringen, glüht der Rand heller.
    vec2 source = q - vec2(1.03, .07);
    col += mix(tint, vec3(1.), .35) * exp(-source.x * source.x * 26. - source.y * source.y * 5.) * .22 * lit;
  }
  if (d < 1.) col = mix(col, planet(q, sqrt(1. - d * d), tint, lit), smoothstep(1., 1. - edge, d));
  vec2 v = p / uRes - .5;
  col *= 1. - .42 * smoothstep(.35, .95, length(v * vec2(1., .82)));
  outColor = vec4(col, 1.);
}`;

// Puffer aufs Fenster ziehen, leicht verrauscht: sonst zeigen dunkle Verläufe Streifen.
const BLIT_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSky;
uniform vec2 uSize;
uniform float uGain, uTime;
out vec4 outColor;
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  vec3 col = texture(uSky, gl_FragCoord.xy / uSize).rgb * uGain;
  float grain = hash(gl_FragCoord.xy + fract(uTime) * 61.) - .5;
  outColor = vec4(col + grain * (1.6 / 255. + col * .035), 1.);
}`;

const STAR_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 aStar;
layout(location=1) in float aWarmth;
uniform vec2 uRes, uShift;
uniform vec3 uPlanet;
uniform float uTime, uUnit, uDpr, uIntro, uGain;
out vec3 vColor;
out float vBig;
void main() {
  float x = fract(aStar.x - uTime * .0004);
  vec2 p = vec2(x * uUnit, uPlanet.y + (aStar.y - .5) * uUnit) + uShift * .22;
  float d = length((p - uPlanet.xy - uShift) / uPlanet.z);
  float twinkle = .68 + .32 * sin(uTime * (.5 + aStar.w * 2.6) + aStar.w * 47.);
  float edge = smoothstep(0., .01, x) * smoothstep(1., .99, x);
  float appear = smoothstep(0., 1., uIntro * 1.6 - aStar.w * .6);
  vec3 tone = mix(vec3(.72, .80, 1.), vec3(1., .82, .62), aWarmth);
  vColor = mix(vec3(1.), tone, .75) * twinkle * smoothstep(1.004, 1.03, d) * edge * appear * uGain * min(1.5, aStar.z * 1.1);
  vBig = step(5., aStar.z);
  gl_PointSize = max(aStar.z, 1.5) * uDpr;
  gl_Position = vec4(p.x / uRes.x * 2. - 1., 1. - p.y / uRes.y * 2., 0., 1.);
}`;

const STAR_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vColor;
in float vBig;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord * 2. - 1.;
  float r = length(c);
  float small = smoothstep(1., 0., r);
  float spikes = exp(-abs(c.x) * 34.) * exp(-abs(c.y) * 3.6) + exp(-abs(c.y) * 34.) * exp(-abs(c.x) * 3.6);
  float big = (exp(-r * r * 60.) + exp(-r * r * 7.) * .22 + spikes * .5) * smoothstep(1., .6, r);
  outColor = vec4(vColor * mix(small * small, big, vBig), 1.);
}`;

// Lichtfäden: jeder Faden ist ein Band, dessen Verlauf der Shader aus wenigen Zahlen rechnet.
// Fäden eines Bündels teilen sich die Wellen und kreuzen einander wie Fasern eines Seidenbands.
// Im Punktmodus (uPoint) zeichnet derselbe Shader den Lichtfunken, der einen Faden entlangläuft.
const STRAND_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec2 aV;
layout(location=1) in vec4 aA;
layout(location=2) in vec4 aB;
layout(location=3) in vec4 aC;
uniform vec2 uRes, uShift, uPointer, uPulse;
uniform vec3 uPlanet;
uniform float uTime, uSpan, uIntro, uDpr, uWidth, uGain, uForce, uPoint, uEnergy;
out float vSide;
out vec3 vColor;

vec3 palette(float s) {
  const vec3 c[9] = vec3[9](vec3(.80, .36, 1.), vec3(.52, .36, 1.), vec3(.25, .45, 1.), vec3(.20, .76, 1.), vec3(.22, .92, .68),
    vec3(.68, .92, .30), vec3(1., .74, .26), vec3(1., .45, .40), vec3(.88, .38, .86));
  s = clamp(s, 0., 1.) * 8.;
  float i = min(floor(s), 7.);
  return mix(c[int(i)], c[int(i) + 1], smoothstep(0., 1., s - i));
}

float smax(float a, float b, float k) { float h = clamp(.5 + .5 * (a - b) / k, 0., 1.); return mix(b, a, h) + k * h * (1. - h); }

// Faden in Planetenkoordinaten (Mittelpunkt 0, Radius 1): vom Rand über die Taille hinaus in die Weite.
vec2 path(float t) {
  float s = aA.x;
  float a0 = mix(-.95, 1.0, s);
  vec2 start = vec2(cos(a0), sin(a0));
  float x = mix(start.x, uSpan, t);
  float waist = .06 + (s - .5) * .62;
  float far = (s - .5) * 2.5 + .06;
  float y = mix(mix(start.y, waist, smoothstep(0., .2, t)), far, pow(smoothstep(.05, 1., t), 1.2));
  float grow = smoothstep(.03, .6, t);
  float phase = aA.y + uTime * .10;
  y += grow * aA.w * (sin(x * aA.z - phase) + .5 * sin(x * aA.z * 1.9 + phase * 1.3 + aA.y * 3.));
  y += aB.x * (.010 + .21 * pow(t, 1.25)) * cos(x * aB.z + aB.y + uTime * .06);
  vec2 p = vec2(x, y);
  // Nah am Planeten schmiegen sich die Fäden an den Rand, statt ihn zu schneiden.
  float d = length(p);
  p *= smax(d, 1. + aB.w, .07) / d;
  // Der Zeiger schiebt die Fäden sanft beiseite.
  vec2 away = p - uPointer;
  p += normalize(away + 1e-5) * exp(-dot(away, away) / .022) * .034 * uForce;
  return p;
}

void main() {
  float spark = fract(aC.z + uTime * aC.w);
  float t = uPoint > .5 ? spark : pow(aV.x, 1.7);
  vec2 q = path(t);
  vec2 c = uPlanet.xy + q * uPlanet.z + uShift * 1.3;
  vec3 hue = palette(aA.x + aB.x * .035);
  float reveal = smoothstep(0., .25, uIntro * 1.35 - t);
  float pulse = uPulse.y * exp(-pow((t - uPulse.x) / .085, 2.));
  if (uPoint > .5) {
    float life = smoothstep(0., .05, spark) * smoothstep(1., .7, spark);
    vColor = mix(hue, vec3(1.), .6) * life * reveal * uGain * (.55 + .45 * uEnergy + pulse);
    vSide = 0.;
    gl_PointSize = (3.5 + aC.x * 6.) * uDpr;
    gl_Position = vec4(c.x / uRes.x * 2. - 1., 1. - c.y / uRes.y * 2., 0., 1.);
    return;
  }
  vec2 dir = normalize(path(t + .003) - q + 1e-6);
  float width = max(aC.y * uWidth, 1.7 / uDpr);
  c += vec2(-dir.y, dir.x) * aV.y * width * .5;
  float fade = smoothstep(0., .012, t) * mix(.1, 1., smoothstep(0., .24, t)) * mix(1., .30, smoothstep(.12, 1., t));
  float shimmer = .76 + .24 * sin(t * 26. + aB.y * 5. - uTime * .9);
  float tail = step(t, spark) * exp(-(spark - t) / .05) * smoothstep(1., .7, spark);
  float glow = exp(-dot(q - uPointer, q - uPointer) / .03) * uForce;
  float alpha = aC.x * fade * shimmer * reveal * (aC.y * uWidth / width);
  alpha *= 1. + tail * (1.6 + 1.4 * uEnergy) + pulse * 2.2 + glow * .7;
  vColor = mix(hue, vec3(1.), min(.5, tail * .35 + pulse * .3)) * alpha * uGain;
  vSide = aV.y;
  gl_Position = vec4(c.x / uRes.x * 2. - 1., 1. - c.y / uRes.y * 2., 0., 1.);
}`;

const STRAND_FRAGMENT = `#version 300 es
precision highp float;
uniform float uPoint;
in float vSide;
in vec3 vColor;
out vec4 outColor;
void main() {
  float a;
  if (uPoint > .5) {
    float r = length(gl_PointCoord * 2. - 1.);
    a = (exp(-r * r * 5.) * .5 + exp(-r * r * 42.)) * smoothstep(1., .65, r);
  } else {
    float x = 1. - abs(vSide);
    a = x * x * (3. - 2. * x);
  }
  outColor = vec4(vColor * a, 1.);
}`;

// Fester Zufall: der Himmel sieht bei jedem Öffnen gleich aus.
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEGMENTS = 80;
const BUNDLES = 30;

// Je Faden zwölf Zahlen: Band, Wellen des Bündels, Lage im Bündel, Helligkeit, Breite, Funke.
// Helle Fäden stehen vorn, so kann eine schwächere Stufe einfach weniger davon zeichnen.
function strandData() {
  const rand = random(7331);
  const gauss = () => (rand() + rand() + rand() - 1.5) / 1.5;
  const strands = [];
  const add = (bundle, offset, dim) => {
    const bright = Math.pow(rand(), 3.4) * dim;
    strands.push([
      bundle.band, bundle.phase, bundle.freq, bundle.amp,
      offset, bundle.twistPhase + (rand() - .5) * .9, bundle.twist * (.9 + rand() * .2), rand() * rand() * .04,
      .034 + bright * .66, .85 + bright * 1.4, rand(), .028 + rand() * .06
    ]);
  };
  for (let index = 0; index < BUNDLES; index += 1) {
    const bundle = {
      band: (index + .5) / BUNDLES + (rand() - .5) * .05, phase: rand() * 6.283, freq: 1.1 + rand() * 2.2, amp: .04 + rand() * .16,
      twist: 1.4 + rand() * 4.2, twistPhase: rand() * 6.283
    };
    const spread = .45 + rand() * .9;
    const count = 18 + Math.floor(rand() * 22);
    for (let i = 0; i < count; i += 1) add(bundle, gauss() * spread, 1);
  }
  // Einzelne Fäden zwischen den Bündeln füllen den Raum mit feinem Geflecht.
  for (let i = 0; i < 220; i += 1) {
    add({ band: rand(), phase: rand() * 6.283, freq: .9 + rand() * 3, amp: .05 + rand() * .22, twist: 1 + rand() * 5, twistPhase: rand() * 6.283 }, gauss() * 1.6, .55);
  }
  strands.sort((a, b) => b[8] - a[8]);
  return new Float32Array(strands.flat());
}

function starData() {
  const rand = random(1989);
  const stars = [];
  for (let i = 0; i < 2600; i += 1) {
    const hero = i < 16;
    const size = hero ? 9 + rand() * 12 : 1 + Math.pow(rand(), 4) * 2.6;
    stars.push(rand(), rand(), size, rand(), Math.pow(rand(), 2));
  }
  return new Float32Array(stars);
}

function hexColor(value) {
  const hex = /^#?([0-9a-f]{6})$/i.exec(String(value).trim())?.[1];
  if (!hex) return null;
  const number = parseInt(hex, 16);
  return [(number >> 16) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255];
}

// Qualitätsstufen: Auflösung des Himmels je CSS-Pixel, Anteil der Fäden, weicher Schein ja/nein.
const TIERS = [{ sky: 1, strands: 1, halo: true }, { sky: .7, strands: .7, halo: true }, { sky: .5, strands: .45, halo: false }];

export function createScene(canvas, { calm = false } = {}) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
  if (!gl) return null;

  let resources = null;
  let frame = 0;
  let last = 0;
  let time = 40;
  let introStart = -100;
  let tier = 0;
  let slowFrames = 0;
  let started = 0;
  let running = false;
  let size = { width: 0, height: 0, dpr: 1 };
  let geometry = planetGeometry();
  const strands = strandData();
  const stars = starData();
  const strandCount = strands.length / 12;

  // Weich nachgeführte Werte: Zeiger, Parallaxe, Abdunkeln, Farbton, Aktivität.
  const pointer = { x: 0, y: 0, tx: 0, ty: 0, force: 0, target: 0 };
  const shift = { x: 0, y: 0, tx: 0, ty: 0 };
  const mood = { dim: 1, dimTarget: 1, tone: [.54, .36, 1], toneTarget: [.54, .36, 1], mix: 0, mixTarget: 0, energy: 0, energyTarget: 0 };
  const pulse = { start: -100, strength: 0 };
  // In schmalen Fenstern liegen die Projekte über dem ganzen Himmel: dort tritt er zurück.
  let focused = false;
  // Ort: "orbit" zeigt den Planeten groß am linken Rand (Projekte auf Bahnen). "work" schiebt ihn fast aus dem
  // Bild und nimmt Licht zurück: dort liegen Glasflächen mit Listen, Diffs und Protokollen darüber.
  let place = "orbit";
  let beat = 0;
  const slide = { x: 0, target: 0 };
  // "work" und "desk" rücken den Planeten nach links; "desk" nimmt das Licht stärker zurück, weil dort Text frei im Himmel steht.
  const placeShift = () => place === "work" || place === "desk" ? -geometry.unit * .235 : 0;
  // "read": der Planet bleibt stehen, das Licht geht zurück, damit Text davor lesbar ist (Liste, Git-Übersicht).
  const restDim = () => (focused ? .62 : 1) * ({ work: .42, desk: .26, read: .34 }[place] ?? 1) * (size.width >= WIDE ? 1 : .6);

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || "Shader");
    return shader;
  }

  function program(vertex, fragment) {
    const handle = gl.createProgram();
    gl.attachShader(handle, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(handle, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(handle) || "Programm");
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS); i += 1) {
      const name = gl.getActiveUniform(handle, i).name;
      uniforms[name] = gl.getUniformLocation(handle, name);
    }
    return { handle, uniforms };
  }

  function buffer(data) {
    const handle = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, handle);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return handle;
  }

  function build() {
    const sky = program(QUAD_VERTEX, SKY_FRAGMENT);
    const blit = program(QUAD_VERTEX, BLIT_FRAGMENT);
    const star = program(STAR_VERTEX, STAR_FRAGMENT);
    const strand = program(STRAND_VERTEX, STRAND_FRAGMENT);

    const quad = gl.createVertexArray();
    gl.bindVertexArray(quad);
    buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const starArray = gl.createVertexArray();
    gl.bindVertexArray(starArray);
    buffer(stars);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 16);

    // Band: je Stützpunkt zwei Ecken (links, rechts), als Dreiecksstreifen.
    const ribbon = new Float32Array((SEGMENTS + 1) * 4);
    for (let i = 0; i <= SEGMENTS; i += 1) ribbon.set([i / SEGMENTS, -1, i / SEGMENTS, 1], i * 4);
    const ribbonBuffer = buffer(ribbon);
    const strandBuffer = buffer(strands);
    const instance = () => {
      gl.bindBuffer(gl.ARRAY_BUFFER, strandBuffer);
      for (let slot = 1; slot <= 3; slot += 1) {
        gl.enableVertexAttribArray(slot);
        gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, 48, (slot - 1) * 16);
        gl.vertexAttribDivisor(slot, 1);
      }
    };
    const ribbonArray = gl.createVertexArray();
    gl.bindVertexArray(ribbonArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, ribbonBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    instance();
    const sparkArray = gl.createVertexArray();
    gl.bindVertexArray(sparkArray);
    instance();
    gl.bindVertexArray(null);

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    const target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.blendFunc(gl.ONE, gl.ONE);
    return { sky, blit, star, strand, quad, starArray, ribbonArray, sparkArray, texture, target, skyWidth: 0, skyHeight: 0 };
  }

  function resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    size = { width: innerWidth, height: innerHeight, dpr };
    geometry = planetGeometry(size.width, size.height);
    slide.target = placeShift();
    canvas.width = Math.max(1, Math.round(size.width * dpr));
    canvas.height = Math.max(1, Math.round(size.height * dpr));
    mood.dimTarget = restDim();
    if (!resources) return;
    // Der Himmel ist weich: ein Pufferpixel je CSS-Pixel genügt, auf sehr großen Fenstern weniger.
    const scale = Math.min(dpr, TIERS[tier].sky) * Math.min(1, Math.sqrt(2.6e6 / (size.width * size.height)));
    resources.skyWidth = Math.max(1, Math.round(size.width * scale));
    resources.skyHeight = Math.max(1, Math.round(size.height * scale));
    gl.bindTexture(gl.TEXTURE_2D, resources.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, resources.skyWidth, resources.skyHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }

  function follow(dt) {
    const ease = (rate) => 1 - Math.exp(-dt * rate);
    pointer.x += (pointer.tx - pointer.x) * ease(5);
    pointer.y += (pointer.ty - pointer.y) * ease(5);
    pointer.force += (pointer.target - pointer.force) * ease(3);
    shift.x += (shift.tx - shift.x) * ease(2.2);
    shift.y += (shift.ty - shift.y) * ease(2.2);
    slide.x += (slide.target - slide.x) * ease(2.6);
    mood.dim += (mood.dimTarget - mood.dim) * ease(5);
    mood.mix += (mood.mixTarget - mood.mix) * ease(4);
    mood.energy += (mood.energyTarget - mood.energy) * ease(1.2);
    for (let i = 0; i < 3; i += 1) mood.tone[i] += (mood.toneTarget[i] - mood.tone[i]) * ease(4);
  }

  function draw() {
    const { sky, blit, star, strand } = resources;
    const { width, height, dpr } = size;
    const intro = calm ? 1 : Math.min(1, Math.max(0, (time - introStart) / 2.8));
    const cx = geometry.cx + slide.x;
    const planet = [cx, geometry.cy, geometry.r];
    const common = (uniforms) => {
      gl.uniform2f(uniforms.uRes, width, height);
      gl.uniform2f(uniforms.uShift, shift.x, shift.y);
      gl.uniform3fv(uniforms.uPlanet, planet);
      gl.uniform1f(uniforms.uTime, time);
      gl.uniform1f(uniforms.uIntro, intro);
    };

    gl.disable(gl.BLEND);
    gl.bindVertexArray(resources.quad);
    gl.bindFramebuffer(gl.FRAMEBUFFER, resources.target);
    gl.viewport(0, 0, resources.skyWidth, resources.skyHeight);
    gl.useProgram(sky.handle);
    common(sky.uniforms);
    gl.uniform2f(sky.uniforms.uBuf, resources.skyWidth, resources.skyHeight);
    gl.uniform3fv(sky.uniforms.uTone, mood.tone);
    gl.uniform1f(sky.uniforms.uToneMix, mood.mix);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(blit.handle);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, resources.texture);
    gl.uniform1i(blit.uniforms.uSky, 0);
    gl.uniform2f(blit.uniforms.uSize, canvas.width, canvas.height);
    gl.uniform1f(blit.uniforms.uGain, mood.dim);
    gl.uniform1f(blit.uniforms.uTime, calm ? 0 : time);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.enable(gl.BLEND);
    gl.useProgram(star.handle);
    common(star.uniforms);
    gl.uniform1f(star.uniforms.uUnit, geometry.unit);
    gl.uniform1f(star.uniforms.uDpr, dpr);
    gl.uniform1f(star.uniforms.uGain, mood.dim);
    gl.bindVertexArray(resources.starArray);
    gl.drawArrays(gl.POINTS, 0, stars.length / 5);

    const quality = TIERS[tier];
    const count = Math.round(strandCount * quality.strands * (width >= WIDE ? 1 : .6));
    const age = time - pulse.start;
    gl.useProgram(strand.handle);
    common(strand.uniforms);
    gl.uniform2f(strand.uniforms.uPointer, (pointer.x - cx) / geometry.r, (pointer.y - geometry.cy) / geometry.r);
    gl.uniform2f(strand.uniforms.uPulse, age * .85 - .1, pulse.strength * Math.max(0, 1 - age / 1.6));
    gl.uniform1f(strand.uniforms.uSpan, (width - cx) / geometry.r + .3);
    gl.uniform1f(strand.uniforms.uDpr, dpr);
    gl.uniform1f(strand.uniforms.uForce, pointer.force);
    gl.uniform1f(strand.uniforms.uEnergy, mood.energy);
    gl.uniform1f(strand.uniforms.uPoint, 0);
    gl.bindVertexArray(resources.ribbonArray);
    if (quality.halo) {
      // Weicher Schein: die hellsten Fäden noch einmal, breit und sehr schwach.
      gl.uniform1f(strand.uniforms.uWidth, 11);
      gl.uniform1f(strand.uniforms.uGain, .024 * mood.dim);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEGMENTS + 1) * 2, Math.round(count * .16));
    }
    gl.uniform1f(strand.uniforms.uWidth, 1);
    gl.uniform1f(strand.uniforms.uGain, mood.dim);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEGMENTS + 1) * 2, count);
    // Funken: je mehr Projekte laufen, desto mehr Licht ist unterwegs.
    gl.uniform1f(strand.uniforms.uPoint, 1);
    gl.bindVertexArray(resources.sparkArray);
    gl.drawArraysInstanced(gl.POINTS, 0, 1, Math.round(count * (.07 + .11 * mood.energy)));
    gl.bindVertexArray(null);
  }

  function tick(now) {
    frame = requestAnimationFrame(tick);
    // Hinter Glasflächen genügt jedes dritte Bild: der Himmel zieht ruhig weiter und kostet kaum Rechenzeit.
    const resting = place !== "orbit" && Math.abs(slide.target - slide.x) < 1;
    if (resting && (beat = (beat + 1) % 3)) return;
    const elapsed = (now - last) / 1000 || 0;
    last = now;
    const dt = Math.min(.05, elapsed);
    time += dt;
    follow(dt);
    draw();
    // Zu langsam? Dann eine Stufe einfacher. Pausen (Tab im Hintergrund) und die ersten Sekunden,
    // in denen die Seite noch lädt, zählen nicht.
    if (resting || now - started < 4000) return;
    if (elapsed > .028 && elapsed < .2) slowFrames += 1;
    else slowFrames = Math.max(0, slowFrames - .25);
    if (slowFrames > 45 && tier < TIERS.length - 1) { tier += 1; slowFrames = 0; resize(); }
  }

  function still() {
    if (!resources) return;
    follow(1);
    draw();
  }

  try {
    resources = build();
  } catch (error) {
    console.warn("Startrampe: WebGL-Szene nicht verfügbar.", error);
    return null;
  }
  canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); cancelAnimationFrame(frame); frame = 0; resources = null; });
  canvas.addEventListener("webglcontextrestored", () => {
    try { resources = build(); resize(); if (calm) still(); else if (running && !frame && !document.hidden) { last = started = performance.now(); frame = requestAnimationFrame(tick); } }
    catch { resources = null; }
  });

  return {
    // intro: Licht geht auf, Fäden wachsen aus dem Planeten.
    start({ intro = false } = {}) {
      if (!resources) return;
      resize();
      if (intro) { introStart = time; pulse.start = -100; }
      running = true;
      if (calm) { still(); return; }
      if (frame || document.hidden) return;
      last = started = performance.now();
      frame = requestAnimationFrame(tick);
    },
    stop() {
      running = false;
      cancelAnimationFrame(frame);
      frame = 0;
    },
    resize() {
      resize();
      if (calm) still();
    },
    setCalm(value) {
      calm = value;
      if (calm) { cancelAnimationFrame(frame); frame = 0; still(); }
    },
    pointer(x, y) {
      if (!size.width) return;
      pointer.tx = x;
      pointer.ty = y;
      pointer.target = 1;
      shift.tx = (x / size.width - .5) * -18;
      shift.ty = (y / size.height - .5) * -12;
    },
    pointerLeft() { pointer.target = 0; },
    // Eine Lichtwelle läuft vom Planeten die Fäden entlang.
    pulse(strength = 1) {
      pulse.start = time;
      pulse.strength = strength;
    },
    // Menü offen: Himmel tritt zurück, das Randlicht nimmt die Farbe der Gruppe an.
    focus(tone) {
      const color = tone ? hexColor(tone) : null;
      focused = tone !== undefined && tone !== null;
      mood.dimTarget = restDim();
      mood.mixTarget = color ? 1 : 0;
      if (color) mood.toneTarget = color;
      if (calm) still();
    },
    energy(value) {
      mood.energyTarget = Math.min(1, Math.max(0, value));
    },
    // Wechselt den Ort; der Planet gleitet an seinen neuen Platz.
    place(name) {
      if (name === place) return;
      place = name;
      slide.target = placeShift();
      mood.dimTarget = restDim();
      pointer.target = 0;
      if (calm) { slide.x = slide.target; mood.dim = mood.dimTarget; still(); }
    }
  };
}
