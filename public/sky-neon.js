// Neonhafen: Der Mond steht hinter drei Häuserzeilen. Unter der Kaimauer
// sehen wir dieselbe Stadt durch die Wellen, ohne ein zweites Bild zu zeichnen.
export const NEON_SKY = `
#define SCENE
const vec3 PINK = vec3(1., .13, .52);
const vec3 BLUE = vec3(.08, .68, 1.);

vec3 night(vec2 q, float edge) {
  float rim = length(q) - 1.;
  vec3 tint = mix(BLUE, PINK, smoothstep(-.76, -.04, q.y));
  tint = mix(tint, uTone, .5 * uToneMix);
  vec3 col = vec3(.012, .012, .054);
  if (rim > 0.) {
    // Hohe, dünne Wolken vor einem kleinen Feld aus Sternen.
    vec2 p = q * vec2(2., 12.) + vec2(uTime * .018, 0.);
    float veil = noise(p) * .68 + noise(p * 2.8) * .32;
    col += vec3(.054, .052, .20) * veil * smoothstep(-.87, .1, q.y);
    vec2 g = q * 43.;
    float id = hash21(floor(g));
    vec2 star = fract(g) - .21 - .58 * vec2(fract(id * 19.), fract(id * 173.));
    col += vec3(.56, .71, 1.) * step(.88, id) * (1. - smoothstep(.01, .16, length(star))) * (.45 + .28 * sin(id * 64. + uTime));
    col += tint * (.35 * exp(-rim * 8.) + .18 * exp(-rim * 2.)) * (.72 + .6 * veil);
  }
  float d = abs(rim);
  col += tint * (.78 * exp(-d * 52.) + .25 * exp(-d * 14.));
  col += mix(tint, vec3(1.), .72) * (1. - smoothstep(.001, .002 + edge, d));
  // Ein Paar Gleiter mit kurzen Kondensstreifen zieht über den Türmen vorbei.
  for (int i = 0; i < 2; i++) {
    float k = float(i);
    float x = 1.12 + fract(uTime * (.038 - .064 * k) + .36 * k) * 2.3;
    float trail = (x - q.x) * (1. - 2. * k);
    float y = q.y + .28 + .24 * k + q.x * (.082 - .11 * k);
    float glow = (1. - smoothstep(0., .013, length(vec2(trail, y)))) * .82;
    glow += step(0., trail) * (1. - smoothstep(0., .22, trail)) * (1. - smoothstep(0., .002 + edge, abs(y))) * .4;
    col += mix(BLUE, vec3(1., .48, .26), k) * glow * smoothstep(1.12, 1.45, x);
  }
  return col;
}

// Eine Spalte je Haus. Die hinterste Reihe verschwindet im Dunst,
// die mittlere trägt die markanten Türme, die vorderste säumt den Kai.
vec3 blocks(vec3 col, vec2 p, float edge, int row, float light) {
  float pitch = row == 0 ? .052 : row == 1 ? .123 : .076;
  float id = floor(p.x / pitch);
  float r = hash21(vec2(id, float(row) + 3.));
  float s = fract(r * 76.);
  float center = (id + .5) * pitch;
  float x = p.x - center, y = p.y;
  float width = pitch * (.29 + .20 * r);
  float height = row == 0 ? .19 + r * .26 : row == 1 ? .14 + s * .36 : .042 + r * .13;
  height *= smoothstep(.72, 1.42, center);
  if (row == 1 && id == 12.) {
    height = .69;
    width = .059 - .011 * (step(.54, y) + step(.60, y) + step(.65, y));
  }
  if (row == 1 && id == 22.) { height = .57 + x * .83; width = .056; }
  // Über dem Hafen steht ein Fernsehturm mit einer leuchtenden Aussichtskanzel.
  bool tower = row == 1 && id == 18.;
  if (tower) {
    height = .73;
    width = .012 + .06 * max(0., .56 - y) + .044 * (1. - smoothstep(.015, .048, abs(y - .67)));
  }
  vec3 neon = mix(BLUE, PINK, smoothstep(.23, .79, fract(r * 9.)));
  if (row == 1 && (tower || id == 12. || r > .72)) {
    float tip = height + (tower ? .18 : .079);
    float mast = max(abs(x) - .0018, y - tip);
    col = mix(col, vec3(.027, .032, .10), 1. - smoothstep(-edge, edge, mast));
    float beacon = length(vec2(x, y - tip));
    col += PINK * (.6 + .4 * sin(uTime * 2.8 + id)) * (exp(-beacon * 85.) + exp(-beacon * 320.));
  }
  float wall = max(abs(x) - width, y - height);
  if (wall > edge) return col;
  vec3 face = vec3(.012, .016, .051) + vec3(.031, .036, .081) * (s + .45 * step(x, -.2 * width));
  // Fensterbänder werden in der Ferne und in kleinen Vorschauen zu Lichtflächen.
  vec2 pane = p * vec2(112., 83.);
  float lit = hash21(floor(pane));
  vec2 bar = abs(fract(pane) - .5);
  float window = (1. - smoothstep(.13, .31, bar.x)) * (1. - smoothstep(.065, .29, bar.y));
  face += mix(neon, vec3(1., .78, .48), step(.96, lit)) * smoothstep(.69, 1., lit) * mix(window, .17, smoothstep(.003, .009, edge)) * light;
  float stripe = min(abs(y - height + .014), abs(x + width - .006));
  if (tower) stripe = min(abs(y - .671), abs(y - .686));
  if (row > 0 && (tower || r > .55 || id == 12. || id == 22.)) {
    face += neon * (.22 * exp(-stripe * 82.) + .65 * (1. - smoothstep(.001, .002 + edge, stripe))) * light;
  }
  if (row == 0) face = mix(face, vec3(.17, .13, .34), .72);
  if (row == 2) face *= .66;
  return mix(col, face, 1. - smoothstep(-edge, edge, wall));
}

vec3 scene(vec2 q, float edge, float rise) {
  float horizon = min(.29, uRes.y / uPlanet.z * .18);
  float depth = q.y - horizon;
  vec2 p = vec2(q.x, abs(depth));
  float wake = 0.;
  if (depth > 0.) {
    // Dünung und kurze Wellen strecken die Spiegelungen zu Streifen.
    vec2 w = q * vec2(14., 144.);
    wake = noise(w + vec2(0., uTime * .68)) + .56 * noise(w * 2.3 - vec2(uTime * .45, 0.)) - .78;
    float ring = length((q - uPointer.xy) * vec2(1., 2.));
    wake += uPointer.z * .6 * sin(104. * ring - uTime * 4.) * exp(-ring * 8.);
    p += wake * vec2(.085, .2) * smoothstep(0., .28, depth);
    p.y = abs(p.y);
  }
  float pulse = uPulse.y * (1. - smoothstep(0., .45, abs(p.x - .86 - uPulse.x * 2.15)));
  float light = .81 + .31 * uEnergy + 1.6 * pulse + .4 * uPointer.z * (1. - smoothstep(0., .24, length(q - uPointer.xy)));
  vec3 col = night(vec2(p.x, horizon - p.y), edge);
  vec3 mist = mix(vec3(.71, .12, .48), vec3(.07, .42, .94), smoothstep(1.14, 2.5, p.x));
  float city = smoothstep(.73, 1.12, p.x);
  col += mist * exp(-p.y * 3.9) * city;
  if (city > 0.) {
    if (p.y < .47) col = blocks(col, p, edge, 0, light * .6);
    col += mist * exp(-p.y * 6.4) * .57 * city;
    col = blocks(col, p, edge, 1, light);
    col += mist * exp(-p.y * 11.) * .45 * city;
    if (p.y < .18) col = blocks(col, p, edge, 2, light);
    float pier = hash21(vec2(floor(p.x * 51.), 7.));
    col += mix(mist, vec3(1., .60, .28), pier) * light * city * exp(-p.y * 116.) * (.3 + pier);
  }
  if (depth > 0.) col = vec3(.008, .016, .039) + col * (.7 + wake * .49) * exp(-depth * 1.65);
  return col * (.14 + .86 * rise);
}`;
