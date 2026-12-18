/** GLSL for the backdrop. Every surface applies the same exponential-squared fog. */

const NOISE = /* glsl */ `
// An exact integer hash. A float hash such as fract(p.x * p.y) is chaotic, so a rounding
// difference of one bit between two call sites gives two unrelated values for the same
// lattice point, and the noise tears along its grid lines. Integers leave no room for that.
float hash21(vec2 p) {
  ivec2 q = ivec2(floor(p + 0.5));
  uint n = (uint(q.x) * 1597334677u) ^ (uint(q.y) * 3812015801u);
  n = (n ^ (n >> 16u)) * 2246822519u;
  n = (n ^ (n >> 13u)) * 3266489917u;
  n ^= n >> 16u;
  return float(n) * (1.0 / 4294967296.0);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < OCTAVES; i++) {
    v += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return v;
}
// Smooth gradient noise for the fog: no grid-shaped blotches, and each octave is turned so
// nothing lines up with the screen.
float gnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a0 = hash21(i) * 6.2831853;
  float a1 = hash21(i + vec2(1.0, 0.0)) * 6.2831853;
  float a2 = hash21(i + vec2(0.0, 1.0)) * 6.2831853;
  float a3 = hash21(i + vec2(1.0, 1.0)) * 6.2831853;
  float n0 = dot(vec2(cos(a0), sin(a0)), f);
  float n1 = dot(vec2(cos(a1), sin(a1)), f - vec2(1.0, 0.0));
  float n2 = dot(vec2(cos(a2), sin(a2)), f - vec2(0.0, 1.0));
  float n3 = dot(vec2(cos(a3), sin(a3)), f - vec2(1.0, 1.0));
  return mix(mix(n0, n1, u.x), mix(n2, n3, u.x), u.y) * 0.75 + 0.5;
}
float cloud(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  float total = 0.0;
  mat2 turn = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < OCTAVES; i++) {
    v += a * gnoise(p);
    total += a;
    p = turn * p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return v / total;
}
// How much a horizontal direction faces the dawn (east is -Z, the far end of the runway).
float eastward(vec2 dir) {
  return pow(max(dot(normalize(dir + 1e-4), vec2(0.0, -1.0)), 0.0), 2.0);
}
// Fog near the horizon in the east picks up the first warm light.
vec3 dawnFog(vec3 fogColor, float east, float height) {
  // Blue fog plus orange light reads as pink, so the warmth is kept small and close to the
  // horizon: a thin line of first light under cool, blue-grey fog.
  vec3 warm = fogColor * vec3(1.03, 0.99, 0.93) + vec3(0.17, 0.09, 0.02);
  return mix(fogColor, warm, east * exp(-max(height, 0.0) * 14.0) * 0.8);
}
`

export const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 pos = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = pos.xyww;
}
`

// Blue hour: indigo overhead, violet lower down, and a band of rose and peach where the sun
// will come up beyond the far end of the runway.
export const skyFragment = /* glsl */ `
precision highp float;
#define OCTAVES 3
uniform float uTime;
uniform float uFog;
uniform vec3 uFogColor;
varying vec3 vDir;
${NOISE}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float up = max(h, 0.0);
  float east = eastward(d.xz);
  vec3 top = vec3(0.012, 0.030, 0.115);
  vec3 mid = vec3(0.045, 0.125, 0.360);
  vec3 low = mix(vec3(0.170, 0.290, 0.540), vec3(0.400, 0.430, 0.580), east);
  vec3 glow = mix(low, vec3(1.000, 0.640, 0.330), east);
  vec3 col = mix(mid, top, smoothstep(0.04, 0.7, h));
  col = mix(col, low, exp(-up * 6.5));
  col = mix(col, glow, exp(-up * 34.0) * (0.25 + 0.75 * east));

  // Stars, hidden as the fog thickens and near the dawn.
  vec2 g = vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0))) * 70.0;
  vec2 cell = floor(g);
  float star = hash21(cell);
  vec2 offset = fract(g) - 0.5 - (vec2(hash21(cell + 3.1), hash21(cell + 7.7)) - 0.5) * 0.6;
  float point = smoothstep(0.09, 0.0, length(offset)) * step(0.93, star);
  col += vec3(0.85, 0.92, 1.0) * point * 0.8 * pow(1.0 - uFog, 2.5) * smoothstep(0.1, 0.45, h);

  // A small steady moon.
  vec3 moonDir = normalize(vec3(-0.42, 0.36, -0.83));
  float m = max(dot(d, moonDir), 0.0);
  col += vec3(0.86, 0.91, 1.0) * (smoothstep(0.9993, 0.9996, m) * (1.0 - uFog * 0.9) + pow(m, 600.0) * 0.12);

  // Haze rises from the horizon as the fog thickens.
  float haze = exp(-up * mix(10.0, 1.5, uFog));
  col = mix(col, dawnFog(uFogColor, east, h), clamp(haze * mix(0.55, 1.0, uFog), 0.0, 1.0));
  if (h < 0.0) col = dawnFog(uFogColor, east, 0.0);
  gl_FragColor = vec4(col, 1.0);
}
`

export const groundVertex = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

export const groundFragment = /* glsl */ `
precision highp float;
#define OCTAVES 3
uniform float uDensity;
uniform vec3 uFogColor;
uniform float uFog;
varying vec3 vWorld;
${NOISE}
float band(float v, float halfWidth, float aa) {
  return 1.0 - smoothstep(halfWidth - aa, halfWidth + aa, abs(v));
}
void main() {
  float x = vWorld.x;
  float z = vWorld.z;
  float dist = length(vWorld - cameraPosition);
  float aa = 0.004 * dist + 0.01;

  vec3 col = vec3(0.012, 0.016, 0.034) + 0.012 * vnoise(vWorld.xz * 0.6);
  float halfW = 2.6;
  float onRunway = band(x, halfW, aa) * step(z, 0.0) * step(-320.0, z);
  vec3 asphalt = vec3(0.036, 0.042, 0.066) + 0.02 * fbm(vWorld.xz * 1.7);
  // Tyre marks darken the touchdown zone.
  asphalt *= 1.0 - 0.35 * band(abs(x) - 0.9, 0.5, 0.3) * smoothstep(-90.0, -30.0, z) * smoothstep(-4.0, -20.0, z);

  float paint = 0.0;
  paint += band(x, 0.075, aa) * step(fract(-z / 6.0), 0.5) * step(z, -8.0);
  paint += band(abs(x) - 2.38, 0.05, aa);
  float keys = step(0.22, fract((x + 2.3) / 0.575)) * step(fract((x + 2.3) / 0.575), 0.78);
  paint += keys * band(x, 2.3, aa) * band(z + 2.2, 1.4, aa);
  for (int i = 1; i <= 3; i++) {
    float zc = -12.0 * float(i) - 4.0;
    paint += band(abs(x) - 1.25, 0.42, aa) * band(z - zc, 1.2, aa);
  }
  paint += band(abs(x) - 1.35, 0.36, aa) * band(z + 58.0, 2.6, aa);
  paint = clamp(paint, 0.0, 1.0) * (0.75 + 0.25 * vnoise(vWorld.xz * 3.0));
  asphalt = mix(asphalt, vec3(0.62, 0.66, 0.70), paint * 0.85);

  // Wet sheen under the edge and centre lights.
  float sheen = exp(-abs(abs(x) - 2.75) * 1.4) * 0.07 + exp(-abs(x) * 2.2) * 0.035;
  asphalt += vec3(1.0, 0.93, 0.80) * sheen * (0.6 + 0.4 * vnoise(vec2(x * 4.0, z * 0.35)));

  col = mix(col, asphalt, onRunway);
  // Fog overhead scatters the airfield lighting back onto the ground.
  col += uFogColor * 0.16 * uFog;
  float f = 1.0 - exp(-pow(uDensity * dist, 2.0));
  // The far ground meets the sky in the same dawn-tinted fog, so there is no seam.
  vec3 fogColor = dawnFog(uFogColor, eastward(vWorld.xz - cameraPosition.xz), 0.0);
  gl_FragColor = vec4(mix(col, fogColor, f), 1.0);
}
`

// Every light is steady. Nothing in the scene strobes, pulses or sweeps: sudden changes in
// brightness are uncomfortable to look at.
export const lightsVertex = /* glsl */ `
attribute float aSize;
attribute float aHour;
uniform float uDensity;
uniform float uFog;
uniform float uScale;
uniform float uActive;
varying vec3 vColor;
varying float vAlpha;
varying float vHalo;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(-mv.z, 0.5);
  // Point lights punch through fog further than surfaces do. They also fade out as the
  // camera reaches them, so none can swell into a bright blob on its way past.
  vAlpha = exp(-pow(uDensity * d * 0.62, 2.0)) * smoothstep(2.0, 11.0, d);
  float grow = 1.0;
  float gain = 1.0;
  if (aHour >= 0.0 && abs(aHour - uActive) < 0.5) {
    // The hour being inspected in a chart stands a little larger.
    gain = 1.3;
    grow = 1.4;
  }
  vHalo = uFog;
  vColor = color * gain;
  float size = aSize * grow * uScale * (1.0 + uFog * 2.4) / d;
  gl_PointSize = clamp(size, 1.5, 64.0);
  gl_Position = projectionMatrix * mv;
}
`

export const lightsFragment = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying float vAlpha;
varying float vHalo;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  // In fog each light is dimmer at its core and spread into a wide, faint halo.
  float core = exp(-r * r * mix(34.0, 120.0, vHalo)) * mix(2.2, 1.35, vHalo);
  // The halo is what makes a light look like it is standing in fog.
  float glow = exp(-r * mix(7.0, 3.4, vHalo)) * mix(0.11, 0.26, vHalo);
  float intensity = (core + glow) * vAlpha * smoothstep(1.0, 0.65, r);
  gl_FragColor = vec4(vColor * intensity, 1.0);
}
`

/**
 * Final screen pass. The fog is drawn here, in screen space, as three layers of slowly
 * drifting noise hugging the horizon. Being a property of the picture and not of objects in
 * the world, it cannot pop or flash as the camera moves. Then a light grade, vignette and
 * film grain.
 */
export function createFinalShader(octaves: number) {
  return {
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uFog: { value: 0 },
      uFogColor: { value: null as unknown },
      uHorizon: { value: 0.5 },
      uAspect: { value: 1.6 },
      uEast: { value: 1 },
      uAdvance: { value: 0 },
      uSway: { value: 0 },
      uPointer: { value: null as unknown },
      uRipple: { value: null as unknown },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      #define OCTAVES ${octaves}
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform float uFog;
      uniform vec3 uFogColor;
      uniform float uHorizon;
      uniform float uAspect;
      uniform float uEast;
      uniform float uAdvance;
      uniform float uSway;
      uniform vec2 uPointer;
      uniform vec3 uRipple;
      varying vec2 vUv;
      ${NOISE}
      float grain(vec2 p) {
        p = fract(p * vec2(443.897, 441.423));
        p += dot(p, p.yx + 19.19);
        return fract((p.x + p.y) * p.x);
      }
      // One sheet of fog. Nearer sheets (higher depth) drift faster, shift more with the
      // camera and grow as the camera advances, which reads as flying into them.
      float sheet(float scale, float speed, float seed, float depth) {
        float zoom = scale / (1.0 + uAdvance * depth);
        vec2 p = vec2(
          (vUv.x - 0.5) * uAspect * zoom + uTime * speed + uSway * depth + seed,
          (vUv.y - uHorizon) * zoom * 1.9 + seed * 1.7
        );
        vec2 warp = vec2(cloud(p * 0.6 + vec2(uTime * 0.016, 0.0)), cloud(p * 0.8 - vec2(0.0, uTime * 0.012)));
        return cloud(p + 1.1 * (warp - 0.5));
      }
      // Thin streaks torn off the bank: long, flat, and quicker than the bank itself.
      float wisp(float speed, float seed) {
        vec2 p = vec2(
          (vUv.x - 0.5) * uAspect * 1.3 + uTime * speed + uSway * 2.0 + seed,
          (vUv.y - uHorizon) * 9.0 + seed
        );
        p.y += 0.35 * cloud(p * 0.5 + vec2(uTime * 0.01, 0.0));
        return cloud(p);
      }
      void main() {
        vec2 centred = vUv - 0.5;
        float r2 = dot(centred, centred);
        vec2 shift = centred * r2 * 0.004;
        vec3 col = vec3(
          texture2D(tDiffuse, vUv - shift).r,
          texture2D(tDiffuse, vUv).g,
          texture2D(tDiffuse, vUv + shift).b
        );

        // Fog: thickest along the horizon, reaching higher as it gets denser, thinner over
        // the near ground so the closest runway lights stay sharp.
        float y = vUv.y - uHorizon;
        float up = max(y, 0.0);
        float reach = mix(0.06, 0.7, pow(uFog, 1.2));
        float profile = exp(-up / reach) * (1.0 - 0.72 * smoothstep(0.0, 0.42, -y));
        float n = 0.5 * sheet(1.1, 0.010, 3.1, 0.35) + 0.3 * sheet(2.1, -0.016, 11.7, 0.8);
        #if OCTAVES > 3
        n += 0.2 * sheet(3.1, 0.026, 23.3, 1.5);
        #else
        n *= 1.25;
        #endif
        // Smooth noise keeps close to its mean, so stretch it: distinct banks with gaps.
        n = clamp((n - 0.5) * 2.6 + 0.5, 0.0, 1.0);
        float cover = smoothstep(0.7 - 0.6 * uFog, 1.05 - 0.4 * uFog, n);
        float amount = cover * profile * (0.25 + 0.75 * uFog);
        // Real fog is not one sheet. Streaks drift past in front of the bank, a low mist lies
        // over the far end of the runway, and the whole mass slowly thickens and thins.
        float thick = 0.3 + 0.7 * uFog;
        amount += smoothstep(0.55, 0.9, wisp(0.045, 41.3)) * exp(-up / (reach * 1.6)) * 0.22 * thick
          * (1.0 - smoothstep(0.0, 0.3, -y));
        amount += exp(-pow((y + 0.05) / 0.06, 2.0)) * smoothstep(0.35, 0.8, sheet(1.7, 0.024, 7.7, 1.3)) * 0.3 * thick;
        amount *= 0.93 + 0.07 * sin(uTime * 0.19 + n * 4.0);
        // The fog thins a little around the pointer, as if brushed aside.
        vec2 toPointer = vec2((vUv.x - uPointer.x) * uAspect, vUv.y - uPointer.y);
        amount *= mix(0.45, 1.0, smoothstep(0.02, 0.24, length(toPointer)));
        // A click or tap sends a ring through the fog, parting it as it spreads and fades.
        vec2 toRipple = vec2((vUv.x - uRipple.x) * uAspect, vUv.y - uRipple.y);
        float age = uTime - uRipple.z;
        float ring = exp(-pow((length(toRipple) - age * 0.38) / 0.09, 2.0)) * exp(-age * 1.1) * step(0.0, age);
        amount *= 1.0 - 0.65 * ring;
        amount = min(amount, 0.7);
        // Light scatters in fog: where it is thick, bright points spread into a soft glow.
        vec3 spread = vec3(0.0);
        for (int i = 0; i < 8; i++) {
          float a = float(i) * 0.7854;
          vec2 o = vec2(cos(a) / uAspect, sin(a));
          spread += max(texture2D(tDiffuse, vUv + o * 0.014).rgb - 0.45, 0.0);
          spread += max(texture2D(tDiffuse, vUv + o * 0.034).rgb - 0.45, 0.0) * 0.6;
        }
        col += spread * (0.05 * amount);
        // Brighter where the sheet is thick and towards the horizon, where light gathers.
        vec3 fogColor = dawnFog(uFogColor * 1.1, uEast, up * 1.4) * (0.74 + 0.52 * n) * (1.0 + 0.25 * exp(-up * 6.0));
        // Lights behind the fog still glow through it.
        col = mix(col, fogColor, amount) + col * amount * 0.22;

        // Roll highlights off gently instead of clipping them.
        vec3 over = max(col - 0.8, 0.0);
        col = min(col, 0.8) + 0.2 * (1.0 - exp(-over * 2.0));
        // Grade: a little more contrast and colour, blue in the shadows, warm highlights.
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        // A constant gain and richer colour: the same picture, lifted. Nothing here varies with
        // time, so it cannot introduce a change in brightness.
        col = clamp(mix(vec3(lum), col, 1.18) * 1.1, 0.0, 1.0);
        col = mix(col * vec3(0.93, 1.0, 1.07), col * vec3(1.015, 1.0, 0.985), smoothstep(0.0, 0.6, lum));
        col = col * col * (3.0 - 2.0 * col) * 0.35 + col * 0.65;
        // Type is ivory and sits straight on this picture, so the picture may not approach
        // white: brightness above a mid grey is compressed towards a ceiling. Small bright
        // points (the runway lights) are restored afterwards, so they keep their sparkle.
        float graded = dot(col, vec3(0.299, 0.587, 0.114));
        float ceiling = 0.47 + 0.15 * (1.0 - exp(-max(graded - 0.47, 0.0) * 3.0));
        col *= graded > 0.47 ? ceiling / graded : 1.0;
        col += spread * (0.035 * amount);
        col *= 1.0 - 0.42 * smoothstep(0.12, 0.66, r2);
        col += (grain(vUv * 1000.0 + fract(uTime) * 91.7) - 0.5) * 0.02;
        gl_FragColor = vec4(max(col, 0.0), 1.0);
      }
    `,
  }
}
