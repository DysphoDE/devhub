// Alpenglühen: Die Sonne versinkt hinter den Graten. Die Felsflanken fangen ihr
// letztes Licht, im Tal zwischen den Wäldern gehen die ersten Fenster an.
export const PEAKS_SKY = `
#define SCENE

// Gerade Verbindungen zwischen den Stützpunkten lassen scharfe Grate stehen.
float ridge(float x) {
  float i = floor(x);
  return mix(hash21(vec2(i, 7.)), hash21(vec2(i + 1., 7.)), fract(x)) - .5;
}

vec3 sunset(vec2 q, float edge, vec3 gold, float light) {
  float rim = length(q) - 1.;
  float dusk = smoothstep(-.86, .18, q.y);
  float glow = exp(-abs(rim) * 1.65);
  vec3 sky = mix(vec3(.021, .026, .089), vec3(.32, .105, .225), dusk);
  sky += gold * (.22 * dusk * dusk + glow * (.12 + .52 * dusk)) * light;
  // Im Inneren der Scheibe bleibt Platz für Überschrift und Suche.
  vec3 sun = vec3(.044, .014, .062) + vec3(.21, .035, .064) * glow * glow;
  vec3 col = mix(sun, sky, smoothstep(-edge, edge, rim));

  if (q.y < -.32 && rim > 0.) {
    vec2 grid = q * 29.;
    float seed = hash21(floor(grid));
    vec2 star = fract(grid) - .2 - .6 * vec2(seed, fract(seed * 31.));
    float spark = 1. - smoothstep(0., .05 + edge * 13., length(star));
    col += vec3(.65, .71, 1.) * spark * smoothstep(.8, 1., seed)
      * smoothstep(.32, .72, -q.y) * (.67 + .33 * sin(1.3 * uTime + seed * 340.));
  }

  // Wind zieht die Wolken auseinander. Ihre Unterkanten glühen noch.
  vec2 p = vec2(q.x - uTime * .006, q.y + q.x * .083);
  float billow = noise(p * vec2(2.4, 17.));
  float wisp = noise(p * vec2(6., 61.) + billow * 1.9);
  float cloud = smoothstep(.52, .87, .68 * billow + .32 * wisp);
  float cover = smoothstep(-.35, .15, rim) * smoothstep(-.87, -.31, q.y);
  col += gold * cloud * cover * (.04 + .32 * glow + .11 * dusk) * light;
  col *= 1. - .34 * cloud * cover;
  col += mix(gold, vec3(1., .85, .62), .45) * light * (1. - .43 * cloud)
    * (.82 * exp(-abs(rim) * 156.) + .42 * exp(-abs(rim) * 21.));
  return col;
}

// Je Gipfel: Abstand von der Spitze in x und Höhe der Silhouette an dieser Stelle.
vec2 summit(float dx, float top, float left, float right) {
  return vec2(dx, top + max(-dx * left, dx * right));
}

vec3 crags(vec2 q, float edge, vec3 back, vec3 gold, float light) {
  vec2 peak = summit(q.x - 2.43, -.41, .87, 1.32);
  vec2 west = summit(q.x - 1.79, -.119, .72, .89);
  vec2 east = summit(q.x - 2.97, -.226, 1.18, .64);
  float top = min(min(west.y, east.y), min(peak.y, .26));
  float cut = .11 * ridge(q.x * 11.) + .055 * ridge(q.x * 27.)
            + .024 * ridge(q.x * 79.) + .01 * ridge(q.x * 204.);
  float depth = q.y - top - cut;
  if (depth < -edge) return back;

  // Vom Gipfel läuft ein Grat nach links unten. Schneefelder auf der Sonnenseite
  // leuchten warm, die abgewandten Hänge spiegeln das Blau der Dämmerung.
  // Am Sattel geht die Flanke allmählich in die des Nachbargipfels über.
  float valley = .66 * depth + .72 * cut;
  float spine = mix(west.x, peak.x, smoothstep(-.165, .165, west.y - peak.y + valley));
  spine = mix(spine, east.x, smoothstep(-.23, .23, peak.y - east.y + 1.4 * valley));
  spine += depth * .41 + cut * .39;
  float ribs = ridge(q.x * 21. + q.y * 10.);
  float stone = noise(q * vec2(93., 57.) + ribs * 3.);
  float sunward = 1. - smoothstep(-.018, .018, spine + .11 * ribs + .033 * stone);
  float snow = 1. - smoothstep(-.045, .023, q.y + depth * .79 + .18 * ribs + .091 * stone);
  float facets = .64 + .5 * ribs + .28 * stone;
  vec3 rock = vec3(.071, .049, .134) + vec3(.16, .118, .24) * snow * facets;
  rock += gold * light * facets * (.17 + .53 * snow) * sunward;
  rock += gold * light * (.08 + .19 * sunward) * exp(-max(depth, 0.) * 96.);
  vec3 haze = vec3(.19, .096, .195) + gold * light * .18 * exp(-abs(q.x - 1.) * 1.9);
  rock = mix(rock, haze, smoothstep(-.14, .34, q.y));
  return mix(back, rock, smoothstep(-edge, edge, depth));
}

// Ein Baum pro Zelle. Nur im schmalen Saum oberhalb des Waldbodens
// brauchen die einzelnen Astquirle eine Silhouette.
float firs(float x, float depth, float count, float edge) {
  if (depth > edge) return 1.;
  if (depth < -4. / count - edge) return 0.;
  float cell = x * count;
  float seed = hash21(vec2(floor(cell), count));
  float h = (1. + 2.9 * seed * seed) / count;
  float up = -depth / h;
  float branch = .53 - .19 * fract(up * (5. + seed * 4.));
  float side = abs(fract(cell) - .5) - branch * (1. - up);
  float tree = min(-depth, max(-depth - h, side / count));
  return 1. - smoothstep(-edge, edge, tree);
}

float village(vec2 q, float edge) {
  float line = q.y - .46 + .072 * (q.x - 1.4) + .062 * ridge(q.x * 3.7);
  if (abs(line) > .066) return 0.;
  float cell = q.x * 42.;
  float seed = hash21(vec2(floor(cell), 23.));
  vec2 windowPos = vec2((fract(cell) - .31 - .38 * seed) / 42., line + .043 * (seed - .5));
  float r = length(windowPos);
  float windowLight = 1. - smoothstep(0., .0032 + edge * .35, r);
  float glow = 1. - smoothstep(0., .009, r);
  float group = smoothstep(.05 - .18 * uEnergy, .32, ridge(q.x * 5.));
  return (windowLight + .25 * glow) * group * (.56 + .4 * seed + .12 * sin(uTime + 79. * seed));
}

vec3 scene(vec2 q, float edge, float rise) {
  vec3 gold = mix(vec3(1., .48, .24), uTone, .46 * uToneMix);
  float wave = abs(q.x - .91 - uPulse.x * 2.15);
  float pulse = uPulse.y * (1. - smoothstep(0., .46, wave));
  float touch = uPointer.z * (1. - smoothstep(0., .43, length(q - uPointer.xy)));
  float light = .91 + .12 * uEnergy + .85 * pulse + .26 * touch;

  vec3 col = vec3(0.);
  if (q.y < .45 + edge) {
    col = sunset(q, edge, gold, light);
    // Entfernte Kette im Dunst, mit einem Pass vor der Sonne.
    float farTop = .13 - .19 * smoothstep(1., 1.87, q.x) + .14 * ridge(q.x * 6.3)
                 + .053 * ridge(q.x * 23.) + .016 * ridge(q.x * 85.);
    vec3 farRock = vec3(.194, .087, .191) + gold * .34 * light * exp(-abs(q.x - 1.12) * 2.2);
    col = mix(col, farRock, smoothstep(-edge, edge, q.y - farTop));
    col = crags(q, edge, col, gold, light);
  }

  if (q.y > .025 - edge) {
    float fog = noise(q * vec2(2.9, 23.) - vec2(.021 * uTime, 0.));
    float pass = .324 - .113 * min(1.74, abs(q.x - 1.44)) + .13 * ridge(q.x * 3.) + .037 * ridge(q.x * 18.);
    vec3 foothills = vec3(.08, .055, .144) + vec3(.17, .068, .087) * smoothstep(.17, .53, q.y + fog * .12);
    col = mix(col, foothills, smoothstep(-edge, edge, q.y - pass));
    col += gold * .091 * light * fog * exp(-abs(q.y - .34) * 8.) * smoothstep(.025, .14, q.y);

    float forest = .512 - .072 * (q.x - 1.4) + .07 * ridge(q.x * 3.5);
    vec3 pines = vec3(.037, .033, .087) + vec3(.058, .026, .052) * fog * smoothstep(.34, .6, q.y);
    col = mix(col, pines, firs(q.x, q.y - forest, 79., edge));
    col += mix(gold, vec3(1., .88, .61), .48) * village(q, edge) * light;
    float nearForest = .746 - .128 * abs(q.x - 1.57) + .084 * ridge(q.x * 3.3);
    col = mix(col, vec3(.013, .013, .037), firs(q.x, q.y - nearForest, 22., edge));
  }
  return col * (.15 + .85 * rise);
}`;
