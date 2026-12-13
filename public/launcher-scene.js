// Himmel der Startrampe: Planet, Nebel, Sterne und Lichtfäden, in WebGL2 live gerechnet.
// Nichts davon ist ein Bild. Die Fäden wehen, Lichter laufen sie entlang, der Planet dreht sich,
// alles weicht dem Zeiger leicht aus. launcher.js liest hier auch die Lage des Planeten fürs Layout.
//
// Der Himmel kennt mehrere Welten (WORLDS). Alle teilen nur den Kreis am linken Rand, damit Bahnen, Liste und
// Git-Zentrale in jeder Welt gleich liegen. Was der Kreis ist und was um ihn geschieht, ist in jeder Welt etwas
// anderes: im Orbit ein Planet im Nebel mit Lichtfäden, im Dünenlicht ein Wüstenplanet mit Ringen aus Sand,
// im Eismeer ein Planet, der im spiegelnden Polarmeer versinkt, im Graphit eine Metallkugel über Höhenlinien,
// in der Brandung eine Küste. In den Bergen und über der Stadt steht die Scheibe hinter dem Horizont,
// in der Jadeseide schwebt sie vor Stoffbahnen. Jede Welt antwortet auf Starts, laufende Projekte und den Zeiger.
//
// Der Himmel ist Kulisse für ein Werkzeug und soll Akku und Grafikkarte schonen: er zeichnet im festen Takt (PACE)
// statt mit der Bildwiederholrate, ruht als Standbild, wenn niemand etwas tut oder das Fenster den Fokus verliert
// (AWAKE), misst, was ein Bild kostet, und wird einfacher, wenn es zu viel ist (BUDGET).

import { NEON_SKY } from "./sky-neon.js";
import { PEAKS_SKY } from "./sky-peaks.js";
import { JADE_SKY } from "./sky-jade.js";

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

// Die feine Körnung gehört ins letzte Bild, sonst zeigen dunkle Verläufe Streifen.
const FINISH = `
uniform float uGain;
float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 finishSky(vec3 col) {
  col = clamp(col, 0., 1.) * uGain;
  float grain = hash21(gl_FragCoord.xy + fract(uTime) * 61.) - .5;
  return col + grain * (1.6 / 255. + col * .035);
}`;

const NOISE = `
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

// Zellen: Abstand zum Rand der nächsten Zelle (ungefähr) und eine Zufallszahl je Zelle. Daraus werden Eisschollen und Schaum.
vec2 cells(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  float d1 = 9., d2 = 9., id = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y)), c = i + o;
    vec2 r = o + .12 + .76 * vec2(hash21(c), hash21(c + 17.3)) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = hash21(c + 5.7); } else if (d < d2) d2 = d;
  }
  return vec2(sqrt(d2) - sqrt(d1), id);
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

// Die Sonne steht rechts hinter dem Planeten: nur eine schmale Sichel wird hell. (normalize(.58, .04, -.81))
const vec3 SUN = vec3(.5817, .0401, -.8124);`;

// Hintergrund: Raum, Planet, Randlicht und Atmosphäre. Jede Welt liefert rimTint, space, planet und outer.
// Eine Welt, deren Bild anders aufgebaut ist (SCENE, etwa mit Horizont), liefert stattdessen scene und rechnet alles selbst.
// Bei gleicher Auflösung direkt aufs Fenster, sonst über einen kleineren Puffer.
const skyFragment = (world) => `#version 300 es
precision highp float;
uniform vec2 uRes, uBuf, uShift, uPulse;
uniform vec3 uPlanet, uTone, uPointer;
uniform float uTime, uIntro, uToneMix, uEnergy;
uniform bool uDirect;
out vec4 outColor;
${FINISH}
${NOISE}
${world}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uBuf.y - gl_FragCoord.y) * (uRes / uBuf);
  vec2 q = (p - uPlanet.xy - uShift) / uPlanet.z;
  float edge = 1.5 * (uRes.x / uBuf.x) / uPlanet.z;
  float rise = smoothstep(0., 1., uIntro);
#ifdef SCENE
  vec3 col = scene(q, edge, rise);
#else
  float d = length(q);
  float angle = atan(q.y, q.x);
  vec3 tint = rimTint(angle);
  // Beim Öffnen geht das Licht in der Mitte auf und läuft den Rand entlang.
  float lit = smoothstep(1.95, .45, abs(angle - .04)) * smoothstep(0., .9, rise * 2.6 - abs(angle) * .9) * (.25 + .75 * rise);
  vec3 col = vec3(0.);
  if (d > 1. - edge) {
    col = space((p - uPlanet.xy - uShift * .4) / uPlanet.z) * (.15 + .85 * rise);
    col += outer(q, d, tint, lit, rise);
  }
  if (d < 1.) col = mix(col, planet(q, sqrt(1. - d * d), tint, lit), smoothstep(1., 1. - edge, d));
#endif
  vec2 v = p / uRes - .5;
  col *= 1. - .42 * smoothstep(.35, .95, length(v * vec2(1., .82)));
  outColor = vec4(uDirect ? finishSky(col) : col, 1.);
}`;

// ───── Orbit: violetter Nebel, ein Planet mit Wolkenbändern ─────
const ORBIT_SKY = `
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
  // Am staubigen Rand des Nebels kippt Violett in Eisblau. Für den hellen Saum
  // genügt dasselbe Rauschen wie für die Staubbahnen.
  float dust = fbm(q * 2.3 + warp * 2. + vec2(31., 5.));
  float seam = 1. - smoothstep(.0, .13, abs(dust - .51));
  vec3 mist = mix(vec3(.26, .075, .52), vec3(.045, .28, .62), veil);
  col += mist * cloud * (.18 + .78 * cloud + .38 * seam * seam);
  col += vec3(.60, .13, .32) * pow(cloud, 5.) * .43;
  col *= 1. - .64 * smoothstep(.49, .76, dust) * cloud;
  return col;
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
  float curls = sin(bands * 37. + storm * 18.);
  float amb = .22 + .78 * smoothstep(-1., 1., q.x);
  vec3 col = vec3(.008, .006, .020);
  col += mix(vec3(.08, .045, .28), vec3(.22, .066, .24), storm) * tex * amb * (.54 + .46 * z + curls * .1);
  col += vec3(.018, .028, .10) * (1. - tex) * amb * .45;
  float diffuse = max(dot(n, SUN), 0.);
  col += tint * diffuse * (.5 + 1.7 * tex) * 1.5 * lit;
  col += tint * pow(1. - z, 5.) * .9 * lit;
  col += vec3(1., .93, .97) * pow(1. - z, 16.) * .85 * lit;
  return col;
}

vec3 outer(vec2 q, float d, vec3 tint, float lit, float rise) {
  vec3 col = vec3(.85, .9, 1.) * meteor(q) * .8 * rise;
  float h = max(d - 1., 0.);
  col += tint * lit * (exp(-h * 62.) * .85 + exp(-h * 13.) * .30 + exp(-h * 3.2) * .085);
  // Wo die Fäden entspringen, glüht der Rand heller.
  vec2 source = q - vec2(1.03, .07);
  col += mix(tint, vec3(1.), .35) * exp(-source.x * source.x * 26. - source.y * source.y * 5.) * .22 * lit;
  return col;
}`;

// ───── Dünenlicht: ein Wüstenplanet im Gegenlicht, um ihn Ringe aus Sand ─────
// Keine Fäden: die Ringe zeichnet der Himmel selbst. Jeder Ring kreist für sich, innen schneller als außen;
// Startwelle, Aktivität und Zeiger liest dieser Himmel selbst.
const DUNES_SKY = `
// Randlicht: oben staubiges Rosé, in der Mitte helles Gold, unten Glut.
vec3 rimTint(float angle) {
  vec3 top = vec3(1., .42, .50), mid = vec3(1., .82, .58), low = vec3(1., .48, .14);
  vec3 tint = mix(top, mid, smoothstep(-.75, .12, angle));
  tint = mix(tint, low, smoothstep(.12, .7, angle));
  return mix(tint, uTone, uToneMix * .45);
}

// Die Ringebene: ihre lange Achse steigt nach rechts leicht an, der Blick fällt flach von oben darauf.
// RING_AXIS ist die lange Achse im Bild, RING_UP die Senkrechte auf der Ebene (im Raum, z zum Betrachter).
const float RING_FLAT = .28;
const vec2 RING_AXIS = vec2(.9928, -.1197);
const vec3 RING_UP = vec3(-.1149, -.9531, .28);
// Ein kleiner Mond hält die große Lücke frei (Ort im Bild, Radius).
const vec3 MOON = vec3(1.650, -.460, .03);

// Ort in der Ebene: x entlang der langen Achse, y nach vorn (zum Betrachter hin).
vec2 ringPlane(vec2 q) { return vec2(dot(q, RING_AXIS), dot(q, vec2(-RING_AXIS.y, RING_AXIS.x)) / RING_FLAT); }

// Dichte des Sands über den Abstand vom Planeten: breite Bänder, feine Rillen, drei Lücken.
// px: ein Bildpunkt in Radien. Rillen, die feiner wären als das Raster, laufen zu ihrem Mittel zusammen.
float ringDensity(float R, float px) {
  float span = smoothstep(1.27, 1.36, R) * smoothstep(3.12, 2.5, R);
  float broad = .30 + .70 * smoothstep(.2, .8, noise(vec2(R * 3.3, 2.3)));
  float mid = mix(.72, .38 + .62 * smoothstep(.15, .85, noise(vec2(R * 21., 7.1))), smoothstep(.34, .12, px * 21.));
  float fine = mix(.78, .50 + .50 * smoothstep(.15, .85, noise(vec2(R * 74., 4.4))), smoothstep(.34, .12, px * 74.));
  float hair = mix(.82, .62 + .38 * smoothstep(.15, .85, noise(vec2(R * 230., 1.9))), smoothstep(.34, .12, px * 230.));
  float gaps = smoothstep(0., .03, abs(R - 1.93) - .014) * smoothstep(0., .012, abs(R - 2.44) - .005) * smoothstep(0., .014, abs(R - 1.56) - .004);
  return span * broad * mid * fine * hair * gaps;
}

// Das Leuchten der Ringe an einer Stelle des Bilds; a ist ihre Dichte.
vec4 rings(vec2 q, float rise) {
  vec2 r = ringPlane(q);
  float R = length(r);
  if (R < 1.25 || R > 3.14) return vec4(0.);
  vec2 n = r / R;
  float px = (abs(n.x * RING_AXIS.x - n.y * RING_AXIS.y / RING_FLAT) + abs(n.x * RING_AXIS.y + n.y * RING_AXIS.x / RING_FLAT)) * uRes.x / (uBuf.x * uPlanet.z);
  float phi = atan(r.y, r.x);
  float density = ringDensity(R, px);

  // Sandfarben wechseln von Ring zu Ring: Glut, Gold, helle Bänder, außen Rosé.
  vec3 sand = mix(vec3(1., .44, .18), vec3(1., .76, .42), smoothstep(.25, .75, noise(vec2(R * 4.7, 9.2))));
  sand = mix(sand, vec3(1., .93, .80), smoothstep(.58, .9, noise(vec2(R * 29., 1.))) * .6);
  sand = mix(sand, vec3(1., .46, .50), smoothstep(2.2, 3.05, R) * .55);
  sand = mix(sand, uTone, uToneMix * .3);

  // Jeder Ring kreist für sich; der Sand darin liegt in Schlieren und glitzert.
  float lane = floor(R * 30.);
  float lap = (phi + uTime * .020 * pow((lane + .5) / 30., -1.5)) * (lane + .5) / 30.;
  float clumps = noise(vec2(lap * 9., lane * 7.3)) * .65 + noise(vec2(lap * 34., lane * 3.1 + R * 60.)) * .35;
  float glitter = pow(noise(vec2(lap * 150., R * 300.)), 7.) * smoothstep(.5, .2, px * 300.) * 6.;
  // Die Sonne steht rechts hinter dem Planeten: der Sand dort leuchtet im Gegenlicht, vorn liegt er im Halbdunkel.
  float backlit = .5 + .5 * cos(phi + .75);
  float light = (.30 + .70 * backlit * backlit) * (.6 + .65 * clumps + glitter);
  // Die freiliegenden Kanten der großen Lücken fangen das Gegenlicht.
  float rim = min(abs(R - 1.956), abs(R - 2.454));
  float gold = (1. - smoothstep(0., .007 + px, rim)) * backlit;
  sand += vec3(1., .79, .53) * gold * (1. + clumps);

  // Startwelle: ein Lichtstoß wandert von innen nach außen durch die Ringe.
  float wave = uPulse.y * exp(-pow((R - 1.2 - uPulse.x * 1.5) / .1, 2.));
  vec2 away = q - uPointer.xy;
  float touch = exp(-dot(away, away) / .022) * uPointer.z;
  float reveal = smoothstep(0., .4, rise * 2.5 - (R - 1.2) * .75);
  vec3 col = sand * density * light * (.96 + .3 * uEnergy) * (1. + wave * 2.2 + touch * .9);

  // Hirtenmonde: helle Körner ziehen mit Schweif ihre Bahn; je mehr läuft, desto mehr sind unterwegs.
  float track = floor(R * 13.), trackR = (track + .5) / 13.;
  float seed = hash21(vec2(track, 5.3));
  float at = mod(phi + uTime * (.05 + .05 * seed) * pow(trackR, -1.5) + seed * 6.2832 + 3.1416, 6.2832) - 3.1416;
  float off = (R - trackR - (seed - .5) * .04) / .007;
  float head = exp(-at * at * R * R * 9000. - off * off);
  float tail = step(0., at) * exp(-at * R * 7. - off * off * 1.6) * .32;
  float awake = step(hash21(vec2(track, 9.1)), .34 + .6 * uEnergy);
  col += mix(sand, vec3(1., .95, .88), .65) * (head * 1.5 + tail) * awake * (.6 + .4 * uEnergy + wave) * (.35 + .65 * backlit) * smoothstep(1.3, 1.4, R);
  return vec4(col * reveal, density * reveal);
}

// Der Raum im Abendlicht: warmes Dunkel, Staub in langen Fahnen und ein Schimmer entlang der Ringebene.
vec3 space(vec2 q) {
  vec2 s = q * vec2(.46, 1.3);
  vec2 warp = vec2(fbm(s * .9 + vec2(uTime * .010, 0.)), fbm(s * .9 + vec2(5.2, 1.7 - uTime * .004)));
  float dust = smoothstep(.40, .84, fbm(s * 1.05 + warp * 1.5 + vec2(3. - uTime * .006, 8.)));
  vec3 col = mix(vec3(.012, .005, .010), vec3(.034, .012, .012), smoothstep(-.8, 1., q.y * .45 + warp.x * .6));
  col += vec3(.30, .10, .07) * dust * dust * .5;
  col += vec3(.52, .22, .26) * pow(dust, 5.) * .22;
  vec2 plane = ringPlane(q);
  col += vec3(.20, .085, .045) * exp(-plane.y * plane.y * .22) * smoothstep(4.2, 1., length(plane)) * .5;
  return col;
}

vec3 planet(vec2 q, float z, vec3 tint, float lit) {
  vec3 n = vec3(q, z);
  float turn = uTime * .006 + 2.1, c = cos(turn), s = sin(turn);
  vec3 sp = vec3(n.x * c + n.z * s, n.y, n.z * c - n.x * s);
  sp.xy = mat2(.93, -.37, .37, .93) * sp.xy;
  float warp = fbm3low(sp * 1.3 + 4.);
  // Lange, gewundene Dünenrücken: die Luvseite steigt sanft bis zum Kamm, dahinter fällt der Sand steil ab.
  float field = sp.y * 9. + warp * 4.2 + fbm3low(sp * 4.1) * 1.1;
  float u = fract(field);
  float slope = smoothstep(0., .84, u) * smoothstep(1., .9, u);
  float crest = exp(-(u - .87) * (u - .87) * 480.);
  // Zwischen den Dünenfeldern liegen glatte Ebenen.
  float erg = smoothstep(.36, .62, fbm3low(sp * 2.4 + 11.));
  float relief = mix(.45, slope, erg);
  float amb = .2 + .8 * smoothstep(-1., 1., q.x);
  vec3 col = vec3(.014, .006, .007);
  col += vec3(.090, .036, .026) * relief * amb * (.35 + .65 * z);
  // Nur die Sichel liegt in der Sonne; alles, was nur dort zu sehen ist, wird auch nur dort gerechnet.
  float diffuse = max(dot(n, SUN), 0.);
  if (diffuse > 0.) {
    float ripples = noise3(vec3(sp.x * 38., sp.y * 150., sp.z * 38.) + warp * 6.);
    // Die Ringe werfen ihren Schatten als feine Streifen auf die helle Sichel.
    float reach = -dot(n, RING_UP) / dot(SUN, RING_UP);
    if (reach > 0.) diffuse *= 1. - .8 * ringDensity(length(n + SUN * reach), .004);
    vec3 sand = mix(vec3(1., .58, .28), tint, .3);
    col += sand * diffuse * (.25 + 1.25 * relief + 1.3 * crest * erg + .22 * ripples) * 1.45 * lit;
  }
  col += tint * pow(1. - z, 5.) * .85 * lit;
  col += vec3(1., .93, .84) * pow(1. - z, 16.) * .8 * lit;
  // Vorn laufen die Ringe über die Nachtseite hinweg.
  if (ringPlane(q).y > 0.) {
    vec4 ring = rings(q, smoothstep(0., 1., uIntro));
    col = col * (1. - ring.a * .5) + ring.rgb * .8;
  }
  return col;
}

vec3 outer(vec2 q, float d, vec3 tint, float lit, float rise) {
  float h = max(d - 1., 0.);
  // Eine dünne, staubige Lufthülle.
  vec3 col = tint * lit * (exp(-h * 55.) * .8 + exp(-h * 11.) * .30 + exp(-h * 2.6) * .09);
  vec2 source = q - vec2(1.03, .07);
  col += mix(tint, vec3(1., .9, .75), .35) * exp(-source.x * source.x * 22. - source.y * source.y * 4.) * .2 * lit;
  col += rings(q, rise).rgb;
  // Der Mond: eine schmale Sichel im Gegenlicht, der Rest liegt im Widerschein der Ringe.
  vec2 m = (q - MOON.xy) / MOON.z;
  float md = dot(m, m);
  if (md < 1.2) {
    vec3 mn = vec3(m, sqrt(max(1. - md, 0.)));
    float craters = .6 + .4 * noise(m * 4. + 3.);
    vec3 moon = vec3(.050, .026, .020) * craters * (.4 + .6 * mn.z) + vec3(1., .80, .58) * max(dot(mn, SUN) + .1, 0.) * 1.5 * craters;
    col = mix(col, moon * rise, smoothstep(1., .86, md));
  }
  return col;
}`;

// ───── Eismeer: der Planet versinkt im Polarmeer, darüber weht das Polarlicht ─────
// Eine eigene Szene mit Horizont: oben Himmel, Sterne, Polarlicht und Eisberge, unten spiegelt das Meer alles,
// was oben steht; die untere Hälfte des Kreises ist das Spiegelbild des Planeten. Eisschollen treiben im Wasser.
const SEA_SKY = `
#define SCENE
// Randlicht: weit oben kaltes Blau, zum Horizont hin Eisweiß und ein Hauch Polargrün.
vec3 rimTint(float angle) {
  vec3 far = vec3(.40, .52, 1.), mid = vec3(.74, .96, 1.), near = vec3(.62, 1., .86);
  vec3 tint = mix(near, mid, smoothstep(0., .25, abs(angle)));
  tint = mix(tint, far, smoothstep(.25, 1.1, abs(angle)));
  return mix(tint, uTone, uToneMix * .45);
}

// Sterne rechnet dieser Himmel selbst, damit sie sich im Wasser spiegeln.
float starfield(vec2 q, float cells) {
  vec2 g = q * cells, id = floor(g);
  float h = hash21(id);
  if (h < .84) return 0.;
  float size = (h - .84) / .16;
  vec2 c = fract(g) - .5 - (vec2(hash21(id + 3.1), hash21(id + 7.7)) - .5) * .6;
  float twinkle = .68 + .32 * sin(uTime * (.6 + size * 2.6) + h * 90.);
  return smoothstep(.13 + .12 * size, 0., length(c)) * (.2 + .8 * size * size) * twinkle;
}

// Polarlicht: vier Vorhänge hintereinander. Jeder hat eine scharfe Unterkante, die in trägen Wellen liegt, und
// franst nach oben in Strahlen aus: unten grün, darüber türkis, an der Krone violett. Wo sich ein Vorhang in
// Falten legt, blickt man längs durch ihn hindurch: dort leuchtet er heller.
vec3 aurora(vec2 q, float rise) {
  vec3 sum = vec3(0.);
  float alt = -q.y;
  for (int i = 0; i < 4; i++) {
    float k = float(i);
    float x = q.x * (1. - k * .11) + k * 3.7;
    float t = uTime * (.05 + k * .012);
    float w1 = x * 2.1 + t * 1.4 + k * 1.9, w2 = x * 5.3 - t * 2.3 + k * 4.1;
    float wander = noise(vec2(x * .7 + t * .6, k * 9.));
    float hem = .03 + k * .15 + (q.x - 1.8) * (.05 * k - .06) + sin(w1) * .07 + sin(w2) * .034 + (wander - .5) * .36;
    float lean = cos(w1) * .15 + cos(w2) * .18;
    float h = (alt - hem) / (.46 + k * .08);
    if (h < 0. || h > 1.5) continue;
    // Die Strahlen stehen senkrecht und wandern mit den Falten.
    float rx = x * 30. + sin(w1) * 10. + alt * 1.5;
    float rays = noise(vec2(rx, k * 5. + t * 3.)) * .6 + noise(vec2(rx * 2.9, k * 3. - t * 5.)) * .4;
    rays = mix(1., .12 + .88 * smoothstep(.2, .8, rays), smoothstep(.02, .22, h));
    // Entlang des Vorhangs wechseln helle Strecken mit Lücken; eine Startwelle läuft als heller Schub hindurch.
    float reach = .04 + .96 * smoothstep(.3, .66, noise(vec2(x * .7 - t * .5, k * 4. + 2.)));
    float surge = uPulse.y * exp(-pow((q.x - .9 - uPulse.x * 2.2) / .5, 2.));
    float fold = 1. + 2.6 * abs(lean);
    vec3 low = mix(vec3(.16, 1., .56), vec3(.08, .64, .96), smoothstep(.04, .5, h));
    vec3 crown = mix(vec3(.38, .14, 1.), vec3(.96, .18, .64), wander);
    vec3 light = low * smoothstep(0., .03, h) * exp(-h * 2.5) * fold + crown * smoothstep(.18, .66, h) * (1. - smoothstep(.66, 1.45, h)) * .34;
    sum += mix(light, uTone * dot(light, vec3(.4)), uToneMix * .3) * rays * reach * (.62 - k * .06) * (1. + surge * 1.6);
  }
  float open = smoothstep(0., 1., rise * 1.6 - q.x * .2);
  return sum * (.75 + .5 * uEnergy) * open;
}

// Eisberge am Horizont: ihre Höhe über dem Wasser an der Stelle x. Vor dem Planeten steht keiner.
float bergs(float x) {
  float chain = smoothstep(.46, .6, noise(vec2(x * 1.7 + 4.4, 2.))) * smoothstep(1.12, 1.4, x);
  // Zacken und Tafeln: gefaltetes Rauschen gibt scharfe Grate.
  float peaks = (1. - abs(2. * noise(vec2(x * 5., 5.)) - 1.)) * .55 + (1. - abs(2. * noise(vec2(x * 14., 1.)) - 1.)) * .3 + noise(vec2(x * 47., 8.)) * .15;
  return chain * (.006 + .13 * peaks * peaks);
}

vec3 globe(vec2 q, float z, vec3 tint, float lit) {
  vec3 n = vec3(q, z);
  float turn = uTime * .008 + 3.4, c = cos(turn), s = sin(turn);
  vec3 sp = vec3(n.x * c + n.z * s, n.y, n.z * c - n.x * s);
  sp.xy = mat2(.97, -.24, .24, .97) * sp.xy;
  float warp = fbm3low(sp * 1.8 + vec3(0., uTime * .005, 0.));
  // Wolkenbänder ziehen über ein tiefes Meer, an den Polen liegt Eis.
  float cloud = smoothstep(.48, .80, fbm3(vec3(sp.x * 1.5, sp.y * 3.8, sp.z * 1.5) + warp * 2.3));
  float ice = smoothstep(.66, .82, abs(sp.y) + (warp - .5) * .3);
  float cover = max(cloud, ice);
  float amb = .22 + .78 * smoothstep(-1., 1., q.x);
  vec3 col = vec3(.004, .012, .026);
  col += vec3(.014, .060, .085) * (1. - cover) * amb * (.35 + .65 * z);
  col += vec3(.060, .125, .150) * cover * amb * (.35 + .65 * z);
  float diffuse = max(dot(n, SUN), 0.);
  vec3 ground = mix(vec3(.05, .28, .40), vec3(.80, .92, 1.), cover);
  col += mix(tint, vec3(1.), .25) * ground * diffuse * (.55 + .8 * cover) * 1.3 * lit;
  col += tint * pow(1. - z, 5.) * .9 * lit;
  col += vec3(.92, 1., 1.) * pow(1. - z, 16.) * .85 * lit;
  return col;
}

// Alles über dem Horizont (q.y < 0). Das Meer ruft dies mit gespiegeltem Ort noch einmal auf.
vec3 above(vec2 q, float edge, float rise) {
  float d = length(q), alt = -q.y;
  float angle = atan(q.y, q.x);
  vec3 tint = rimTint(angle);
  float lit = smoothstep(1.95, .45, abs(angle)) * smoothstep(0., .9, rise * 2.6 - abs(angle) * .9) * (.25 + .75 * rise);
  vec3 col = vec3(0.);
  if (d > 1. - edge) {
    // Nachthimmel: zum Horizont hin heller, quer darüber ein Band aus Sternenstaub.
    col = mix(vec3(.004, .010, .026), vec3(.012, .044, .066), exp(-alt * 3.2));
    float band = exp(-pow((alt - .95 + q.x * .26) * 2.1, 2.));
    float milk = fbm(q * 2.6 + vec2(4., 1.));
    col += vec3(.040, .060, .110) * band * (.3 + .9 * milk);
    float fade = smoothstep(.0, .16, alt);
    col += vec3(.80, .90, 1.) * (starfield(q, 64.) + starfield(q + 7.3, 141.) * (.5 + band)) * fade * 1.15;
    col += vec3(.80, .95, 1.) * meteor(q) * .8;
    col *= .15 + .85 * rise;
    col += aurora(q, rise);
    float h = max(d - 1., 0.);
    col += tint * lit * (exp(-h * 48.) * .80 + exp(-h * 10.) * .32 + exp(-h * 2.8) * .09);
    // Dunst über dem Wasser; wo der Planet eintaucht, glüht er.
    col += vec3(.050, .135, .160) * exp(-alt * 26.) * (.35 + .65 * rise);
    vec2 source = q - vec2(1.03, 0.);
    col += mix(tint, vec3(1.), .35) * exp(-source.x * source.x * 16. - source.y * source.y * 60.) * .34 * lit;
    // Eisberge: dunkles Eis, die Kuppen im Polarlicht, die Flanken zum Planeten hin im Randlicht.
    float top = alt < .14 + edge * 2. ? bergs(q.x) : 0.;
    if (top > 0. && alt < top + edge * 2.) {
      float up = alt / max(top, 1e-4);
      float flank = clamp((bergs(q.x + .01) - top) * 40., -1., 1.);
      // Gebrochenes Eis: Flächen, die zum Planeten stehen, fangen sein Randlicht; die Kuppen stehen im Polarlicht.
      float facets = noise(vec2(q.x * 60. + alt * 90., alt * 140.)) * .6 + noise(vec2(q.x * 21. - alt * 30., 3.)) * .4;
      vec3 berg = vec3(.020, .044, .062) * (.5 + facets) + vec3(.03, .17, .14) * up * (.6 + .4 * uEnergy);
      berg += mix(tint, vec3(1.), .3) * (max(flank, 0.) * .22 + .05) * exp(-h * 1.3) * (.3 + .7 * facets);
      berg += vec3(.30, .46, .50) * smoothstep(.8, 1., up) * .26;
      col = mix(col, berg * (.2 + .8 * rise), smoothstep(top + edge, top - edge, alt));
    }
  }
  if (d < 1.) col = mix(col, globe(q, sqrt(1. - d * d), tint, lit), smoothstep(1., 1. - edge, d));
  return col;
}

vec3 scene(vec2 q, float edge, float rise) {
  if (q.y <= 0.) return above(q, edge, rise);
  // Das Meer liegt als Ebene vor dem Betrachter: w ist der Ort auf dem Wasser, in der Ferne rückt alles zusammen.
  float s = q.y;
  vec2 w = vec2(q.x, 1.) / (s + .04);
  float calm = smoothstep(.0, .22, s);
  // Lange Dünung und kurzes Gekräusel verziehen das Spiegelbild; zum Horizont hin liegt das Wasser glatt.
  float swell = noise(vec2(w.x * .8 + uTime * .03, w.y * 2.2 - uTime * .13)) - .5;
  float chop = noise(vec2(w.x * 3.4 - uTime * .08, w.y * 11. + uTime * .3)) - .5;
  float lift = (swell + chop * .4) * calm;
  // Unter dem Zeiger laufen Kreise übers Wasser, in der Ferne flacher.
  if (uPointer.y > 0.) {
    vec2 pw = vec2(uPointer.x, 1.) / (uPointer.y + .04);
    float ring = length(w - pw) * (uPointer.y + .04);
    lift += sin(ring * 130. - uTime * 5.) * exp(-ring * 13.) * smoothstep(0., .012, ring) * uPointer.z * .5;
  }
  vec3 col = above(vec2(q.x + lift * .03, -s * (1. + lift * .16) - lift * .008), edge, rise);
  // Flach gesehen spiegelt das Wasser fast alles, steil von oben schluckt es Licht.
  col = col * mix(.9, .5, smoothstep(0., .85, s)) * vec3(.80, .94, 1.) + vec3(.002, .009, .015) * (.4 + .6 * rise);
  col += vec3(.050, .135, .160) * exp(-s * 34.) * (.35 + .65 * rise) * .6;
  // Eisschollen: helle Platten mit dunklen Rinnen dazwischen, in Feldern. Jede hat zum Betrachter hin eine
  // dunkle Bruchkante. Vor dem Spiegelbild des Planeten bleibt das Wasser frei.
  if (s < .06 || length(q) < 1.04) return col;
  vec2 fp = w * vec2(.8, 2.1) + vec2(uTime * .012, 0.);
  float pack = smoothstep(.3, .5, noise(w * vec2(.3, .7) + vec2(uTime * .004, 3.)));
  if (pack == 0.) return col;
  vec2 cell = cells(fp);
  float there = step(.3, cell.y) * pack * smoothstep(.06, .2, s) * smoothstep(1.04, 1.3, length(q));
  if (there > 0. && cell.x > .03) {
    float plate = smoothstep(.07, .10, cell.x);
    float lip = plate * (1. - smoothstep(.07, .10, cells(fp - vec2(0., .09)).x));
    float snow = .7 + .6 * noise(fp * 3.1);
    float glow = exp(-max(length(q) - 1., 0.) * 1.8);
    vec3 ice = vec3(.10, .16, .20) * snow * (.55 + .9 * cell.y);
    ice += vec3(.03, .15, .12) * (.5 + .5 * uEnergy) + rimTint(.3) * glow * .2;
    ice += vec3(.30, .46, .50) * smoothstep(.2, .1, cell.x) * .34;
    ice = mix(ice, vec3(.012, .030, .042), lip * .85);
    col = mix(col, ice * (.2 + .8 * rise), plate * there * .94);
  }
  return col;
}`;

// ───── Graphit: eine gedrehte Metallkugel über einer Karte aus Höhenlinien ─────
// Keine Fäden, keine Sterne: der Raum ist ein Gelände aus Schichten, gezeichnet in feinen Silberlinien. Nah an der
// Kugel legen sie sich als Bahnen um sie, weiter draußen werden sie Landschaft. Lichter laufen die Linien entlang,
// unter dem Zeiger hebt sich ein Hügel. Dieser Himmel wird in voller Auflösung gerechnet (sharp).
const GRAPHITE_SKY = `
// Kaum Farbe: kühles Silber oben, warmes unten.
vec3 rimTint(float angle) {
  vec3 top = vec3(.74, .80, .94), mid = vec3(1.), low = vec3(.94, .88, .80);
  vec3 tint = mix(top, mid, smoothstep(-.75, .12, angle));
  tint = mix(tint, low, smoothstep(.12, .7, angle));
  return mix(tint, uTone, uToneMix * .45);
}

const float LEVELS = 20.;

// Höhe des Geländes in Stufen. Das Gelände wandert und wölbt sich sehr langsam.
float terrain(vec2 q) {
  float h = max(length(q) - 1., 0.);
  vec2 s = q * vec2(.85, 1.1) + vec2(uTime * .004, 0.);
  float n = noise(s * 1.25 + vec2(3.1, 7.7)) * .58 + noise(s * 2.7 + vec2(9.2, 1.3 - uTime * .008)) * .30 + noise(s * 5.9 + vec2(4.4, 8.8 + uTime * .005)) * .12;
  vec2 away = q - uPointer.xy;
  return (h * .95 + (n - .5) * 1.75 * smoothstep(0., .8, h) + .17 * uPointer.z * exp(-dot(away, away) / .018)) * LEVELS;
}

vec3 space(vec2 q) {
  float px = uRes.x / (uBuf.x * uPlanet.z), css = uBuf.x / uRes.x;
  float h = max(length(q) - 1., 0.);
  float f = terrain(q);
  // Die Hardware liefert die Steigung benachbarter Pixel. Nur am Rand der Kugel,
  // wo nicht alle Nachbarn Gelände sind, nehmen wir die Steigung des ersten Rings.
  vec2 grad = vec2(dFdx(f), -dFdy(f)) / px;
  if (h < 3. * px) grad = q * (.95 * LEVELS);
  float steep = max(length(grad), 1e-3);
  float level = floor(f), index = floor(f + .5);
  float rise = smoothstep(0., 1., uIntro);
  float reveal = smoothstep(0., .35, rise * 2.9 - h);

  // Schichten wie aus Papier geschnitten: höhere sind heller, das Licht fällt von rechts oben. Jede Kante wirft
  // einen schmalen Schatten auf die Schicht darunter; Kanten, die zum Licht stehen, fangen es.
  float tone = mix(.012, .105, smoothstep(-10., 44., level)) * (.8 + .4 * hash21(vec2(level, 2.)));
  float toward = dot(grad, vec2(.8, -.6)) * .016;
  float shade = toward > 0. ? clamp((f + toward - level - 1.) / toward, 0., 1.) : 0.;
  float catchLight = toward < 0. ? clamp((level - f - toward) / -toward, 0., 1.) : 0.;
  vec2 glowAt = (q - vec2(1.2, .05)) * vec2(.75, 1.05);
  vec3 col = vec3(.92, .95, 1.06) * tone * (1. - .8 * shade * shade) * (.6 + .9 * exp(-dot(glowAt, glowAt) * .9));
  col += vec3(.085, .088, .096) * catchLight * catchLight;

  // Die Linien selbst: jede fünfte kräftiger.
  float major = step(mod(index, 5.), .5);
  float dist = abs(f - index) / steep / px;
  float halfWidth = (.42 + .34 * major) * css;
  float line = smoothstep(halfWidth + .6, halfWidth - .4, dist);
  // Ein Lichtband zieht langsam über die Karte, eine Startwelle läuft von der Kugel aus nach außen.
  float lag = q.x * .8 + q.y * .35 - mod(uTime * .07, 6.) + 1.2;
  float sweep = exp(-lag * lag * 2.6);
  float wave = uPulse.y * exp(-pow((h - uPulse.x * 1.3) / .11, 2.));
  vec3 silver = mix(vec3(.80, .85, .96), vec3(.97, .93, .86), smoothstep(-.7, .8, q.y));
  silver = mix(silver, uTone, uToneMix * .5);
  col += silver * line * (.20 + .40 * major) * (1. + sweep * 1.3 + wave * 3.) * (.85 + .3 * uEnergy);
  col += silver * wave * .03;
  col += silver * major * exp(-dist * .34 / css) * (.055 + .08 * sweep);

  // Lichter laufen die Linien entlang, jedes mit kurzem Schweif; je mehr läuft, desto mehr Linien tragen eines.
  float seed = hash21(vec2(index, 3.));
  float lap = fract(atan(q.y, q.x) * (.9 + h * .5) + seed * 7. + uTime * (.012 + .02 * seed) * (seed > .5 ? 1. : -1.));
  float runner = smoothstep(0., .003, lap) * exp(-lap * 70.) * step(hash21(vec2(index, 8.)), .25 + .6 * uEnergy);
  col += mix(silver, vec3(1.), .6) * runner * (exp(-dist * dist / (2.5 * css * css)) * 1.3 + exp(-dist * dist / (40. * css * css)) * .16 * exp(-lap * 300.));

  // Messpunkte in einem feinen Raster.
  vec2 node = abs(fract(q * 8. + .5) - .5) / 8.;
  col += silver * smoothstep(css * .8 + .5, css * .8 - .5, length(node) / px) * .13;
  return col * reveal;
}

vec3 planet(vec2 q, float z, vec3 tint, float lit) {
  vec3 n = vec3(q, z);
  float d = length(q), ang = atan(q.y, q.x);
  // Auf der Drehbank gedreht: feine, ungleich breite Rillen laufen um die Achse. Sie ist zum Betrachter
  // geneigt, so liegen die Rillen als Ellipsen auf der Kugel. Wo sie zu dicht werden, glätten sie sich.
  float lat = (n.y * .878 - n.z * .479) * 120.;
  float grooves = noise(vec2(lat, .5)) * .6 + noise(vec2(lat * .31, 3.5)) * .4;
  grooves = mix(.5, grooves, smoothstep(1.2, .4, fwidth(lat)));
  // Gebürstetes Metall glänzt quer zu seinen Rillen: ein Lichtstreif zur Sonne hin, der langsam wandert.
  float aim = .04 + .16 * sin(uTime * .09);
  float streak = exp(-(ang - aim) * (ang - aim) * 17.6) * pow(d, 7.);
  float amb = .22 + .78 * smoothstep(-1., 1., q.x);
  vec3 col = vec3(.010, .010, .012);
  col += vec3(.026, .027, .031) * (.5 + grooves) * amb * (.35 + .65 * z);
  float diffuse = max(dot(n, SUN), 0.);
  col += tint * diffuse * (.35 + .9 * grooves) * 1.25 * lit;
  col += mix(tint, vec3(1.), .5) * streak * (.25 + .75 * grooves) * .55 * lit;
  col += tint * pow(1. - z, 5.) * .7 * lit;
  col += vec3(1.) * pow(1. - z, 22.) * .95 * lit;
  return col;
}

vec3 outer(vec2 q, float d, vec3 tint, float lit, float rise) {
  float h = max(d - 1., 0.);
  // Kein Dunst: eine harte, helle Kante und nur wenig Schein.
  vec3 col = tint * lit * (exp(-h * 95.) * .95 + exp(-h * 22.) * .20 + exp(-h * 4.) * .05);
  vec2 source = q - vec2(1.03, .07);
  col += tint * exp(-source.x * source.x * 30. - source.y * source.y * 6.) * .16 * lit;
  return col;
}`;

// ───── Brandung: eine Küste bei Nacht, von oben gesehen ─────
// Kein Planet und eine eigene Szene: der Kreis ist Land, draußen liegt das Meer. Die Küste folgt dem Kreis nur
// ungefähr, mit Landzunge, Bucht und Kap; launcher.js reiht die Projekte weiter am Kreis auf. An Land stehen Wald
// aus einzelnen Kronen, Lichtungen, Palmen am Strand und Dünengras, auf der Landzunge ein Leuchtturm über einem
// Dorf. Im Meer sieht man nah am Ufer auf den Grund (Lagune, Riff, Sandbank); Wellen rollen heran, brechen und
// lassen ein Netz aus Schaum zurück, das leuchtet (Meeresleuchten). Startwelle, Aktivität und Zeiger liest
// dieser Himmel selbst; er wird in voller Auflösung gerechnet (sharp).
const BAY_SKY = `
#define SCENE
// Licht der Brandung: oben tiefes Blau, in der Mitte fast weißes Cyan, unten Türkis.
vec3 rimTint(float angle) {
  vec3 top = vec3(.26, .42, 1.), mid = vec3(.60, .96, 1.), low = vec3(.16, .80, 1.);
  vec3 tint = mix(top, mid, smoothstep(-.75, .12, angle));
  tint = mix(tint, low, smoothstep(.12, .7, angle));
  return mix(tint, uTone, uToneMix * .45);
}

// Die Küstenlinie: wie weit das Land in Richtung angle reicht (1 ist der Kreis). Im Norden schiebt sich eine
// Landzunge ins Meer, in der Mitte weicht eine Bucht zurück, im Süden steht ein Kap.
const float CAPE = -.62;
float coast(float angle) {
  float r = 1. + .15 * (fbm(vec2(angle * 1.9 + 2., 1.7)) - .5);
  r -= .075 * exp(-pow((angle - .24) / .30, 2.));
  r += .06 * exp(-pow((angle - .95) / .13, 2.));
  r = mix(r, 1.105, exp(-pow((angle - CAPE) / .105, 2.)));
  return r + .016 * (noise(vec2(angle * 13., 3.)) - .5) + .007 * (noise(vec2(angle * 37., 5.)) - .5);
}

// Der Leuchtturm steht vorn auf der Landzunge. Sein Lichtkegel streicht langsam über Land und Wasser;
// startet etwas, blitzt er auf.
const vec2 LAMP = vec2(.8692, -.6206);
vec3 beam(vec2 q) {
  vec2 rel = q - LAMP;
  float r = length(rel);
  vec2 aim = vec2(cos(uTime * .24), sin(uTime * .24));
  float alignment = max(dot(rel, aim) / max(.0001, r), 0.);
  float cone = pow(alignment, 150.) * .22 + pow(alignment, 1200.) * .14;
  return vec3(1., .84, .55) * (cone * exp(-r * .95) * smoothstep(0., .05, r) + exp(-r * 25.) * .43) * (1. + 2.5 * uPulse.y);
}

// Wann die nächste Welle ankommt: überall im gleichen Takt, entlang der Küste versetzt.
float arrival(float angle) { return uTime * .3 + noise(vec2(angle * 6., uTime * .03)) * 1.1; }

// Felsen in der Brandung, verstreut in einem Streifen vor der Küste (h: Abstand zur Küste); 1 ist ihr Rand.
float rocks(float h, float angle) {
  if (h < -.02 || h > .14) return 9.;
  vec2 p = vec2(angle, h) * 17., i = floor(p), f = fract(p);
  float best = 9.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y)), c = i + o;
    if (c.y < 0. || c.y > 1.5 || hash21(c + 31.7) < .78) continue;
    vec2 rel = (f - o - .25 - .5 * vec2(hash21(c), hash21(c + 17.3))) / (.15 + .2 * hash21(c + 9.1));
    if (dot(rel, rel) > 9.) continue;
    float shape = (noise(rel * 1.6 + c * 7.) - .5) * .9 + (noise(rel * 4.5 + c * 3.) - .5) * .3;
    best = min(best, length(rel * vec2(1., 1.25)) + shape);
  }
  return best;
}

// Brandung: Wellen laufen auf die Küste zu, brechen und laufen als Schaum aus; das Meer leuchtet, wo es
// aufgewühlt wird. h ist der Abstand zur Küste in Planetenradien.
vec3 surf(vec2 q, float h, float angle, vec3 tint, float lit) {
  float hh = max(h, 0.);
  float foam = 0.;
  // Schaum gibt es nur nah am Ufer; weiter draußen bleibt allein der Schein (und der Shader spart sich das Rauschen).
  if (hh < .24) {
    float phase = h * 20. + arrival(angle);
    float wave = floor(phase), u = fract(phase);
    // Jede Welle bricht an anderen Stellen und reißt dazwischen ab, und erst nah am Ufer. Vorn eine scharfe
    // Kante, dahinter zieht der Schaum seewärts aus.
    float broken = smoothstep(.22, .62, noise(vec2(angle * 16. + wave * 17.3, wave * 2.1)));
    float crest = (exp(-u * 16.) * .9 + exp(-u * 4.) * .35 + exp(-(1. - u) * 60.) * .3) * broken * smoothstep(.17, .05, hh);
    // Weißwasser: dicht am Ufer bleibt der Schaum liegen und zerfällt in Flocken.
    float white = exp(-hh * 48.) * (.4 + .6 * noise(vec2(angle * 70., hh * 260. + uTime * .5)));
    float flecks = smoothstep(.3, .75, fbm(q * 52. + vec2(uTime * .02, -uTime * .015)));
    // Schaumnetz: hinter jeder gebrochenen Welle bleibt ein Geflecht aus Schaum liegen, treibt und zerfällt.
    vec2 drift = vec2(noise(q * 21. + uTime * .06), noise(q * 21. + 4.3 - uTime * .05)) + vec2(noise(q * 55. + 1.7), noise(q * 55. + 8.2)) * .45;
    float web = cells(vec2(angle * 24., hh * 58.) + drift * 1.5).x;
    float lace = smoothstep(.07 + .16 * noise(q * 33. + 2.), .01, web) * smoothstep(.3, .62, noise(q * 17. + drift * .6 - uTime * .02));
    float left = exp(-u * 2.4) * broken * smoothstep(.21, .04, hh) + exp(-hh * 22.) * .55;
    foam = (crest + white * .75) * (.18 + 1.25 * flecks) + lace * left * (.35 + .5 * flecks);
  }
  vec3 glow = mix(tint, vec3(.85, 1., 1.), .35) * (.7 + .7 * uEnergy);
  vec3 col = glow * foam * (.16 + 1.4 * lit);
  // Das flache Wasser leuchtet nach: der Schein, den bei den Planeten die Lufthülle gibt.
  col += tint * lit * (exp(-hh * 80.) * .22 + exp(-hh * 15.) * .14 + exp(-hh * 3.4) * .06);
  // Startwelle: ein Lichtstoß läuft von der Mitte aus die Küste entlang, nach oben und nach unten.
  float run = abs(angle - .04) - uPulse.x * 1.15;
  col += mix(tint, vec3(1.), .4) * exp(-run * run * 26.) * uPulse.y * (exp(-hh * 40.) * .8 + foam) * (.4 + lit);
  return col;
}

// Das Meer. Nah am Ufer sieht man auf den Grund: heller Sand, dunkle Riffe, davor eine Sandbank. Draußen rollen
// Wellen von rechts heran und biegen sich zur Küste hin; ihre Rückseiten spiegeln den Mond (rechts oben).
vec3 sea(vec2 q, float h, float angle, vec3 tint, float lit, float rise) {
  float hh = max(h, 0.);
  vec2 warp = vec2(fbm(q * .6 + vec2(uTime * .008, 0.)), fbm(q * .6 + vec2(3.3, 8.1 - uTime * .006)));
  vec2 mr = (q - vec2(1.85, -.85)) * vec2(.6, .9);
  float moon = exp(-dot(mr, mr) * .8);
  // Der Grund scheint durch, solange das Wasser flach ist.
  float clear = exp(-hh * 5.5);
  vec3 col = mix(vec3(.012, .042, .076), vec3(.007, .022, .050), smoothstep(.3, 1.5, hh) * (1. - moon));
  // Draußen liegen Untiefen: dort wird das Wasser wieder türkis, und Riffe zeichnen sich ab.
  float shoal = smoothstep(.56, .76, fbm(q * 1.5 + vec2(9., 4.))) * smoothstep(.2, .5, hh);
  // Den Grund braucht es nur, wo man ihn sieht: im flachen Wasser und über den Untiefen.
  if (clear > .012 || shoal > 0.) {
    float bed = fbm(q * 6.5 + vec2(3., 1.));
    float reef = smoothstep(.50, .64, bed) * smoothstep(.012, .06, hh) * (.75 + .25 * smoothstep(.3, .1, hh));
    float bar = exp(-pow((hh - .09 - (warp.x - .5) * .07) / .024, 2.)) * (1. - reef);
    vec3 lagoon = mix(vec3(.019, .29, .26), vec3(.010, .058, .085), reef * .9) * (.72 + .56 * bed) + vec3(.045, .165, .125) * bar;
    col = mix(col, lagoon, max(clear, shoal * (.42 + .3 * bed)));
  }
  col += vec3(.025, .055, .085) * moon;
  // Plankton in Schwaden; es glimmt stärker, je mehr läuft.
  float bloom = smoothstep(.5, .88, fbm(q * 1.15 + warp * 1.7 + vec2(2., 5.)));
  col += vec3(.010, .16, .19) * bloom * bloom * (.68 + .5 * uEnergy);
  // Die Wellen. ph wächst mit der Zeit: jeder Kamm wandert zur Küste.
  float w = mix(q.x * .95 - q.y * .3, hh + 1., exp(-hh * 1.4)) + (warp.y - .5) * .35;
  float ph = w * 34. + uTime * .8 + (noise(q * 1.8) - .5) * 3.6 + (noise(q * 5.3 + 3.) - .5) * 1.1;
  float s = .5 + .5 * sin(ph), slope = cos(ph);
  float index = floor(ph / 6.2832 + .75);
  // Wellen laufen in Gruppen: längs eines Kamms wächst und schwindet seine Höhe.
  float size = smoothstep(.12, .7, noise(q * vec2(1.5, 2.6) + vec2(index * 3.7, uTime * .02)));
  float amp = size * smoothstep(.04, .2, hh) * (.34 + .66 * smoothstep(1.3, .2, hh));
  col *= 1. - .34 * max(slope, 0.) * (1. - s) * amp;
  // Das Gekräusel zeigt sich nur auf den Rückseiten der Wellen.
  float back = max(-slope, 0.) * s * amp;
  if (back > .004) col += vec3(.07, .15, .20) * back * (.55 + 1.5 * moon) * (.7 + .6 * fbm(q * vec2(18., 28.) + warp * 5. + vec2(uTime * .08, 0.)));
  col += vec3(.16, .28, .34) * pow(s, 26.) * amp * (.3 + 1.3 * moon);
  // Schaumkronen: wo eine Welle hoch genug wird, bricht ihr Kamm in Flocken, die hinter ihr zurückbleiben.
  float cap = pow(s, 5.) * amp * smoothstep(.5, .8, size);
  if (cap > .004) cap *= smoothstep(.5, .85, noise(q * vec2(7., 11.) + index * 5.1));
  if (cap > .004) col += vec3(.38, .55, .62) * cap * smoothstep(.38, .72, fbm(q * 44. + vec2(uTime * .03, 0.))) * (.5 + .9 * moon);
  // Mondlicht glitzert auf dem bewegten Wasser, am dichtesten unter dem Mond.
  float sheen = .008 + .9 * moon * moon;
  if (sheen > .02) {
    float glitter = pow(noise(q * 170. + vec2(uTime * .3, -uTime * .22)), 14.) * pow(noise(q * 61. - vec2(uTime * .11, 0.)), 3.) * 8.;
    col += vec3(.80, .93, 1.) * glitter * sheen * (.2 + .8 * max(-slope, 0.) * amp);
  }
  col *= .15 + .85 * rise;

  col += surf(q, h, angle, tint, lit);
  // Felsen: ihre Kuppen fangen Mondlicht von rechts oben, nasse Kanten glänzen; um sie schäumt und leuchtet das Wasser.
  float rock = rocks(h, angle);
  if (rock < 3.) {
    float ring = (rock - 1.) * 2.4;
    float churn = .15 + 1.3 * smoothstep(.35, .75, fbm(q * 70. + vec2(uTime * .05, 0.)));
    float wash = exp(-ring * ring) + exp(-max(rock - 1., 0.) * 2.2) * .25;
    col += mix(tint, vec3(.85, 1., 1.), .35) * wash * smoothstep(.97, 1.04, rock) * churn * (.15 + .9 * lit) * (.6 + .7 * uEnergy);
    float lifted = rocks(h + .004, angle - .003);
    float grain = smoothstep(.25, .9, noise(q * 300.) * .6 + noise(q * 90.) * .4);
    vec3 stone = vec3(.014, .016, .019) * (.6 + .8 * grain) + vec3(.07, .075, .085) * clamp((lifted - rock) * 4., 0., 1.) * (.5 + grain);
    stone += vec3(.03, .06, .08) * smoothstep(.75, .97, rock);
    col = mix(col, stone * (.2 + .8 * rise), smoothstep(1., .93, rock));
  }
  // In der Mitte der Bucht leuchtet das Wasser am hellsten.
  vec2 source = q - vec2(1.02, .14);
  col += mix(tint, vec3(1.), .3) * exp(-source.x * source.x * 14. - source.y * source.y * 3.) * .2 * lit;
  // Ein Fischerboot liegt draußen vor Anker und schwojt langsam; seine Laterne spiegelt sich im Wasser.
  vec2 at = q - vec2(1.60, .46) - vec2(sin(uTime * .05), cos(uTime * .037)) * .02;
  if (dot(at, at) < .008) {
    float yaw = .5 + .35 * sin(uTime * .031), yc = cos(yaw), ys = sin(yaw);
    vec2 bq = vec2(yc * at.x + ys * at.y, yc * at.y - ys * at.x) / vec2(.021, .0072);
    float hull = smoothstep(1., .78, abs(bq.y) / max(1. - bq.x * bq.x, 1e-3)) * step(abs(bq.x), 1.);
    col = mix(col, (vec3(.020, .019, .018) + vec3(.050, .044, .036) * smoothstep(.75, .2, abs(bq.y))) * rise, hull);
    vec2 lantern = bq - vec2(.35, 0.);
    col += vec3(1., .66, .30) * (exp(-dot(lantern, lantern) * 18.) * 1.5 + exp(-dot(at, at) * 1800.) * .27) * rise;
  }
  col += beam(q) * rise;
  // Unter dem Zeiger laufen Kreise übers Wasser.
  float touch = length(q - uPointer.xy);
  float rings = pow(max(sin(touch * 150. - uTime * 4.), 0.), 6.) * exp(-touch * 11.) * smoothstep(.0, .015, touch);
  col += mix(tint, vec3(.8, .95, 1.), .5) * rings * uPointer.z * .22;
  return col;
}

// Bäume von oben: der nächste Stamm im Raster. xy zeigt vom Bildpunkt zu ihm, z ist der Abstand, w eine Zufallszahl je Baum.
vec4 trees(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec4 best = vec4(0., 0., 9., 0.);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y)), c = i + o;
    vec2 r = o + .2 + .6 * vec2(hash21(c), hash21(c + 17.3)) - f;
    float d = dot(r, r);
    if (d < best.z) best = vec4(r, d, hash21(c + 5.7));
  }
  best.z = sqrt(best.z);
  return best;
}

// Eine Krone als Kuppel im Mondlicht (von rechts oben): x ist ihr Licht, y ihre Deckung.
vec2 dome(vec4 tree, float size) {
  float r = tree.z / size;
  if (r >= 1.) return vec2(0.);
  vec3 n = vec3(-tree.xy / size, sqrt(1. - r * r));
  return vec2(.16 + .84 * max(dot(n, vec3(.52, -.48, .70)), 0.), smoothstep(1., .82, r));
}

// Das Land von oben. b ist der Abstand zur Küste landeinwärts.
vec3 land(vec2 q, float b, float angle, vec3 tint, float lit, float rise) {
  float amb = .42 + .58 * smoothstep(-1., 1.1, q.x);
  float a = arrival(angle), cycle = fract(a);
  // Nach jeder Welle läuft ein dünner Wasserfilm den Strand hinauf und zieht sich zurück; an seiner Kante Schaum.
  float runup = .014 * smoothstep(0., .2, cycle) * smoothstep(1., .35, cycle) * (.55 + .45 * noise(vec2(angle * 26., floor(a) * 3.1)));
  float film = smoothstep(runup + .0012, runup - .0012, b);
  float lag = (b - runup) / .0024;
  float front = exp(-lag * lag) * smoothstep(0., .003, runup) * (1. - cycle * .7);
  // Sand: trocken silbrig im Mondlicht, zum Wasser hin nass und dunkel, mit Rippeln.
  float ripples = noise(vec2(angle * 150., b * 55.)) * .5 + noise(q * 210.) * .5;
  float wet = smoothstep(.026, .008, b);
  vec3 sand = mix(vec3(.215, .205, .185), vec3(.045, .06, .075), wet) * (.7 + .5 * ripples) * amb;
  sand += tint * lit * exp(-b * 34.) * (.08 + .2 * wet);
  vec3 glow = mix(tint, vec3(.85, 1., 1.), .3) * (.55 + .7 * uEnergy);
  sand = mix(sand, vec3(.012, .05, .066) + tint * lit * .16, film * .85);
  sand += glow * front * (.12 + lit);
  // Der Strand ist mal breit, mal schmal; wo er schmal wird, tritt Fels hervor.
  float width = .030 + .070 * smoothstep(.28, .75, fbm(vec2(angle * 5., 4.2)));
  float rocky = smoothstep(.044, .032, width) * smoothstep(.3, .6, noise(q * 70.) + wet * .4);
  sand = mix(sand, (vec3(.016, .018, .02) + vec3(.05, .052, .056) * smoothstep(.4, .9, noise(q * 240.))) * amb, rocky * (1. - film));

  // Hinter dem Strand Dünen: Sandrücken, auf denen Gras in Büscheln steht, landeinwärts immer dichter.
  float inland = b - width;
  float dune = smoothstep(-.006, .006, inland);
  float ridges = noise(vec2(angle * 60. + b * 40., b * 120.));
  float tufts = smoothstep(.62 - .34 * smoothstep(0., .05, inland), .8, noise(q * 250.) * .65 + noise(q * 95.) * .35);
  vec3 dunes = vec3(.150, .145, .120) * (.6 + .6 * ridges) * amb;
  dunes = mix(dunes, vec3(.040, .070, .038) * (.6 + .8 * noise(q * 400.)) * amb, tufts);
  vec3 col = mix(sand, dunes, dune);

  // Wald aus einzelnen Kronen: unten Unterholz, darüber große Bäume, dazwischen fällt Schatten. Auf Lichtungen
  // wächst Gras. Das Land ist hügelig: Hänge zum Mond hin liegen im Licht.
  float wooded = smoothstep(.040, .070, inland + (noise(q * 31.) - .5) * .03);
  if (wooded > 0.) {
    float hills = fbm(q * 2.6 + 7.);
    float slope = clamp((hills - fbm(q * 2.6 + 7. + vec2(.06, -.05))) * 13., -1., 1.);
    float relief = .68 + .6 * slope;
    float glade = smoothstep(.40, .30, fbm(q * 3.4 + 5.)) * smoothstep(.08, .14, inland);
    vec3 ground = vec3(.050, .092, .050) * (.65 + .7 * noise(q * 140.)) * (.8 + .4 * noise(q * 23.)) * amb * relief;
    // Wo Lichtung ist, steht kein Baum: dort entfällt die Suche nach Kronen.
    if (glade < 1.) {
      vec4 low = trees(q * 104. + 3.), high = trees(q * 56.);
      vec2 shrub = dome(low, .36 + .22 * low.w), crown = dome(high, .40 + .30 * high.w);
      float leaves = .75 + .5 * noise(q * 420.);
      vec3 forest = vec3(.006, .017, .015);
      forest = mix(forest, mix(vec3(.018, .066, .046), vec3(.042, .120, .062), low.w) * shrub.x * amb, shrub.y);
      vec3 leaf = mix(vec3(.028, .100, .066), vec3(.080, .200, .088), high.w);
      leaf = mix(leaf, vec3(.105, .170, .060), step(.86, fract(high.w * 7.3)) * .7);
      forest = mix(forest, leaf * crown.x * leaves * amb, crown.y * step(.14, high.w));
      forest *= relief;
      forest += vec3(.020, .044, .034) * smoothstep(.55, .8, hills) * amb * crown.y;
      ground = mix(forest, ground, glade);
    }
    col = mix(col, ground, wooded);
  }

  // Palmen säumen den Strand: Kronen aus Wedeln, jede wirft ihren Schatten nach links unten in den Sand.
  float fringe = smoothstep(-.016, -.004, inland) * smoothstep(.075, .045, inland);
  if (fringe > 0.) {
    vec2 pp = q * 44. + 11.;
    vec4 shade = trees(pp + vec2(.16, -.14));
    float shadow = smoothstep(.36, .22, shade.z) * step(.42, shade.w);
    col *= 1. - .6 * shadow * fringe;
    vec4 palm = trees(pp);
    float fronds = pow(abs(cos(atan(palm.y, palm.x) * 3.5 + palm.w * 20.)), .7);
    float r = palm.z / (.40 * (.42 + .58 * fronds));
    float crownAt = smoothstep(1., .7, r) * step(.42, palm.w) * fringe;
    vec3 green = mix(vec3(.030, .090, .050), vec3(.100, .220, .085), fronds * (1. - .6 * r)) * (.7 + .5 * max(dot(normalize(vec3(-palm.xy, .3)), vec3(.52, -.48, .70)), 0.));
    col = mix(col, green * amb, crownAt);
  }
  col += tint * lit * exp(-b * 16.) * .05;

  // Der Leuchtturm von oben: ein heller Punkt mit warmem Hof; dahinter die Fenster eines Dorfs.
  vec2 rel = q - LAMP;
  col = mix(col, vec3(.55, .56, .54) * amb, smoothstep(.0075, .0055, length(rel)));
  col += beam(q) * rise * .7 + vec3(1., .92, .74) * exp(-dot(rel, rel) * 90000.) * 1.6 * rise;
  const vec2 homes[7] = vec2[7](vec2(-.044, .020), vec2(-.078, .047), vec2(-.031, .073), vec2(-.105, .023), vec2(-.065, .105), vec2(-.132, .086), vec2(-.053, .143));
  if (dot(rel, rel) < .05) for (int i = 0; i < 7; i++) {
    vec2 home = rel - homes[i];
    float flicker = .75 + .25 * sin(uTime * (.4 + float(i) * .13) + float(i) * 2.4);
    col += vec3(1., .62, .26) * (exp(-dot(home, home) * 60000.) * 1.1 + exp(-dot(home, home) * 3500.) * .10) * flicker * (.45 + .55 * hash21(homes[i] * 91.)) * rise;
  }
  return col;
}

vec3 scene(vec2 q, float edge, float rise) {
  float d = length(q), angle = atan(q.y, q.x);
  vec3 tint = rimTint(angle);
  // Beim Öffnen geht das Licht in der Mitte auf und läuft die Küste entlang.
  float lit = smoothstep(1.95, .45, abs(angle - .04)) * smoothstep(0., .9, rise * 2.6 - abs(angle) * .9) * (.25 + .75 * rise);
  float h = d - coast(angle);
  vec3 col = vec3(0.);
  if (h > -edge) col = sea(q, h, angle, tint, lit, rise);
  if (h < edge) col = mix(col, land(q, -h, angle, tint, lit, rise) * (.2 + .8 * rise), smoothstep(edge, -edge, h));
  return col;
}`;

// Nur zum Vergrößern nötig.
const BLIT_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSky;
uniform vec2 uSize;
uniform float uTime;
out vec4 outColor;
${FINISH}
void main() {
  outColor = vec4(finishSky(texture(uSky, gl_FragCoord.xy / uSize).rgb), 1.);
}`;

const STAR_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 aStar;
layout(location=1) in float aWarmth;
uniform vec2 uRes, uShift;
uniform vec3 uPlanet, uCool, uWarm, uHide;
uniform float uTime, uUnit, uDpr, uIntro, uGain;
out vec3 vColor;
out float vBig;
void main() {
  float x = fract(aStar.x - uTime * .0004);
  vec2 p = vec2(x * uUnit, uPlanet.y + (aStar.y - .5) * uUnit) + uShift * .22;
  vec2 q = (p - uPlanet.xy - uShift) / uPlanet.z;
  float d = length(q);
  float twinkle = .68 + .32 * sin(uTime * (.5 + aStar.w * 2.6) + aStar.w * 47.);
  float edge = smoothstep(0., .01, x) * smoothstep(1., .99, x);
  float appear = smoothstep(0., 1., uIntro * 1.6 - aStar.w * .6);
  vec3 tone = mix(uCool, uWarm, aWarmth);
  vColor = mix(vec3(1.), tone, .75) * twinkle * smoothstep(1.004, 1.03, d) * step(uHide.z, length(q - uHide.xy)) * edge * appear * uGain * min(1.5, aStar.z * 1.1);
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

// Die Welten. Orbit hat Lichtfäden (strands); die anderen zeichnen alles im Himmel.
// sharp: der Himmel wird in voller Auflösung gerechnet (feine Linien, Ringe, Baumkronen), pixels begrenzt dann seine Größe.
// stars: Ausschnitt aus den Sternen (die ersten 16 sind die großen), ihre Farben und was sie verdeckt (hide:
// Ort und Radius in Planetenradien). Ohne stars rechnet der Himmel seine Sterne selbst oder hat keine.
const WORLDS = {
  orbit: { sky: ORBIT_SKY, strands: true, stars: { first: 0, count: 2600, cool: [.72, .80, 1], warm: [1, .82, .62], gain: 1 } },
  dunes: { sky: DUNES_SKY, sharp: true, pixels: 4.2e6, stars: { first: 0, count: 1500, cool: [1, .86, .74], warm: [1, .70, .50], gain: .8, hide: [1.650, -.460, .031] } },
  sea: { sky: SEA_SKY },
  graphite: { sky: GRAPHITE_SKY, sharp: true, pixels: 6e6 },
  bay: { sky: BAY_SKY, sharp: true, pixels: 4.2e6 },
  peaks: { sky: PEAKS_SKY },
  neon: { sky: NEON_SKY },
  jade: { sky: JADE_SKY }
};

export function knownWorld(name) {
  return typeof name === "string" && Object.hasOwn(WORLDS, name) ? name : "orbit";
}

function hexColor(value) {
  const hex = /^#?([0-9a-f]{6})$/i.exec(String(value).trim())?.[1];
  if (!hex) return null;
  const number = parseInt(hex, 16);
  return [(number >> 16) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255];
}

// Nur auf den Bahnen bleibt der Himmel nach einer Eingabe länger wach. Nach fünf Sekunden
// schaltet er einen Gang zurück. Hinter Listen und Diffs wecken ihn nur Szenenwechsel und Starts.
const PACE = { lively: 1000 / 60, calm: 1000 / 30, resting: 1000 / 12 };
const AWAKE = { input: 20000, calm: 5000, event: 4000, blurred: 1000 };
const BUDGET = 12;

// Qualitätsstufen: Auflösung des Himmels je CSS-Pixel, Anteil der Fäden, weicher Schein ja/nein.
const TIERS = [{ sky: 1, strands: 1, halo: true }, { sky: .7, strands: .7, halo: true }, { sky: .5, strands: .45, halo: false }];

export function createScene(canvas, { calm = false, world = "orbit" } = {}) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "default" });
  if (!gl) return null;

  let resources = null;
  let frame = 0;
  let delay = 0;
  let last = 0;
  let time = 52;
  let introStart = -100;
  let tier = 0;
  let probed = 0;
  let heavy = 0;
  let late = 0;
  let awakeUntil = 0;
  let calmUntil = 0;
  let livelyUntil = 0;
  let running = false;
  let current = knownWorld(world);
  let switching = 0;
  let size = { width: 0, height: 0, dpr: 1 };
  let geometry = planetGeometry();
  const stars = starData();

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
    const blit = program(QUAD_VERTEX, BLIT_FRAGMENT);
    const star = program(STAR_VERTEX, STAR_FRAGMENT);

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
    gl.bindVertexArray(null);

    // Band: je Stützpunkt zwei Ecken (links, rechts), als Dreiecksstreifen.
    const ribbon = new Float32Array((SEGMENTS + 1) * 4);
    for (let i = 0; i <= SEGMENTS; i += 1) ribbon.set([i / SEGMENTS, -1, i / SEGMENTS, 1], i * 4);
    const ribbonBuffer = buffer(ribbon);

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    const target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.blendFunc(gl.ONE, gl.ONE);
    const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    return { blit, star, quad, starArray, ribbonBuffer, texture, target, timer, query: null, skyWidth: 0, skyHeight: 0, worlds: {} };
  }

  // Programme und Fäden einer Welt entstehen erst, wenn sie zum ersten Mal gebraucht wird.
  function gpuWorld(name) {
    const cached = resources.worlds[name];
    if (cached) return cached;
    const world = WORLDS[name];
    const gpu = { sky: program(QUAD_VERTEX, skyFragment(world.sky)), count: 0 };
    // Nur der Orbit hat Fäden; die anderen Welten zeichnen alles im Himmel.
    if (!world.strands) {
      resources.worlds[name] = gpu;
      return gpu;
    }
    gpu.strand = program(STRAND_VERTEX, STRAND_FRAGMENT);
    const strands = strandData();
    const strandBuffer = buffer(strands);
    const instanced = () => {
      const array = gl.createVertexArray();
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, strandBuffer);
      for (let slot = 1; slot <= 3; slot += 1) {
        gl.enableVertexAttribArray(slot);
        gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, 48, (slot - 1) * 16);
        gl.vertexAttribDivisor(slot, 1);
      }
      return array;
    };
    gpu.ribbonArray = instanced();
    gl.bindBuffer(gl.ARRAY_BUFFER, resources.ribbonBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gpu.sparkArray = instanced();
    gl.bindVertexArray(null);
    gpu.count = strands.length / 12;
    resources.worlds[name] = gpu;
    return gpu;
  }

  function resize() {
    // Auch der letzte Durchgang (Körnung, Sterne, Fäden) hat ein Pixelbudget.
    const orbit = place === "orbit";
    const pixels = orbit ? 4.2e6 : 2.1e6;
    const dpr = Math.min(orbit ? 2 : 1, devicePixelRatio || 1, Math.sqrt(pixels / (innerWidth * innerHeight)));
    size = {
      width: innerWidth, height: innerHeight, dpr,
      outputWidth: Math.max(1, Math.round(innerWidth * dpr)), outputHeight: Math.max(1, Math.round(innerHeight * dpr))
    };
    geometry = planetGeometry(size.width, size.height);
    slide.target = placeShift();
    mood.dimTarget = restDim();
    sizeSky();
  }

  // Größe des Puffers, in den der Himmel gerechnet wird.
  function sizeSky() {
    if (!resources) return;
    // Der Himmel ist meist weich: ein Pufferpixel je CSS-Pixel genügt, auf sehr großen Fenstern weniger.
    // Welten mit feinen Linien (sharp) rechnen ihn in Gerätepixeln, bis zu ihrer eigenen Obergrenze. Hinter den
    // Glasflächen von Station und Git-Zentrale ist er abgedunkelt und großteils verdeckt: dort genügt wieder der weiche.
    const world = WORLDS[current];
    const fine = world.sharp && place === "orbit" ? size.dpr : 1;
    const limit = place === "orbit" ? (world.pixels ?? 2.6e6) : 1.35e6;
    const scale = Math.min(size.dpr, fine, Math.sqrt(limit / (size.width * size.height))) * TIERS[calm ? 0 : tier].sky;
    const width = Math.max(1, Math.round(size.width * scale)), height = Math.max(1, Math.round(size.height * scale));
    const direct = width === size.outputWidth && height === size.outputHeight;
    if (width === resources.skyWidth && height === resources.skyHeight && direct === resources.direct) return;
    resources.skyWidth = width;
    resources.skyHeight = height;
    resources.direct = direct;
    if (direct) return;
    gl.bindTexture(gl.TEXTURE_2D, resources.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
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
    const world = WORLDS[current];
    const gpu = gpuWorld(current);
    const { sky, strand } = gpu;
    const { blit, star, skyWidth, skyHeight, direct } = resources;
    const { width, height, dpr, outputWidth, outputHeight } = size;
    // Eine Größenänderung löscht den Canvas. Bis zum nächsten Bild den alten Inhalt behalten.
    if (canvas.width !== outputWidth) canvas.width = outputWidth;
    if (canvas.height !== outputHeight) canvas.height = outputHeight;
    const planet = [geometry.cx + slide.x, geometry.cy, geometry.r];
    const intro = calm ? 1 : Math.min(1, Math.max(0, (time - introStart) / 2.8));
    const age = time - pulse.start;
    const wave = pulse.strength * Math.max(0, 1 - age / 1.6);
    const px = (pointer.x - planet[0]) / geometry.r;
    const py = (pointer.y - geometry.cy) / geometry.r;
    const common = (uniforms) => {
      gl.uniform2f(uniforms.uRes, width, height);
      gl.uniform2f(uniforms.uShift, shift.x, shift.y);
      gl.uniform3fv(uniforms.uPlanet, planet);
      gl.uniform1f(uniforms.uTime, time);
      gl.uniform1f(uniforms.uIntro, intro);
    };

    gl.disable(gl.BLEND);
    gl.bindVertexArray(resources.quad);
    gl.bindFramebuffer(gl.FRAMEBUFFER, direct ? null : resources.target);
    gl.viewport(0, 0, skyWidth, skyHeight);
    gl.useProgram(sky.handle);
    common(sky.uniforms);
    gl.uniform1i(sky.uniforms.uDirect, direct);
    gl.uniform1f(sky.uniforms.uGain, mood.dim);
    gl.uniform2f(sky.uniforms.uBuf, skyWidth, skyHeight);
    gl.uniform3fv(sky.uniforms.uTone, mood.tone);
    gl.uniform1f(sky.uniforms.uToneMix, mood.mix);
    // Welten ohne Fäden antworten im Himmel selbst auf Starts, laufende Projekte und den Zeiger.
    gl.uniform2f(sky.uniforms.uPulse ?? null, age, wave);
    gl.uniform1f(sky.uniforms.uEnergy ?? null, mood.energy);
    gl.uniform3f(sky.uniforms.uPointer ?? null, px, py, pointer.force);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (!direct) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, outputWidth, outputHeight);
      gl.useProgram(blit.handle);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, resources.texture);
      gl.uniform1i(blit.uniforms.uSky, 0);
      gl.uniform2f(blit.uniforms.uSize, outputWidth, outputHeight);
      gl.uniform1f(blit.uniforms.uGain, mood.dim);
      gl.uniform1f(blit.uniforms.uTime, time);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (world.stars) {
      gl.useProgram(star.handle);
      common(star.uniforms);
      gl.uniform1f(star.uniforms.uUnit, geometry.unit);
      gl.uniform1f(star.uniforms.uDpr, dpr);
      gl.uniform1f(star.uniforms.uGain, mood.dim * world.stars.gain);
      gl.uniform3fv(star.uniforms.uCool, world.stars.cool);
      gl.uniform3fv(star.uniforms.uWarm, world.stars.warm);
      gl.uniform3fv(star.uniforms.uHide, world.stars.hide ?? [0, 0, 0]);
      gl.bindVertexArray(resources.starArray);
      gl.drawArrays(gl.POINTS, world.stars.first, world.stars.count);
    }

    if (!gpu.count) { gl.bindVertexArray(null); return; }
    const quality = TIERS[calm ? 0 : tier];
    const count = Math.round(gpu.count * quality.strands * (width >= WIDE ? 1 : .6));
    const u = strand.uniforms;
    gl.useProgram(strand.handle);
    common(u);
    gl.uniform2f(u.uPointer, px, py);
    gl.uniform2f(u.uPulse, age * .85 - .1, wave);
    gl.uniform1f(u.uSpan, (width - planet[0]) / geometry.r + .3);
    gl.uniform1f(u.uDpr, dpr);
    gl.uniform1f(u.uForce, pointer.force);
    gl.uniform1f(u.uEnergy, mood.energy);
    gl.uniform1f(u.uPoint, 0);
    gl.bindVertexArray(gpu.ribbonArray);
    if (quality.halo) {
      // Weicher Schein: die hellsten Fäden noch einmal, breit und sehr schwach.
      gl.uniform1f(u.uWidth, 11);
      gl.uniform1f(u.uGain, .024 * mood.dim);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEGMENTS + 1) * 2, Math.round(count * .16));
    }
    gl.uniform1f(u.uWidth, 1);
    gl.uniform1f(u.uGain, mood.dim);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEGMENTS + 1) * 2, count);
    // Funken: je mehr Projekte laufen, desto mehr Licht ist unterwegs.
    gl.uniform1f(u.uPoint, 1);
    gl.bindVertexArray(gpu.sparkArray);
    gl.drawArraysInstanced(gl.POINTS, 0, 1, Math.round(count * (.07 + .11 * mood.energy)));
    gl.bindVertexArray(null);
  }

  // GPU-Zeit nur asynchron auslesen. Ohne Timer-Erweiterung zählen wir stattdessen
  // verspätete Bilder. Ein einzelner Aussetzer (z. B. beim Kompilieren) zählt kaum.
  function timedDraw(now, elapsed, pace) {
    if (tier === TIERS.length - 1 || place !== "orbit") { draw(); return; }
    const { timer, query } = resources;
    if (query && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) {
        const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        heavy = ms > BUDGET ? heavy + 1 : 0;
      }
      gl.deleteQuery(query);
      resources.query = null;
    }
    if (!timer) late = elapsed > Math.max(PACE.calm, pace) + 13 ? late + 1 : Math.max(0, late - 1);
    if (heavy >= 3 || late >= 8) {
      tier += 1;
      heavy = late = 0;
      sizeSky();
    }
    if (!timer || resources.query || now - probed < 2500 || tier === TIERS.length - 1) { draw(); return; }
    probed = now;
    resources.query = gl.createQuery();
    if (resources.query) gl.beginQuery(timer.TIME_ELAPSED_EXT, resources.query);
    draw();
    if (resources.query) gl.endQuery(timer.TIME_ELAPSED_EXT);
  }

  function rest() {
    clearTimeout(delay);
    cancelAnimationFrame(frame);
    frame = delay = 0;
    canvas.classList.add("resting");
  }

  function tick(now) {
    frame = 0;
    if (now >= awakeUntil || document.hidden) {
      rest();
      // Bei frühem Fokusverlust kein halb eingeblendetes Motiv zurücklassen.
      if (time - introStart < 2.8 || time - pulse.start < 1.6 || Math.abs(slide.target - slide.x) >= 1) {
        introStart = pulse.start = -100;
        still();
      }
      return;
    }
    const moving = Math.abs(slide.target - slide.x) >= 1;
    const eventful = moving || time - pulse.start < 1.8 || now < livelyUntil;
    const pace = eventful && !tier ? PACE.lively
      : eventful || time - introStart < 2.8 || now < calmUntil ? PACE.calm : PACE.resting;
    const elapsed = last ? now - last : pace;
    if (elapsed < pace - 2) { frame = requestAnimationFrame(tick); return; }
    last = now;
    const dt = Math.min(.1, elapsed / 1000);
    time += dt;
    follow(dt);
    timedDraw(now, elapsed, pace);
    // Auf schnellen Displays nicht für jeden Bildschirmtakt JavaScript aufwecken.
    const wait = pace - 14 - (performance.now() - now);
    if (wait > 4) {
      delay = setTimeout(() => { delay = 0; frame = requestAnimationFrame(tick); }, wait);
    } else frame = requestAnimationFrame(tick);
  }

  function still() {
    if (!resources?.worlds[current] || !running || document.hidden) return;
    // Alle Zielwerte direkt übernehmen, ohne weitere Bilder zum Nachführen.
    follow(Infinity);
    draw();
  }

  function wake(span) {
    if (!resources?.worlds[current] || !running || document.hidden || calm) return;
    const now = performance.now();
    const focused = document.hasFocus();
    const duration = place === "orbit" ? span : AWAKE.event;
    awakeUntil = Math.max(awakeUntil, now + (focused ? duration : AWAKE.blurred));
    if (place === "orbit" && focused) calmUntil = now + AWAKE.calm;
    if (frame || delay) return;
    last = late = 0;
    canvas.classList.remove("resting");
    frame = requestAnimationFrame(tick);
  }

  function refresh(span = AWAKE.event) {
    if (calm) still();
    else wake(span);
  }

  // Bei ausgeblendetem Tab merken wir uns nur die Auswahl. Erst wenn der Tab
  // sichtbar wird, brauchen wir das WebGL-Programm für diese Welt.
  function prepare() {
    if (!resources || !running || document.hidden) return;
    try {
      gpuWorld(current);
      resize();
      document.documentElement.classList.remove("no-gl");
    } catch (error) {
      console.warn("Startrampe: Hintergrund nicht verfügbar.", error);
      rest();
      document.documentElement.classList.add("no-gl");
    }
  }

  try {
    resources = build();
    gpuWorld(current);
  } catch (error) {
    console.warn("Startrampe: WebGL-Szene nicht verfügbar.", error);
    return null;
  }

  const stir = () => {
    if (!calm && place === "orbit" && document.hasFocus()) wake(AWAKE.input);
  };
  for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "focus"]) addEventListener(type, stir, { passive: true });
  addEventListener("blur", () => { awakeUntil = Math.min(awakeUntil, performance.now() + AWAKE.blurred); });
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    rest();
    resources = null;
    document.documentElement.classList.add("no-gl");
  });
  canvas.addEventListener("webglcontextrestored", () => {
    try {
      resources = build();
      prepare();
      refresh();
    } catch { resources = null; }
  });

  return {
    start({ intro = false } = {}) {
      if (running && calm) return;
      running = true;
      prepare();
      if (calm) { rest(); still(); return; }
      if (intro) { introStart = time; pulse.start = -100; }
      wake(AWAKE.input);
    },
    world(name) {
      // A → B → A kann schneller sein als das Ausblenden von A.
      clearTimeout(switching);
      if (name === current || !Object.hasOwn(WORLDS, name)) {
        canvas.classList.remove("switching");
        return;
      }
      const enter = () => {
        canvas.classList.remove("switching");
        current = name;
        tier = heavy = late = 0;
        if (resources?.query) {
          gl.deleteQuery(resources.query);
          resources.query = null;
        }
        prepare();
        if (!calm && running && !document.hidden) introStart = time;
        refresh();
      };
      if (calm || !running || document.hidden) { enter(); return; }
      canvas.classList.add("switching");
      switching = setTimeout(enter, 220);
    },
    stop() {
      running = false;
      rest();
    },
    resize() {
      if (!running || document.hidden) return;
      resize();
      refresh();
    },
    setCalm(value) {
      if (calm === value) return;
      calm = value;
      if (running && !document.hidden) sizeSky();
      if (calm) {
        rest();
        canvas.classList.remove("arriving");
        introStart = pulse.start = -100;
        pointer.target = shift.tx = shift.ty = 0;
        still();
      } else wake(AWAKE.input);
    },
    pointer(x, y) {
      if (calm || !size.width || place !== "orbit") return;
      pointer.tx = x;
      pointer.ty = y;
      pointer.target = 1;
      shift.tx = (x / size.width - .5) * -18;
      shift.ty = (y / size.height - .5) * -12;
      livelyUntil = performance.now() + 400;
    },
    pointerLeft() { pointer.target = 0; },
    pulse(strength = 1) {
      if (calm) return;
      pulse.start = time;
      pulse.strength = strength;
      wake(AWAKE.event);
    },
    focus(tone) {
      const color = tone ? hexColor(tone) : null;
      focused = tone !== undefined && tone !== null;
      mood.dimTarget = restDim();
      mood.mixTarget = color ? 1 : 0;
      if (color) mood.toneTarget = color;
      refresh();
    },
    energy(value) {
      const target = Math.min(1, Math.max(0, value));
      if (target === mood.energyTarget) return;
      mood.energyTarget = target;
      refresh();
    },
    place(name) {
      if (name === place) return;
      place = name;
      pointer.target = 0;
      calmUntil = livelyUntil = awakeUntil = 0;
      if (running && !document.hidden) resize();
      refresh(AWAKE.input);
    }
  };
}
