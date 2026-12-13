// Jadeseide: Über einem dunklen Grund liegen Seidenbahnen mit goldenen Säumen.
// Der Glanz hängt von der Neigung der Falten ab, nicht von einer Lichtquelle im Bild.
export const JADE_SKY = `
const vec3 GOLD = vec3(1., .72, .35);

vec3 rimTint(float angle) {
  vec3 rim = mix(vec3(.26, 1., .81), GOLD, smoothstep(-.4, .58, angle));
  return mix(rim, uTone, uToneMix * .46);
}

// Jede Bahn wirft einen weichen Schatten auf die vorherige. Rechts öffnet sich der Fächer.
vec3 silk(vec3 behind, vec2 q, float k, float light) {
  float t = uTime * .09 + k * 1.73;
  float x = q.x - 1.;
  float a = x * 2.85 - t * .57 + k * 2.6;
  float b = x * 4.1 + t * .71 - k * 1.32;
  float wave = .30 * sin(a) + .105 * sin(b);
  float hem = (k - 1.6) * (.22 + .13 * x) + wave - .18 * x + .08;
  float h = q.y - hem;
  if (h < -.32) return behind;
  float slope = .855 * cos(a) + .43 * cos(b) + .13 * (k - 1.6) - .18;
  float px = uRes.x / (uBuf.x * uPlanet.z) * (1. + abs(slope));
  vec3 col = behind * (1. - .82 * exp(-abs(h) * 14.));
  if (h > -px) {
    // Sanfte Lichtstreifen fächern sich zum unteren Rand hin auf.
    float fold = sin(a + h * 2.7) + .43 * sin(b - h * 3.8) - .32 * h;
    float sheen = exp(-abs(fold - .62) * 3.9) + .34 * exp(-abs(fold + .4) * 5.);
    float thread = .5 + .5 * cos(h * 375. / (1. + .24 * x));
    thread = mix(thread, .5, smoothstep(.003, .009, px));
    vec3 dye = mix(vec3(.025, .24, .26), vec3(.16, .64, .43), .5 + .5 * sin(t * .6 + h * 1.7));
    dye = mix(dye, uTone, .34 * uToneMix);
    float depth = exp(-max(h, 0.) * 3.4);
    vec3 cloth = vec3(.004, .022, .027) + dye * (.13 + sheen * .76 + .31 * depth) * light * (.89 + .11 * thread);
    cloth *= .33 + .74 * depth;
    cloth += vec3(.44, .99, .79) * exp(-abs(h) * 70.) * (.18 + .4 * sheen) * light;
    col = mix(col, cloth, smoothstep(-px, px, h));
  }
  // Ein warmer Reflex wandert am Goldsaum entlang.
  float d = abs(h) / (1. + .42 * abs(slope));
  float glint = pow(.5 + .5 * sin(q.x * 6. - t * 5.), 10.);
  float gold = .26 + .23 * cos(b) + glint * (.6 + uEnergy * .6);
  float wire = 1. - smoothstep(.0007, .001 + px, d);
  col += GOLD * (wire + .27 * exp(-d * 75.)) * gold * light;
  // Wenige Blattgold-Splitter knapp über dem Saum.
  if (h < 0. && h > -.18) {
    vec2 grid = q * 39. + vec2(t * 1.6, k * 7.);
    float seed = hash21(floor(grid));
    vec2 shard = fract(grid) - .21 - .58 * vec2(fract(seed * 19.), fract(seed * 37.));
    float fleck = 1. - smoothstep(.015, .07 + 21. * px, abs(shard.x) + 1.4 * abs(shard.y));
    col += GOLD * fleck * smoothstep(.55, 1., seed) * (1. - smoothstep(.0, .18, d)) * gold * light;
  }
  return col;
}

vec3 space(vec2 q) {
  vec2 away = q - uPointer.xy;
  float touch = uPointer.z * exp(-dot(away, away) * 10.);
  float wave = abs(q.x - .86 - uPulse.x * 2.);
  float light = .85 + .15 * uEnergy + .64 * touch + 1.5 * uPulse.y * (1. - smoothstep(0., .32, wave));
  q.y += touch * .045;
  vec3 col = vec3(.007, .031, .046) + vec3(.012, .075, .085) * exp(-abs(q.y + .54) * 3.);
  for (int i = 0; i < 4; i++) col = silk(col, q, float(i), light);
  return col;
}

vec3 planet(vec2 q, float z, vec3 tint, float lit) {
  // Dunkler, polierter Stein. Verästelte Goldadern folgen der Maserung.
  vec2 p = q * 2.4 + vec2(z * .65, .025 * uTime);
  float core = noise(p + noise(p * .9));
  float vein = fbm(p * 1.33 + core * 2.1);
  float line = abs(vein - .55);
  vec3 col = vec3(.004, .019, .025) + vec3(.01, .153, .117) * smoothstep(.24, .86, vein);
  col += GOLD * (.24 * (1. - smoothstep(0., .011, line)) + .07 * exp(-line * 20.)) * smoothstep(.1, .7, core);
  float rim = 1. - z;
  col += tint * lit * (.6 * pow(rim, 3.) + .44 * pow(rim, 9.));
  col += vec3(1., .99, .85) * lit * pow(rim, 18.);
  return col;
}

vec3 outer(vec2 q, float d, vec3 tint, float lit, float rise) {
  float h = max(0., d - 1.);
  return tint * lit * (.74 * exp(-h * 115.) + .2 * exp(-h * 21.) + .09 * exp(-h * 3.));
}`;
