/** GLSL for the backdrop. Every surface applies the same exponential-squared fog. */

const NOISE = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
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
`

export const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 pos = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = pos.xyww;
}
`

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
  // Teal-black overhead against the orange horizon: the classic cinema grade.
  vec3 top = vec3(0.004, 0.020, 0.028);
  vec3 mid = vec3(0.030, 0.070, 0.085);
  vec3 col = mix(mid, top, smoothstep(0.0, 0.65, h));

  // Stars, hidden as the fog thickens.
  vec2 g = vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0))) * 70.0;
  vec2 cell = floor(g);
  float star = hash21(cell);
  vec2 offset = fract(g) - 0.5 - (vec2(hash21(cell + 3.1), hash21(cell + 7.7)) - 0.5) * 0.6;
  float twinkle = 0.65 + 0.35 * sin(uTime * (0.6 + star * 2.0) + star * 40.0);
  float point = smoothstep(0.09, 0.0, length(offset)) * step(0.93, star) * twinkle;
  col += vec3(0.85, 0.92, 1.0) * point * pow(1.0 - uFog, 2.5) * smoothstep(0.04, 0.35, h);

  // Moon with a halo that spreads in fog.
  vec3 moonDir = normalize(vec3(-0.42, 0.36, -0.83));
  float m = max(dot(d, moonDir), 0.0);
  float disc = smoothstep(0.9993, 0.9996, m) * (1.0 - uFog * 0.85);
  float halo = pow(m, mix(900.0, 28.0, uFog)) * mix(0.35, 0.5, uFog);
  col += vec3(0.86, 0.91, 1.0) * (disc + halo);

  // Horizon haze rising with the fog.
  float haze = exp(-max(h, 0.0) * mix(10.0, 1.3, uFog));
  col = mix(col, uFogColor, clamp(haze * mix(0.8, 1.0, uFog), 0.0, 1.0));
  if (h < 0.0) col = uFogColor;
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

  vec3 col = vec3(0.020, 0.017, 0.014) + 0.012 * vnoise(vWorld.xz * 0.6);
  float halfW = 2.6;
  float onRunway = band(x, halfW, aa) * step(z, 0.0) * step(-320.0, z);
  vec3 asphalt = vec3(0.050, 0.046, 0.043) + 0.02 * fbm(vWorld.xz * 1.7);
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
  gl_FragColor = vec4(mix(col, uFogColor, f), 1.0);
}
`

export const lightsVertex = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute float aHour;
uniform float uTime;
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
  // Point lights punch through fog further than surfaces do.
  vAlpha = exp(-pow(uDensity * d * 0.62, 2.0));
  float flash = 1.0;
  float grow = 1.0;
  if (aPhase >= 0.0) {
    // Sequenced approach strobes: the "rabbit" running towards the threshold.
    float t = fract(uTime * 1.7 - aPhase * 0.08);
    flash = 0.1 + 3.2 * exp(-t * 16.0);
  } else if (aPhase < -1.5) {
    // Slow beacon.
    flash = 0.15 + 1.6 * smoothstep(0.75, 1.0, sin(uTime * 2.2 + aPhase * 3.0));
  }
  if (aHour >= 0.0) {
    // A slow pulse runs down the runway through the hours; the inspected hour flares.
    float wave = fract(uTime * 0.22 - aHour / 48.0);
    flash *= 1.0 + 1.1 * exp(-wave * 9.0);
    if (abs(aHour - uActive) < 0.5) {
      flash *= 2.4 + 0.8 * sin(uTime * 9.0);
      grow = 2.2;
    }
  }
  vHalo = uFog;
  vColor = color * flash;
  float size = aSize * grow * uScale * (1.0 + uFog * 3.2) / d;
  gl_PointSize = clamp(size, 1.5, 280.0);
  gl_Position = projectionMatrix * mv;
}
`

// Output is HDR: the bright cores go far above 1 so the bloom pass picks up coloured lights too.
export const lightsFragment = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying float vAlpha;
varying float vHalo;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  // In fog each light is dimmer at its core and spread into a wide, faint halo.
  float core = exp(-r * r * mix(34.0, 160.0, vHalo)) * mix(3.6, 1.5, vHalo);
  float glow = exp(-r * mix(7.0, 4.2, vHalo)) * mix(0.1, 0.07, vHalo);
  float intensity = (core + glow) * vAlpha * smoothstep(1.0, 0.65, r);
  gl_FragColor = vec4(vColor * intensity, 1.0);
}
`

// Light shafts are only visible because fog scatters them: clear air shows almost nothing.
export const beamVertex = /* glsl */ `
varying vec2 vUv;
varying float vEdge;
varying float vDist;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(normalMatrix * normal);
  vEdge = abs(dot(n, normalize(-mv.xyz)));
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`

export const beamFragment = /* glsl */ `
precision highp float;
uniform float uFog;
uniform float uDensity;
uniform float uTime;
uniform vec3 uBeamColor;
uniform float uBeamPower;
varying vec2 vUv;
varying float vEdge;
varying float vDist;
void main() {
  // uv.y is 1 at the lamp and 0 at the far end of the cone.
  float along = pow(vUv.y, 1.6);
  float soft = pow(vEdge, 1.8);
  float shimmer = 0.85 + 0.15 * sin(vUv.y * 40.0 - uTime * 3.0 + vUv.x * 12.0);
  float scatter = 0.04 + 0.96 * smoothstep(0.05, 0.8, uFog);
  float through = exp(-pow(uDensity * vDist * 0.55, 2.0));
  float a = along * soft * shimmer * scatter * through * uBeamPower;
  gl_FragColor = vec4(uBeamColor * a, 1.0);
}
`

// Final screen pass: lens fringing, soft highlight roll-off, vignette and film grain.
export const finalShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uBurst: { value: 0 },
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
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uBurst;
    varying vec2 vUv;
    float hash(vec2 p) {
      p = fract(p * vec2(443.897, 441.423));
      p += dot(p, p.yx + 19.19);
      return fract((p.x + p.y) * p.x);
    }
    void main() {
      vec2 centred = vUv - 0.5;
      float r2 = dot(centred, centred);
      vec2 shift = centred * r2 * (0.012 + 0.03 * uBurst);
      vec3 col = vec3(
        texture2D(tDiffuse, vUv - shift).r,
        texture2D(tDiffuse, vUv).g,
        texture2D(tDiffuse, vUv + shift).b
      );
      // Roll highlights off gently instead of clipping them.
      vec3 over = max(col - 0.82, 0.0);
      col = min(col, 0.82) + 0.18 * (1.0 - exp(-over * 2.2));
      // Grade: push shadows towards teal, keep highlights warm.
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col * vec3(0.86, 1.0, 1.1), col, smoothstep(0.0, 0.35, lum));
      col *= 1.0 - 0.6 * smoothstep(0.1, 0.6, r2);
      col += (hash(vUv * 1000.0 + fract(uTime) * 91.7) - 0.5) * 0.035;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
}

export const fogVertex = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

export const fogFragment = (octaves: number): string => /* glsl */ `
precision highp float;
#define OCTAVES ${octaves}
uniform float uTime;
uniform float uFog;
uniform float uBurst;
uniform vec3 uFogColor;
uniform vec2 uPointer;
uniform float uPixelRatio;
uniform float uSeed;
uniform float uSpeed;
uniform float uAlpha;
varying vec2 vUv;
varying vec3 vWorld;
${NOISE}
void main() {
  // World-space noise, stretched sideways so the fog reads as long low wisps.
  vec2 p = vec2(vWorld.x * 0.045 + uSeed * 13.7 + uTime * uSpeed, vWorld.y * 0.17 + uSeed * 4.1 - uTime * 0.006);
  float n = fbm(p + 0.5 * vec2(fbm(p * 0.6 + uTime * 0.015), fbm(p * 0.8 - uTime * 0.01)));
  float shape = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.25, vUv.y)
    * smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
  float amount = clamp(0.04 + pow(uFog, 1.4) * 0.96 + uBurst * 0.5, 0.0, 1.4);
  float a = smoothstep(0.5 - 0.38 * amount, 1.0 - 0.2 * amount, n) * shape * uAlpha * amount;
  // Thin out towards the ground so banks never end in a hard line where they meet it.
  a *= smoothstep(-0.5, 4.5, vWorld.y);

  // Fade banks out as the camera passes through them.
  float d = length(vWorld - cameraPosition);
  a *= smoothstep(1.5, 12.0, d);

  // The pointer clears a patch of fog.
  float pd = distance(gl_FragCoord.xy, uPointer);
  a *= mix(0.12, 1.0, smoothstep(40.0 * uPixelRatio, 300.0 * uPixelRatio, pd));

  // Lit from below: brighter and more orange where the bank is thick.
  vec3 col = mix(uFogColor * 0.8, vec3(1.0, 0.72, 0.42), n * 0.55);
  gl_FragColor = vec4(col, a);
}
`

export const motesVertex = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform float uScale;
uniform float uFog;
varying float vAlpha;
void main() {
  vec3 p = position;
  p.x = mod(p.x + uTime * (0.25 + aSeed * 0.5) + 30.0, 60.0) - 30.0;
  p.y += sin(uTime * 0.4 + aSeed * 30.0) * 0.4;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = max(-mv.z, 0.5);
  vAlpha = (0.12 + 0.3 * uFog) * smoothstep(60.0, 8.0, d) * smoothstep(0.6, 3.0, d);
  gl_PointSize = clamp((0.035 + aSeed * 0.05) * uScale / d, 1.0, 9.0);
  gl_Position = projectionMatrix * mv;
}
`

export const motesFragment = /* glsl */ `
precision highp float;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, r) * vAlpha;
  gl_FragColor = vec4(vec3(1.0, 0.82, 0.6) * a, a);
}
`
