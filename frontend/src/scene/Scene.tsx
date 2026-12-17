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
  beamFragment,
  beamVertex,
  finalShader,
  fogFragment,
  fogVertex,
  groundFragment,
  groundVertex,
  lightsFragment,
  lightsVertex,
  motesFragment,
  motesVertex,
  skyFragment,
  skyVertex,
} from './shaders'
import { sceneTargets, type SceneView } from './store'

// Clear air is the dark of the night; dense fog is silver.
const CLEAR_FOG = new THREE.Color('#0c1219')
const DENSE_FOG = new THREE.Color('#8a96a3')
const HOUR_COUNT = 48
const HOUR_SPACING = 6.5
const HOUR_START_Z = -6
const TOWER: [number, number, number] = [26, 12, -78]

/** Uniform objects shared by every material so one update per frame drives the whole scene. */
function createUniforms() {
  return {
    uTime: { value: 0 },
    uFog: { value: sceneTargets.fog },
    uBurst: { value: 0 },
    uDensity: { value: 0.01 },
    uFogColor: { value: new THREE.Color() },
    uPointer: { value: new THREE.Vector2(-9999, -9999) },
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
  const fog = useMemo(() => new THREE.FogExp2(0x000000, 0.01), [])

  useEffect(() => {
    scene.fog = fog
    return () => {
      scene.fog = null
    }
  }, [scene, fog])

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const ratio = gl.getPixelRatio()
      pointer.current.x = (event.clientX / window.innerWidth) * 2 - 1
      pointer.current.y = (event.clientY / window.innerHeight) * 2 - 1
      uniforms.uPointer.value.set(event.clientX * ratio, (window.innerHeight - event.clientY) * ratio)
    }
    const onLeave = () => uniforms.uPointer.value.set(-9999, -9999)
    window.addEventListener('pointermove', onMove, { passive: true })
    document.addEventListener('pointerleave', onLeave)
    return () => {
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerleave', onLeave)
    }
  }, [gl, uniforms])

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
    sceneTargets.burst *= Math.exp(-dt * 1.4)
    uniforms.uBurst.value = damp(uniforms.uBurst.value, sceneTargets.burst, 5, dt)
    uniforms.uActive.value = sceneTargets.activeHour
    const amount = damp(uniforms.uFog.value, sceneTargets.fog, still ? 50 : 1.1, dt)
    uniforms.uFog.value = amount
    const effective = amount
    // Visibility falls from about 600 units when clear to about 30 in dense fog.
    uniforms.uDensity.value = 0.0029 * Math.pow(20, Math.pow(effective, 0.75))
    uniforms.uFogColor.value.copy(CLEAR_FOG).lerp(DENSE_FOG, Math.pow(effective, 0.8))
    fog.color.copy(uniforms.uFogColor.value)
    fog.density = uniforms.uDensity.value

    const pose = POSES[sceneTargets.view]
    const t = uniforms.uTime.value
    const lambda = still ? 50 : 1.5
    scroll.current = damp(scroll.current, still ? 0 : sceneTargets.scroll, 3, dt)
    const s = scroll.current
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

/** Bloom on the HDR lights, then a lens pass. Replaces the default render call. */
function Effects({ uniforms, lite }: { uniforms: Uniforms; lite: boolean }) {
  const { gl, scene, camera, size } = useThree()
  const stack = useMemo(() => {
    const composer = new EffectComposer(gl)
    composer.addPass(new RenderPass(scene, camera))
    const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.55, 1.0)
    composer.addPass(bloom)
    const final = new ShaderPass(finalShader)
    composer.addPass(final)
    return { composer, bloom, final }
  }, [gl, scene, camera])

  useEffect(() => {
    stack.composer.setPixelRatio(gl.getPixelRatio())
    stack.composer.setSize(size.width, size.height)
  }, [stack, gl, size])
  useEffect(() => () => stack.composer.dispose(), [stack])

  useFrame(() => {
    const u = stack.final.uniforms as { uTime: { value: number } }
    u.uTime.value = uniforms.uTime.value
    // Fog scatters light, so the glow spreads as it thickens.
    stack.bloom.strength = (lite ? 0.22 : 0.28) + uniforms.uFog.value * 0.12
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
  /** >= 0: sequenced strobe; -1: steady; <= -2: slow beacon. */
  phase: number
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
  const add = (x: number, y: number, z: number, color: Rgb, size: number, phase = -1) =>
    lights.push({ position: [x, y, z], color, size, phase })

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
  // Approach lighting: centreline bars, a wide crossbar, red side rows and sequenced strobes.
  for (let z = 6; z <= 84; z += 6) {
    for (let x = -0.8; x <= 0.81; x += 0.4) add(x, 0.25 + z * 0.012, z, WHITE, 0.42)
    if (z <= 30) {
      for (const x of [1.7, 2.1, 2.5]) {
        add(x, 0.25, z, RED, 0.4)
        add(-x, 0.25, z, RED, 0.4)
      }
    }
    if (z >= 30) add(0, 0.4 + z * 0.012, z, COOL, 1.5, (84 - z) / 6)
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
  add(TOWER[0], TOWER[1] + 1.2, TOWER[2], RED, 1.8, -2)
  add(-70, 9, -210, RED, 1.6, -3)
  add(120, 11, -260, RED, 1.6, -4)
  return lights
}

/** One pair of runway edge lights per forecast hour: hour 1 at the threshold, hour 48 far away. */
function hourLights(): LightSpec[] {
  const lights: LightSpec[] = []
  for (let hour = 0; hour < HOUR_COUNT; hour++) {
    const z = HOUR_START_Z - hour * HOUR_SPACING
    lights.push({ position: [-2.75, 0.14, z], color: WHITE, size: 0.55, phase: -1, hour })
    lights.push({ position: [2.75, 0.14, z], color: WHITE, size: 0.55, phase: -1, hour })
  }
  return lights
}

function lightGeometry(lights: LightSpec[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  const n = lights.length
  const position = new Float32Array(n * 3)
  const color = new Float32Array(n * 3)
  const size = new Float32Array(n)
  const phase = new Float32Array(n)
  const hour = new Float32Array(n)
  lights.forEach((light, i) => {
    position.set(light.position, i * 3)
    color.set(light.color, i * 3)
    size[i] = light.size
    phase[i] = light.phase
    hour[i] = light.hour ?? -1
  })
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3))
  geometry.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1))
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

function FogBanks({ uniforms, count, octaves }: { uniforms: Uniforms; count: number; octaves: number }) {
  const banks = useMemo(() => {
    const random = seeded(21)
    const fragmentShader = fogFragment(octaves)
    return Array.from({ length: count }, (_, i) => {
      const s = i / Math.max(1, count - 1)
      const z = 58 - s * 290
      const material = new THREE.ShaderMaterial({
        vertexShader: fogVertex,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          ...uniforms,
          uSeed: { value: random() * 10 },
          uSpeed: { value: (0.012 + random() * 0.022) * (i % 2 === 0 ? 1 : -1) },
          uAlpha: { value: 0.5 + random() * 0.3 },
        },
      })
      return { z, y: 2.6 + random() * 2.4, height: 10 + random() * 7, material }
    })
  }, [uniforms, count, octaves])
  useEffect(() => () => banks.forEach((bank) => bank.material.dispose()), [banks])
  return (
    <>
      {banks.map((bank, i) => (
        <mesh key={i} position={[0, bank.y, bank.z]} material={bank.material} renderOrder={i + 10}>
          <planeGeometry args={[190, bank.height]} />
        </mesh>
      ))}
    </>
  )
}

function Motes({ uniforms, count }: { uniforms: Uniforms; count: number }) {
  const geometry = useMemo(() => {
    const random = seeded(99)
    const position = new Float32Array(count * 3)
    const seed = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      position[i * 3] = (random() - 0.5) * 60
      position[i * 3 + 1] = random() * 9
      position[i * 3 + 2] = 60 - random() * 260
      seed[i] = random()
    }
    const buffer = new THREE.BufferGeometry()
    buffer.setAttribute('position', new THREE.BufferAttribute(position, 3))
    buffer.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
    return buffer
  }, [count])
  useDispose(geometry)
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: motesVertex,
        fragmentShader: motesFragment,
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [uniforms],
  )
  useDispose(material)
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={40} />
}

/** A cone of light with its tip at the origin, pointing along -Z. */
function useBeam(uniforms: Uniforms, length: number, radius: number, color: string, power: number) {
  const geometry = useMemo(() => {
    const cone = new THREE.ConeGeometry(radius, length, 28, 1, true)
    cone.translate(0, -length / 2, 0)
    cone.rotateX(Math.PI / 2)
    return cone
  }, [length, radius])
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: beamVertex,
        fragmentShader: beamFragment,
        uniforms: {
          ...uniforms,
          uBeamColor: { value: new THREE.Color(color) },
          uBeamPower: { value: power },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    [uniforms, color, power],
  )
  useDispose(geometry)
  useDispose(material)
  return { geometry, material }
}

/** The airport beacon: a white and a green shaft sweeping round, visible only in fog. */
function Beacon({ uniforms }: { uniforms: Uniforms }) {
  const group = useRef<THREE.Group>(null)
  const white = useBeam(uniforms, 110, 6, '#dfeaff', 0.1)
  const green = useBeam(uniforms, 110, 6, '#9dffc4', 0.08)
  useFrame(() => {
    if (group.current) group.current.rotation.y = uniforms.uTime.value * 0.18
  })
  return (
    <group ref={group} position={TOWER}>
      <mesh geometry={white.geometry} material={white.material} rotation={[0.05, 0, 0]} renderOrder={30} />
      <mesh
        geometry={green.geometry}
        material={green.material}
        rotation={[0.05, Math.PI, 0]}
        renderOrder={30}
      />
    </group>
  )
}

/** Where the mouse is, -1..1 on each axis; shared by the camera and the aircraft. */
const pointerState = { x: 0, y: 0 }

function cabinLights(): LightSpec[] {
  const lights: LightSpec[] = [
    // Navigation lights: small and steady. Nothing on the aircraft strobes.
    { position: [-3.38, 0.14, 0.72], color: [0.42, 0.05, 0.04], size: 0.07, phase: -1 },
    { position: [3.38, 0.14, 0.72], color: [0.06, 0.4, 0.18], size: 0.07, phase: -1 },
    { position: [0, 1.6, 3.4], color: [0.3, 0.33, 0.36], size: 0.06, phase: -1 },
  ]
  // A row of lit cabin windows down each side.
  for (let z = -2.1; z <= 1.75; z += 0.17) {
    // Dim: seen end-on the row overlaps itself and would add up to a bright blob.
    lights.push({ position: [-0.373, 0.09, z], color: [0.09, 0.075, 0.05], size: 0.035, phase: -1 })
    lights.push({ position: [0.373, 0.09, z], color: [0.09, 0.075, 0.05], size: 0.035, phase: -1 })
  }
  return lights
}

/** Aircraft position and attitude for a view, given scroll progress and time. */
function aircraftPose(view: SceneView, s: number, t: number) {
  const bob = Math.sin(t * 0.6) * 0.12
  if (view === 'forecast') {
    // Just ahead of the camera on the approach; it settles onto the centreline and touches
    // down as the page reaches the bottom.
    const flare = Math.max(0, 1 - s * 1.15)
    return { x: 3.0 * flare, y: 0.86 + 3.5 * flare + bob * flare, z: 44.5 - 159 * s, pitch: 0.035 + 0.05 * (1 - flare), free: flare }
  }
  if (view === 'replay') {
    // On final, coming towards the camera that looks back up the approach.
    return { x: -0.6, y: 5.2 - 2.6 * s + bob, z: 46 - 26 * s, pitch: 0.05, free: 1 }
  }
  // Lined up on the runway, waiting.
  return { x: 0, y: 0.86, z: -5, pitch: 0, free: 0 }
}

/** The airliner: the one solid object in the scene, lit properly and always in view. */
function Aircraft({ uniforms, still }: { uniforms: Uniforms; still: boolean }) {
  const plane = useMemo(() => buildAirliner(), [])
  useEffect(() => () => plane.dispose(), [plane])
  const lights = useMemo(() => cabinLights(), [])
  const scroll = useRef(sceneTargets.scroll)
  const roll = useRef(0)

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1)
    const group = plane.group
    scroll.current = damp(scroll.current, still ? 0 : sceneTargets.scroll, 3, dt)
    const pose = aircraftPose(sceneTargets.view, scroll.current, uniforms.uTime.value)
    // On a tall, narrow screen there is no room to the side: keep the aircraft near the
    // centre and lower, under the headline.
    const portrait = state.size.width < state.size.height
    const lambda = still ? 50 : 1.3
    group.position.x = damp(group.position.x, portrait ? pose.x * 0.2 : pose.x, lambda, dt)
    group.position.y = damp(group.position.y, portrait ? pose.y - 1.5 * pose.free : pose.y, lambda, dt)
    group.position.z = damp(group.position.z, pose.z, 2.4, dt)
    // It banks and yaws a little towards the pointer while airborne.
    const lean = still ? 0 : pointerState.x * pose.free
    roll.current = damp(roll.current, -lean * 0.32, 2, dt)
    group.rotation.set(
      damp(group.rotation.x, pose.pitch - (still ? 0 : pointerState.y * 0.05 * pose.free), 2, dt),
      damp(group.rotation.y, -lean * 0.12, 2, dt),
      roll.current,
    )
  })

  return (
    <primitive object={plane.group} position={[3.3, 5, 44.5]} scale={1.3}>
      <LightPoints uniforms={uniforms} lights={lights} />
    </primitive>
  )
}

/** Moonlight, a warm rim from the dawn ahead, and soft reflections for the painted metal. */
function Lighting() {
  const { gl, scene } = useThree()
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl)
    const room = new RoomEnvironment()
    const environment = pmrem.fromScene(room, 0.04).texture
    scene.environment = environment
    scene.environmentIntensity = 0.35
    return () => {
      scene.environment = null
      environment.dispose()
      room.dispose()
      pmrem.dispose()
    }
  }, [gl, scene])
  return (
    <>
      <hemisphereLight args={['#c3d2e2', '#2c3138', 0.9]} />
      {/* Moonlight from above and behind the camera, so the side facing us is lit. */}
      <directionalLight position={[-30, 50, 60]} intensity={1.15} color="#dbe7ff" />
      {/* The dawn ahead catches the edges. */}
      <directionalLight position={[10, 4, -80]} intensity={0.55} color="#ffc08e" />
    </>
  )
}

export interface SceneProps {
  /** Fewer fog layers and particles on small or touch devices. */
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
        gl.setClearColor('#06080a')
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
      <Beacon uniforms={uniforms} />
      <Lighting />
      <Aircraft uniforms={uniforms} still={still} />
      <FogBanks uniforms={uniforms} count={lite ? 7 : 12} octaves={lite ? 3 : 4} />
      <Motes uniforms={uniforms} count={lite ? 260 : 700} />
      <Effects uniforms={uniforms} lite={lite} />
    </Canvas>
  )
}
