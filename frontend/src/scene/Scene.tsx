/**
 * The WebGL backdrop: a runway at Delhi airport before dawn. Fog thickness follows the fog
 * probability the current screen is showing, the runway edge lights are coloured by the hourly
 * forecast, and the camera flies down the approach as the page scrolls.
 */
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { buildAirliner } from './airliner'
import {
  createFinalShader,
  groundFragment,
  groundVertex,
  lightsFragment,
  lightsVertex,
  skyFragment,
  skyVertex,
} from './shaders'
import { sceneTargets, type SceneView } from './store'

// Clear air is the deep blue of the hour before sunrise; dense fog is a luminous periwinkle.
const CLEAR_FOG = new THREE.Color('#0c1a3e')
const DENSE_FOG = new THREE.Color('#8494bd')
const HOUR_COUNT = 48
const HOUR_SPACING = 6.5
const HOUR_START_Z = -6
const TOWER: [number, number, number] = [26, 12, -78]
const FORWARD = new THREE.Vector3()
const HORIZON = new THREE.Vector3()

/** Uniform objects shared by every material so one update per frame drives the whole scene. */
function createUniforms() {
  return {
    uTime: { value: 0 },
    uFog: { value: sceneTargets.fog },
    uDensity: { value: 0.01 },
    uFogColor: { value: new THREE.Color() },
    /** Pointer position as a share of the screen, origin bottom-left; far away when absent. */
    uPointer: { value: new THREE.Vector2(-9, -9) },
    /** Where and when (scene time) the last click or tap landed; it parts the fog in a ring. */
    uRipple: { value: new THREE.Vector3(-9, -9, -100) },
    uPixelRatio: { value: 1 },
    uScale: { value: 800 },
    uActive: { value: -1 },
  }
}
type Uniforms = ReturnType<typeof createUniforms>

interface ViewPose {
  position: [number, number, number]
  target: [number, number, number]
  /** How far the camera travels as the page scrolls from top to bottom. */
  travel: [number, number, number]
}

const POSES: Record<SceneView, ViewPose> = {
  // Scrolling the forecast flies the approach and touches down among the hour lights.
  forecast: { position: [-1.4, 5.4, 58], target: [1.2, 2.6, 20], travel: [1.4, -3.9, -150] },
  trip: { position: [-7.5, 1.5, 20], target: [1.5, 1.3, -40], travel: [2.5, 0.4, -36] },
  assistant: { position: [9, 7.5, 36], target: [-2, 0, -40], travel: [-3, -2, -22] },
  replay: { position: [4.4, 1.9, -8], target: [-1.2, 3.6, 60], travel: [-2.5, 0.6, -10] },
}

/**
 * The view actually on show. A screen change is not flown: the camera would pass through the
 * aircraft and the runway lights on its way, filling the screen for an instant. It is cut
 * instead, once the curtain between screens has closed, and `cut` counts those cuts.
 */
const stage = { view: sceneTargets.view, cut: 0 }
/** Milliseconds after a screen change at which the curtain fully covers the page. */
const CUT_AFTER_MS = 800

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt))
}

function useDispose(resource: { dispose: () => void }): void {
  useEffect(() => () => resource.dispose(), [resource])
}

function Driver({ uniforms, still }: { uniforms: Uniforms; still: boolean }) {
  const { camera, size, gl, scene } = useThree()
  const pointer = useRef(pointerState)
  const look = useRef(new THREE.Vector3(...POSES[sceneTargets.view].target))
  const scroll = useRef(sceneTargets.scroll)
  const pendingSince = useRef<number | null>(null)
  const fog = useMemo(() => new THREE.FogExp2(0x000000, 0.01), [])

  useEffect(() => {
    scene.fog = fog
    return () => {
      scene.fog = null
    }
  }, [scene, fog])

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      pointer.current.x = (event.clientX / window.innerWidth) * 2 - 1
      pointer.current.y = (event.clientY / window.innerHeight) * 2 - 1
      uniforms.uPointer.value.set(event.clientX / window.innerWidth, 1 - event.clientY / window.innerHeight)
    }
    const onLeave = () => uniforms.uPointer.value.set(-9, -9)
    const onDown = (event: PointerEvent) =>
      uniforms.uRipple.value.set(event.clientX / window.innerWidth, 1 - event.clientY / window.innerHeight, uniforms.uTime.value)
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerdown', onDown, { passive: true })
    document.addEventListener('pointerleave', onLeave)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      document.removeEventListener('pointerleave', onLeave)
    }
  }, [uniforms])

  useEffect(() => {
    const perspective = camera as THREE.PerspectiveCamera
    perspective.fov = size.width < size.height ? 70 : 52
    perspective.updateProjectionMatrix()
    uniforms.uPixelRatio.value = gl.getPixelRatio()
    uniforms.uScale.value =
      (size.height * gl.getPixelRatio() * 0.5) / Math.tan((perspective.fov * Math.PI) / 360)
  }, [camera, size, gl, uniforms])

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1)
    if (!still) uniforms.uTime.value += dt
    uniforms.uActive.value = sceneTargets.activeHour
    // The fog always eases to its new level; it never jumps.
    const effective = damp(uniforms.uFog.value, sceneTargets.fog, still ? 50 : 0.45, dt)
    uniforms.uFog.value = effective
    // Visibility falls from about 600 units when clear to about 30 in dense fog.
    uniforms.uDensity.value = 0.0029 * Math.pow(20, Math.pow(effective, 0.75))
    uniforms.uFogColor.value.copy(CLEAR_FOG).lerp(DENSE_FOG, Math.pow(effective, 0.8))
    fog.color.copy(uniforms.uFogColor.value)
    // Solid objects are fogged a little less than the lights, so the aircraft stays readable.
    fog.density = uniforms.uDensity.value * 0.6

    let cut = false
    if (sceneTargets.view !== stage.view) {
      pendingSince.current ??= performance.now()
      if (still || performance.now() - pendingSince.current >= CUT_AFTER_MS) {
        stage.view = sceneTargets.view
        stage.cut += 1
        pendingSince.current = null
        cut = true
      }
    } else {
      pendingSince.current = null
    }

    const pose = POSES[stage.view]
    const t = uniforms.uTime.value
    const lambda = still ? 50 : 1.5
    scroll.current = cut ? sceneTargets.scroll : damp(scroll.current, still ? 0 : sceneTargets.scroll, 3, dt)
    const s = scroll.current
    if (cut) {
      // Start a little short of the new position, so the view eases in as it is revealed.
      look.current.set(pose.target[0], pose.target[1], pose.target[2] + pose.travel[2] * s)
      camera.position.set(
        pose.position[0] + pose.travel[0] * s,
        pose.position[1] + pose.travel[1] * s,
        pose.position[2] + pose.travel[2] * s,
      )
      camera.position.addScaledVector(FORWARD.subVectors(camera.position, look.current).normalize(), 3)
    }
    const parallaxX = still ? 0 : pointer.current.x * 0.9
    const parallaxY = still ? 0 : -pointer.current.y * 0.35
    camera.position.x = damp(
      camera.position.x,
      pose.position[0] + pose.travel[0] * s + parallaxX,
      lambda,
      dt,
    )
    camera.position.y = damp(
      camera.position.y,
      pose.position[1] + pose.travel[1] * s + parallaxY + Math.sin(t * 0.35) * 0.08,
      lambda,
      dt,
    )
    camera.position.z = damp(camera.position.z, pose.position[2] + pose.travel[2] * s, lambda, dt)
    look.current.x = damp(look.current.x, pose.target[0], lambda, dt)
    look.current.y = damp(look.current.y, pose.target[1], lambda, dt)
    look.current.z = damp(look.current.z, pose.target[2] + pose.travel[2] * s, lambda, dt)
    camera.lookAt(look.current)
    // A slight bank into pointer movement, like a pilot correcting on the approach.
    if (!still) camera.rotation.z -= pointer.current.x * 0.012
  })
  return null
}

// Where the aircraft and the ground its landing lights point at fall on screen (0..1), and
// in z how visible the aircraft is. The fog pass draws the light beams between the two.
const PLANE_SCREEN = new THREE.Vector3(-9, -9, 0)
const PLANE_AIM = new THREE.Vector2(-9, -9)
const PROJECTED = new THREE.Vector3()

/** Bloom on the brightest lights, then the fog and grade pass. Replaces the default render. */
function Effects({ uniforms, lite }: { uniforms: Uniforms; lite: boolean }) {
  const { gl, scene, camera, size } = useThree()
  const stack = useMemo(() => {
    const composer = new EffectComposer(gl)
    composer.addPass(new RenderPass(scene, camera))
    const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.36, 0.5, 0.9)
    composer.addPass(bloom)
    const shader = createFinalShader(lite ? 3 : 4)
    const pass = new ShaderPass(shader)
    // ShaderPass copies the uniforms it is given, so the shared colour and pointer objects
    // are put in afterwards; the plain numbers are copied over each frame.
    const passUniforms = pass.uniforms as Record<keyof typeof shader.uniforms, { value: unknown }>
    passUniforms.uFogColor.value = uniforms.uFogColor.value
    passUniforms.uPointer.value = uniforms.uPointer.value
    passUniforms.uRipple.value = uniforms.uRipple.value
    passUniforms.uPlane.value = PLANE_SCREEN
    passUniforms.uAim.value = PLANE_AIM
    composer.addPass(pass)
    return { composer, numbers: passUniforms as Record<keyof typeof shader.uniforms, { value: number }> }
  }, [gl, scene, camera, lite, uniforms])

  useEffect(() => {
    stack.composer.setPixelRatio(gl.getPixelRatio())
    stack.composer.setSize(size.width, size.height)
  }, [stack, gl, size])
  useEffect(() => () => stack.composer.dispose(), [stack])

  useFrame(() => {
    const u = stack.numbers
    u.uTime.value = uniforms.uTime.value
    u.uFog.value = uniforms.uFog.value
    u.uAspect.value = size.width / size.height
    // Where the horizon falls on screen, how far the view faces the dawn, and how far the
    // camera has turned and travelled: the fog sheets are anchored to these.
    camera.getWorldDirection(FORWARD)
    FORWARD.y = 0
    FORWARD.normalize()
    HORIZON.copy(camera.position).addScaledVector(FORWARD, 600).project(camera)
    u.uHorizon.value = HORIZON.y * 0.5 + 0.5
    u.uEast.value = Math.max(0, -FORWARD.z)
    // Sideways component of the view direction: continuous whichever way the camera faces.
    u.uSway.value = FORWARD.x * 1.6 + camera.position.x * 0.02
    u.uAdvance.value = stage.view === 'forecast' ? (58 - camera.position.z) / 150 : 0
    stack.composer.render()
  }, 1)
  return null
}

// Materials are built by hand and handed over with the `material` prop so that they keep the
// very same uniform objects the driver updates each frame.

function Sky({ uniforms }: { uniforms: Uniforms }) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: skyVertex,
        fragmentShader: skyFragment,
        uniforms,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    [uniforms],
  )
  useDispose(material)
  return (
    <mesh frustumCulled={false} renderOrder={-10} material={material}>
      <sphereGeometry args={[1, 32, 16]} />
    </mesh>
  )
}

function Ground({ uniforms }: { uniforms: Uniforms }) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({ vertexShader: groundVertex, fragmentShader: groundFragment, uniforms }),
    [uniforms],
  )
  useDispose(material)
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -120]} material={material}>
      <planeGeometry args={[900, 900]} />
    </mesh>
  )
}

type Rgb = [number, number, number]

interface LightSpec {
  position: [number, number, number]
  color: Rgb
  size: number
  /** Forecast hour this light stands for; absent for ordinary lights. */
  hour?: number
}

const WHITE: Rgb = [1, 0.95, 0.84]
const COOL: Rgb = [0.86, 0.94, 1]
const RED: Rgb = [1, 0.16, 0.12]
const GREEN: Rgb = [0.2, 1, 0.5]
const AMBER: Rgb = [1, 0.66, 0.22]
const BLUE: Rgb = [0.25, 0.45, 1]
// The colours real runway edge lights use: white, then amber, then red.
const RISK_LOW: Rgb = [1, 0.96, 0.88]
const RISK_MODERATE: Rgb = [1, 0.66, 0.2]
const RISK_HIGH: Rgb = [1, 0.2, 0.12]

function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

function blend(a: Rgb, b: Rgb, t: number): Rgb {
  const k = Math.min(1, Math.max(0, t))
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
}

/** Low risk is mint, 10% turns amber and 30% turns red, blending a little around each band. */
function riskColor(probability: number): Rgb {
  if (probability < 0.1) return blend(RISK_LOW, RISK_MODERATE, (probability - 0.07) / 0.05)
  return blend(RISK_MODERATE, RISK_HIGH, (probability - 0.24) / 0.1)
}

/** Approach, centreline, taxiway and distant terminal lights, laid out like a real airfield. */
function airfieldLights(): LightSpec[] {
  const lights: LightSpec[] = []
  const add = (x: number, y: number, z: number, color: Rgb, size: number) =>
    lights.push({ position: [x, y, z], color, size })

  for (let z = -3, i = 0; z >= -320; z -= 3, i++) {
    add(0, 0.05, z, z < -230 && i % 2 === 0 ? RED : COOL, 0.24)
  }
  for (let x = -2.6; x <= 2.61; x += 0.4) {
    add(x, 0.1, 0.4, GREEN, 0.5)
    add(x, 0.1, -320.4, RED, 0.5)
  }
  for (let z = -4; z >= -88; z -= 6) {
    for (const x of [0.9, 1.2, 1.5]) {
      add(x, 0.04, z, WHITE, 0.18)
      add(-x, 0.04, z, WHITE, 0.18)
    }
  }
  // Approach lighting: centreline bars, a wide crossbar and red side rows. All steady.
  for (let z = 6; z <= 84; z += 6) {
    for (let x = -0.8; x <= 0.81; x += 0.4) add(x, 0.25 + z * 0.012, z, WHITE, 0.42)
    if (z <= 30) {
      for (const x of [1.7, 2.1, 2.5]) {
        add(x, 0.25, z, RED, 0.4)
        add(-x, 0.25, z, RED, 0.4)
      }
    }
  }
  for (let x = -4.4; x <= 4.41; x += 0.55) add(x, 0.55, 30, WHITE, 0.42)
  // PAPI: two white, two red means on the glide path.
  ;[WHITE, WHITE, RED, RED].forEach((color, i) => add(-4.4 - i * 0.55, 0.3, -32, color, 0.75))
  // A taxiway curving away, edged in blue.
  for (let i = 0; i < 46; i++) {
    const s = i / 45
    const x = 2.9 + s * s * 70
    const z = -96 - s * 60
    add(x, 0.08, z, BLUE, 0.34)
    add(x + 1.2 - s, 0.08, z - 2.6, BLUE, 0.34)
  }
  // Terminal and city lights on the horizon.
  const random = seeded(7)
  for (let i = 0; i < 260; i++) {
    const side = random() < 0.5 ? -1 : 1
    const x = side * (26 + random() * 230)
    const z = -90 - random() * 330
    const warm = random()
    const color = warm < 0.6 ? AMBER : warm < 0.9 ? WHITE : COOL
    add(x, 0.3 + random() * random() * 9, z, color, 0.5 + random() * 0.9)
  }
  // Tower and obstruction lights.
  add(TOWER[0], TOWER[1] - 2.5, TOWER[2], WHITE, 0.9)
  add(TOWER[0], TOWER[1] + 1.2, TOWER[2], RED, 1.1)
  add(-70, 9, -210, RED, 1)
  add(120, 11, -260, RED, 1)
  return lights
}

/** One pair of runway edge lights per forecast hour: hour 1 at the threshold, hour 48 far away. */
function hourLights(): LightSpec[] {
  const lights: LightSpec[] = []
  for (let hour = 0; hour < HOUR_COUNT; hour++) {
    const z = HOUR_START_Z - hour * HOUR_SPACING
    lights.push({ position: [-2.75, 0.14, z], color: WHITE, size: 0.55, hour })
    lights.push({ position: [2.75, 0.14, z], color: WHITE, size: 0.55, hour })
  }
  return lights
}

function lightGeometry(lights: LightSpec[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  const n = lights.length
  const position = new Float32Array(n * 3)
  const color = new Float32Array(n * 3)
  const size = new Float32Array(n)
  const hour = new Float32Array(n)
  lights.forEach((light, i) => {
    position.set(light.position, i * 3)
    color.set(light.color, i * 3)
    size[i] = light.size
    hour[i] = light.hour ?? -1
  })
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3))
  geometry.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
  geometry.setAttribute('aHour', new THREE.BufferAttribute(hour, 1))
  return geometry
}

function useLightMaterial(uniforms: Uniforms): THREE.ShaderMaterial {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: lightsVertex,
        fragmentShader: lightsFragment,
        uniforms,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [uniforms],
  )
  useDispose(material)
  return material
}

function LightPoints({ uniforms, lights }: { uniforms: Uniforms; lights: LightSpec[] }) {
  const geometry = useMemo(() => lightGeometry(lights), [lights])
  useDispose(geometry)
  const material = useLightMaterial(uniforms)
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={5} />
}

/** The runway edge lights, repainted whenever a screen publishes a new set of hours. */
function HourLights({ uniforms }: { uniforms: Uniforms }) {
  const geometry = useMemo(() => lightGeometry(hourLights()), [])
  useDispose(geometry)
  const material = useLightMaterial(uniforms)
  const painted = useRef(-1)

  useFrame(() => {
    if (painted.current === sceneTargets.hoursVersion) return
    painted.current = sceneTargets.hoursVersion
    const color = geometry.getAttribute('color') as THREE.BufferAttribute
    const size = geometry.getAttribute('aSize') as THREE.BufferAttribute
    const hours = sceneTargets.hours
    for (let hour = 0; hour < HOUR_COUNT; hour++) {
      const probability = hours?.[hour]
      const rgb = probability === undefined ? WHITE : riskColor(probability)
      const scale = probability === undefined ? 0.55 : 0.5 + Math.min(1, probability / 0.5) * 0.75
      for (const i of [hour * 2, hour * 2 + 1]) {
        color.setXYZ(i, rgb[0], rgb[1], rgb[2])
        size.setX(i, scale)
      }
    }
    color.needsUpdate = true
    size.needsUpdate = true
  })
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={6} />
}

/** Where the mouse is, -1..1 on each axis; shared by the camera and the aircraft. */
const pointerState = { x: 0, y: 0 }

/** Navigation lights: small and steady. Nothing on the aircraft flashes. */
const NAV_LIGHTS: LightSpec[] = [
  { position: [-3.55, 0.75, 1.5], color: [0.5, 0.06, 0.05], size: 0.07 },
  { position: [3.55, 0.75, 1.5], color: [0.06, 0.45, 0.2], size: 0.07 },
  { position: [0, 0.3, 3.62], color: [0.3, 0.33, 0.38], size: 0.06 },
]

/** How far ahead of the camera the aircraft flies on the forecast screen. */
const leadAhead = (s: number) => 16.5 + 6 * s

/** Aircraft position and attitude for a view, given scroll progress and time. */
function aircraftPose(view: SceneView, s: number, t: number) {
  const bob = Math.sin(t * 0.6) * 0.12 + Math.sin(t * 0.23 + 1.3) * 0.08
  if (view === 'forecast') {
    // Just ahead of the camera on the approach; it settles onto the centreline and touches
    // down as the page reaches the bottom.
    const flare = Math.max(0, 1 - s * 1.15)
    // At the top of the page it flies high and to the right, in the open sky above the
    // figure card, so nothing on the page covers it.
    return { x: 4.1 * flare, y: 0.86 + 5.1 * flare + bob * flare, z: 58 - 150 * s - leadAhead(s), pitch: 0.035 + 0.05 * (1 - flare), free: flare }
  }
  if (view === 'replay') {
    // On final, coming towards the camera that looks back up the approach.
    return { x: -0.6, y: 5.2 - 2.6 * s + bob, z: 46 - 26 * s, pitch: 0.05, free: 1 }
  }
  // Standing on the runway, well clear of the camera's path on these screens.
  return { x: 0, y: 0.86, z: -36, pitch: 0, free: 0 }
}

const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/** The airliner: the one solid object in the scene, lit properly and always in view. */
function Aircraft({ uniforms, still }: { uniforms: Uniforms; still: boolean }) {
  const plane = useMemo(() => buildAirliner(), [])
  useEffect(() => () => plane.dispose(), [plane])
  const scroll = useRef(sceneTargets.scroll)
  const roll = useRef(0)
  const cut = useRef(-1)

  // Runs after the camera has moved this frame, so the aircraft can be placed relative to it.
  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1)
    const group = plane.group
    const jump = cut.current !== stage.cut
    cut.current = stage.cut
    scroll.current = jump ? sceneTargets.scroll : damp(scroll.current, still ? 0 : sceneTargets.scroll, 3, dt)
    const pose = aircraftPose(stage.view, scroll.current, uniforms.uTime.value)
    // On a tall, narrow screen there is no room to the side: keep the aircraft near the
    // centre and lower, under the headline.
    const portrait = state.size.width < state.size.height
    const x = portrait ? pose.x * 0.2 : pose.x
    const y = portrait ? pose.y - 1.5 * pose.free : pose.y
    const lambda = still || jump ? 1000 : 1.3
    group.position.x = damp(group.position.x, x, lambda, dt)
    group.position.y = damp(group.position.y, y, lambda, dt)
    // On the forecast screen the aircraft keeps a fixed distance ahead of the camera itself.
    // Easing the two separately lets one overtake the other on a fast scroll, and the white
    // fuselage then sweeps through the lens.
    group.position.z =
      stage.view === 'forecast' ? state.camera.position.z - leadAhead(scroll.current) : damp(group.position.z, pose.z, jump ? 1000 : 2.4, dt)
    // It banks and yaws a little towards the pointer while airborne.
    const lean = still ? 0 : pointerState.x * pose.free
    // A little unsteadiness in roll, as in real air, on top of the lean.
    const air = still ? 0 : (Math.sin(uniforms.uTime.value * 0.7) * 0.018 + Math.sin(uniforms.uTime.value * 1.9) * 0.006) * pose.free
    roll.current = damp(roll.current, -lean * 0.3 + air, 2, dt)
    if (!still) for (const fan of plane.fans) fan.rotation.z += dt * 9
    group.rotation.set(
      damp(group.rotation.x, pose.pitch - (still ? 0 : pointerState.y * 0.05 * pose.free), 2, dt),
      damp(group.rotation.y, -lean * 0.12, 2, dt),
      roll.current,
    )
    // A last guard: should the camera ever come close, the aircraft shrinks away rather
    // than fill the view.
    const near = smooth(7, 13, group.position.distanceTo(state.camera.position))
    group.scale.setScalar(1.3 * Math.max(near, 0.001))
    group.visible = near > 0.01
    PROJECTED.copy(group.position).project(state.camera)
    PLANE_SCREEN.set(PROJECTED.x * 0.5 + 0.5, PROJECTED.y * 0.5 + 0.5, PROJECTED.z < 1 ? near : 0)
    // The lights point down the approach, at the ground well ahead of the nose.
    PROJECTED.set(group.position.x, Math.max(0, group.position.y - 4), group.position.z - 42).project(state.camera)
    PLANE_AIM.set(PROJECTED.x * 0.5 + 0.5, PROJECTED.y * 0.5 + 0.5)
  })

  return (
    <primitive object={plane.group} position={[3.2, 4.3, 41.5]}>
      <LightPoints uniforms={uniforms} lights={NAV_LIGHTS} />
    </primitive>
  )
}

/** Cool skylight, a warm rim from the dawn ahead, and soft reflections for the paint. */
function Lighting() {
  const { gl, scene } = useThree()
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl)
    const room = new RoomEnvironment()
    const environment = pmrem.fromScene(room, 0.04).texture
    scene.environment = environment
    scene.environmentIntensity = 0.4
    return () => {
      scene.environment = null
      environment.dispose()
      room.dispose()
      pmrem.dispose()
    }
  }, [gl, scene])
  return (
    <>
      <hemisphereLight args={['#aebcf5', '#232850', 0.95]} />
      {/* Skylight from above and behind the camera, so the side facing us is lit. */}
      <directionalLight position={[-30, 50, 60]} intensity={0.85} color="#cfdaff" />
      {/* The dawn ahead warms the edges. */}
      <directionalLight position={[14, 6, -80]} intensity={1.0} color="#ffc9a0" />
    </>
  )
}

export interface SceneProps {
  /** Fewer fog layers on small or touch devices. */
  lite: boolean
  /** Freeze drift and camera motion (prefers-reduced-motion). */
  still: boolean
  paused: boolean
  onReady: () => void
  onLost: () => void
}

export default function Scene({ lite, still, paused, onReady, onLost }: SceneProps) {
  const uniforms = useMemo(() => createUniforms(), [])
  const lights = useMemo(() => airfieldLights(), [])
  const start = POSES[sceneTargets.view]
  return (
    <Canvas
      flat
      dpr={lite ? [1, 1.25] : [1, 1.6]}
      frameloop={paused ? 'never' : 'always'}
      gl={{ antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false }}
      camera={{ fov: 52, near: 0.3, far: 900, position: start.position }}
      onCreated={({ gl }) => {
        gl.setClearColor('#050714')
        gl.domElement.addEventListener('webglcontextlost', onLost, { once: true })
        onReady()
      }}
      aria-hidden="true"
      tabIndex={-1}
    >
      <Driver uniforms={uniforms} still={still} />
      <Sky uniforms={uniforms} />
      <Ground uniforms={uniforms} />
      <LightPoints uniforms={uniforms} lights={lights} />
      <HourLights uniforms={uniforms} />
      <Lighting />
      <Aircraft uniforms={uniforms} still={still} />
      <Effects uniforms={uniforms} lite={lite} />
    </Canvas>
  )
}
