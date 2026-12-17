/**
 * The WebGL backdrop: a runway at Delhi airport before dawn. Fog thickness follows the fog
 * probability the current screen is showing, so the scene is a picture of the forecast.
 */
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import {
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

const CLEAR_FOG = new THREE.Color('#16263c')
const DENSE_FOG = new THREE.Color('#8fa2b8')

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
  }
}
type Uniforms = ReturnType<typeof createUniforms>

interface ViewPose {
  position: [number, number, number]
  target: [number, number, number]
}

const POSES: Record<SceneView, ViewPose> = {
  forecast: { position: [0, 3.4, 46], target: [0, 0.6, -30] },
  trip: { position: [-7.5, 1.5, 20], target: [1.5, 1.3, -40] },
  assistant: { position: [9, 7.5, 36], target: [-2, 0, -40] },
  replay: { position: [4.4, 1.9, -8], target: [-1.2, 3.2, 60] },
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt))
}

function Driver({ uniforms, still }: { uniforms: Uniforms; still: boolean }) {
  const { camera, size, gl, scene } = useThree()
  const pointer = useRef({ x: 0, y: 0 })
  const look = useRef(new THREE.Vector3(...POSES[sceneTargets.view].target))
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
    const amount = damp(uniforms.uFog.value, sceneTargets.fog, still ? 50 : 1.1, dt)
    uniforms.uFog.value = amount
    const effective = Math.min(1, amount + uniforms.uBurst.value * 0.25)
    // Visibility falls from about 600 units when clear to about 30 in dense fog.
    uniforms.uDensity.value = 0.0029 * Math.pow(20, Math.pow(effective, 0.75))
    uniforms.uFogColor.value.copy(CLEAR_FOG).lerp(DENSE_FOG, Math.pow(effective, 0.8))
    fog.color.copy(uniforms.uFogColor.value)
    fog.density = uniforms.uDensity.value

    const pose = POSES[sceneTargets.view]
    const t = uniforms.uTime.value
    const parallaxX = still ? 0 : pointer.current.x * 0.9
    const parallaxY = still ? 0 : -pointer.current.y * 0.35
    const lambda = still ? 50 : 1.5
    camera.position.x = damp(camera.position.x, pose.position[0] + parallaxX, lambda, dt)
    camera.position.y = damp(
      camera.position.y,
      pose.position[1] + parallaxY + Math.sin(t * 0.35) * 0.08,
      lambda,
      dt,
    )
    camera.position.z = damp(camera.position.z, pose.position[2], lambda, dt)
    look.current.x = damp(look.current.x, pose.target[0], lambda, dt)
    look.current.y = damp(look.current.y, pose.target[1], lambda, dt)
    look.current.z = damp(look.current.z, pose.target[2], lambda, dt)
    camera.lookAt(look.current)
  })
  return null
}

function useDispose(resource: { dispose: () => void }): void {
  useEffect(() => () => resource.dispose(), [resource])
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

interface LightSpec {
  position: [number, number, number]
  color: [number, number, number]
  size: number
  /** >= 0: sequenced strobe; -1: steady; <= -2: slow beacon. */
  phase: number
}

const WHITE: [number, number, number] = [1, 0.95, 0.84]
const COOL: [number, number, number] = [0.86, 0.94, 1]
const RED: [number, number, number] = [1, 0.16, 0.12]
const GREEN: [number, number, number] = [0.2, 1, 0.5]
const AMBER: [number, number, number] = [1, 0.66, 0.22]
const BLUE: [number, number, number] = [0.25, 0.45, 1]

function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

/** Runway, approach, taxiway and distant terminal lights, laid out like a real airfield. */
function airfieldLights(): LightSpec[] {
  const lights: LightSpec[] = []
  const add = (
    x: number,
    y: number,
    z: number,
    color: [number, number, number],
    size: number,
    phase = -1,
  ) => lights.push({ position: [x, y, z], color, size, phase })

  for (let z = 0; z >= -320; z -= 6) {
    const color = z < -260 ? AMBER : WHITE
    add(-2.75, 0.12, z, color, 0.5)
    add(2.75, 0.12, z, color, 0.5)
  }
  for (let z = -3, i = 0; z >= -320; z -= 3, i++) {
    add(0, 0.05, z, z < -230 && i % 2 === 0 ? RED : COOL, 0.26)
  }
  for (let x = -2.6; x <= 2.61; x += 0.4) {
    add(x, 0.1, 0.4, GREEN, 0.5)
    add(x, 0.1, -320.4, RED, 0.5)
  }
  for (let z = -4; z >= -88; z -= 6) {
    for (const x of [0.9, 1.2, 1.5]) {
      add(x, 0.04, z, WHITE, 0.2)
      add(-x, 0.04, z, WHITE, 0.2)
    }
  }
  // Approach lighting: centreline bars, a wide crossbar, red side rows and sequenced strobes.
  for (let z = 6, i = 0; z <= 84; z += 6, i++) {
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
    add(x, 0.3 + random() * random() * 9, z, warm < 0.6 ? AMBER : warm < 0.9 ? WHITE : COOL, 0.5 + random() * 0.9)
  }
  // Control tower beacon and obstruction lights.
  add(44, 13, -150, RED, 2.2, -2)
  add(44, 9.5, -150, WHITE, 0.9)
  add(-70, 9, -210, RED, 1.6, -3)
  add(120, 11, -260, RED, 1.6, -4)
  return lights
}

function lightGeometry(lights: LightSpec[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  const n = lights.length
  const position = new Float32Array(n * 3)
  const color = new Float32Array(n * 3)
  const size = new Float32Array(n)
  const phase = new Float32Array(n)
  lights.forEach((light, i) => {
    position.set(light.position, i * 3)
    color.set(light.color, i * 3)
    size[i] = light.size
    phase[i] = light.phase
  })
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3))
  geometry.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1))
  return geometry
}

function LightPoints({ uniforms, lights }: { uniforms: Uniforms; lights: LightSpec[] }) {
  const geometry = useMemo(() => lightGeometry(lights), [lights])
  useDispose(geometry)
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
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={5} />
}

function FogBanks({ uniforms, count, octaves }: { uniforms: Uniforms; count: number; octaves: number }) {
  const banks = useMemo(() => {
    const random = seeded(21)
    const fragmentShader = fogFragment(octaves)
    return Array.from({ length: count }, (_, i) => {
      const s = i / Math.max(1, count - 1)
      const z = 58 - s * 230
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
      position[i * 3 + 2] = 50 - random() * 110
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

const AIRCRAFT_LIGHTS: LightSpec[] = [
  { position: [-2.7, 0.05, 0.35], color: RED, size: 0.7, phase: -1 },
  { position: [2.7, 0.05, 0.35], color: GREEN, size: 0.7, phase: -1 },
  { position: [0, 0.95, 1.9], color: COOL, size: 1.3, phase: 0 },
  { position: [0, -0.32, 0], color: RED, size: 1.1, phase: -2 },
  { position: [-0.9, -0.1, -0.4], color: COOL, size: 2.6, phase: -1 },
  { position: [0.9, -0.1, -0.4], color: COOL, size: 2.6, phase: -1 },
]

/** A simple airliner silhouette that lands out of the fog every so often. */
function Aircraft({ uniforms }: { uniforms: Uniforms }) {
  const group = useRef<THREE.Group>(null)
  const material = useMemo(() => new THREE.MeshBasicMaterial({ color: '#0d1727' }), [])
  useDispose(material)

  useFrame(() => {
    const plane = group.current
    if (!plane) return
    const period = 44
    const t = (uniforms.uTime.value % period) / period
    const flying = t < 0.62
    plane.visible = flying
    if (!flying) return
    const s = t / 0.62
    // Fast on approach, slowing after touchdown.
    const eased = s < 0.55 ? s : 0.55 + (1 - Math.pow(1 - (s - 0.55) / 0.45, 2)) * 0.45 * 0.7
    const z = 150 - eased * 420
    const touchdown = -22
    const height = z > touchdown ? 0.62 + (z - touchdown) * 0.085 : 0.62
    plane.position.set(0, height, z)
    plane.rotation.x = z > touchdown ? 0.06 : Math.max(0, 0.06 - (touchdown - z) * 0.004)
  })

  return (
    <group ref={group} visible={false}>
      <mesh material={material} rotation={[Math.PI / 2, 0, 0]}>
        <capsuleGeometry args={[0.3, 3.4, 6, 14]} />
      </mesh>
      <mesh material={material} position={[-1.35, -0.06, 0.25]} rotation={[0, -0.32, 0.04]}>
        <boxGeometry args={[2.8, 0.06, 0.72]} />
      </mesh>
      <mesh material={material} position={[1.35, -0.06, 0.25]} rotation={[0, 0.32, -0.04]}>
        <boxGeometry args={[2.8, 0.06, 0.72]} />
      </mesh>
      <mesh material={material} position={[0, 0.08, 1.75]}>
        <boxGeometry args={[1.9, 0.05, 0.42]} />
      </mesh>
      <mesh material={material} position={[0, 0.55, 1.75]} rotation={[-0.35, 0, 0]}>
        <boxGeometry args={[0.06, 0.95, 0.6]} />
      </mesh>
      {[-1, 1].map((side) => (
        <mesh
          key={side}
          material={material}
          position={[side * 0.95, -0.26, 0.05]}
          rotation={[Math.PI / 2, 0, 0]}
        >
          <cylinderGeometry args={[0.15, 0.13, 0.62, 10]} />
        </mesh>
      ))}
      <LightPoints uniforms={uniforms} lights={AIRCRAFT_LIGHTS} />
    </group>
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
      gl={{ antialias: !lite, alpha: false, powerPreference: 'high-performance', stencil: false }}
      camera={{ fov: 52, near: 0.3, far: 900, position: start.position }}
      onCreated={({ gl }) => {
        gl.setClearColor('#050b15')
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
      <Aircraft uniforms={uniforms} />
      <FogBanks uniforms={uniforms} count={lite ? 6 : 10} octaves={lite ? 3 : 4} />
      <Motes uniforms={uniforms} count={lite ? 220 : 520} />
    </Canvas>
  )
}
