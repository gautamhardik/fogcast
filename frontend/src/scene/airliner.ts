/**
 * A procedural twin-engine airliner: no model file to download. The fuselage is a body of
 * revolution with a drooped nose and an upswept tail, painted from a generated texture
 * (windows, doors, flight deck glazing, a cheat line). Wings, tailplane and fin are lofted
 * from aerofoil sections. The nose points along -Z, up is +Y, the right wing is +X, and the
 * aircraft is about 7.2 units long with its wheels 0.66 below the centreline.
 */
import * as THREE from 'three'

export interface Airliner {
  group: THREE.Group
  /** The two fan spinners, for turning. */
  fans: THREE.Object3D[]
  dispose: () => void
}

const LENGTH = 7.2
const NOSE_Z = -LENGTH / 2
const RADIUS = 0.37
const NOSE_LENGTH = 1.15
const TAIL_START = 1.15

/** Fuselage radius at a station along its length. */
function radiusAt(z: number): number {
  if (z < NOSE_Z + NOSE_LENGTH) {
    const t = (NOSE_Z + NOSE_LENGTH - z) / NOSE_LENGTH
    return RADIUS * Math.pow(Math.max(0, 1 - t * t), 0.62)
  }
  if (z > TAIL_START) {
    const t = (z - TAIL_START) / (LENGTH / 2 - TAIL_START)
    return RADIUS * (1 - Math.pow(t, 1.7)) + 0.035 * t
  }
  return RADIUS
}

/** The nose droops a little and the tail cone sweeps up, as on a real airliner. */
function axisAt(z: number): number {
  const lost = RADIUS - radiusAt(z)
  return z > TAIL_START ? lost * 0.78 : -lost * 0.3
}

function fuselageGeometry(): THREE.BufferGeometry {
  const rings = 72
  const around = 48
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let i = 0; i <= rings; i++) {
    const v = i / rings
    // Closer rings at the two ends, where the shape changes fastest.
    const eased = 0.5 - 0.5 * Math.cos(Math.PI * v)
    const z = NOSE_Z + LENGTH * (0.35 * v + 0.65 * eased)
    const radius = radiusAt(z)
    for (let j = 0; j <= around; j++) {
      const u = j / around
      const angle = u * Math.PI * 2
      // u = 0 is the keel, 0.25 the right side, 0.5 the crown, 0.75 the left side.
      positions.push(radius * Math.sin(angle), -radius * Math.cos(angle) + axisAt(z), z)
      uvs.push(u, (z - NOSE_Z) / LENGTH)
    }
  }
  const row = around + 1
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < around; j++) {
      const a = i * row + j
      indices.push(a, a + 1, a + row, a + 1, a + row + 1, a + row)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** Paint and night-lighting maps for the fuselage, drawn on canvases. */
function fuselageTextures(): { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const width = 512
  const height = 2048
  const make = () => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    return { canvas, ctx: canvas.getContext('2d') }
  }
  const paint = make()
  const light = make()
  const X = (u: number) => u * width
  // Canvas row 0 is the top of the image, which maps to v = 1: the tail.
  const Y = (z: number) => (1 - (z - NOSE_Z) / LENGTH) * height
  const span = (zLength: number) => (zLength / LENGTH) * height
  const girth = (arc: number) => (arc / (2 * Math.PI * RADIUS)) * width

  const p = paint.ctx
  const g = light.ctx
  if (p && g) {
    p.fillStyle = '#eeece8'
    p.fillRect(0, 0, width, height)
    // Grey underside, blended in.
    const belly = p.createLinearGradient(0, 0, width, 0)
    belly.addColorStop(0, '#9aa1ab')
    belly.addColorStop(0.1, '#9aa1ab')
    belly.addColorStop(0.16, '#eeece8')
    belly.addColorStop(0.84, '#eeece8')
    belly.addColorStop(0.9, '#9aa1ab')
    belly.addColorStop(1, '#9aa1ab')
    p.fillStyle = belly
    p.fillRect(0, 0, width, height)
    // Faint skin joints.
    p.fillStyle = 'rgb(40 48 64 / 0.07)'
    for (let z = NOSE_Z + 0.5; z < LENGTH / 2; z += 0.52) p.fillRect(0, Y(z), width, 1.5)

    g.fillStyle = '#000'
    g.fillRect(0, 0, width, height)

    for (const side of [0.25, 0.75]) {
      const towardsCrown = side < 0.5 ? 1 : -1
      // Cheat line under the windows: a dark band with a thin warm one beneath it.
      const line = side - towardsCrown * 0.012
      p.fillStyle = '#1d2c63'
      p.fillRect(X(line) - girth(0.035) / 2, Y(2.55), girth(0.035), span(5.75))
      p.fillStyle = '#d9a257'
      p.fillRect(X(line - towardsCrown * 0.016) - girth(0.012) / 2, Y(2.55), girth(0.012), span(5.75))

      // Cabin windows.
      const row = side + towardsCrown * 0.02
      const w = girth(0.052)
      const h = span(0.04)
      let n = 0
      for (let z = -2.3; z <= 2.05; z += 0.098, n++) {
        const overWing = z > -0.38 && z < -0.2
        if (overWing) continue
        const x = X(row) - w / 2
        const y = Y(z) - h / 2
        p.fillStyle = '#141a29'
        p.beginPath()
        p.roundRect(x, y, w, h, 2.5)
        p.fill()
        // Most windows are lit, some have the blind down.
        const lit = (n * 7 + (side < 0.5 ? 0 : 3)) % 11 !== 0 && (n * 5) % 13 !== 1
        if (lit) {
          g.fillStyle = n % 4 === 0 ? '#ffe6bd' : '#ffd49a'
          g.beginPath()
          g.roundRect(x + 1, y + 1, w - 2, h - 2, 2)
          g.fill()
        }
      }

      // Doors: thin outlines fore and aft.
      p.strokeStyle = 'rgb(40 48 64 / 0.45)'
      p.lineWidth = 1.5
      for (const z of [-2.58, 2.3]) {
        p.strokeRect(X(side + towardsCrown * 0.005) - girth(0.2) / 2, Y(z) - span(0.11) / 2, girth(0.2), span(0.11))
      }
    }

    // Flight deck glazing: six panes wrapped over the nose.
    const front = -3.2
    const back = -2.94
    const panes = [
      [0.372, 0.428],
      [0.436, 0.496],
      [0.504, 0.564],
      [0.572, 0.628],
    ] as const
    for (const [from, to] of panes) {
      const outer = from < 0.43 || to > 0.57
      p.fillStyle = '#0d1220'
      p.beginPath()
      p.moveTo(X(from), Y(outer ? front + 0.08 : front))
      p.lineTo(X(to), Y(outer ? front + 0.08 : front))
      p.lineTo(X(to), Y(back))
      p.lineTo(X(from), Y(back))
      p.closePath()
      p.fill()
      g.fillStyle = '#16202e'
      g.fillRect(X(from), Y(back), X(to) - X(from), Y(front) - Y(back))
    }
  }

  const finish = (canvas: HTMLCanvasElement) => {
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    return texture
  }
  return { map: finish(paint.canvas), glow: finish(light.canvas) }
}

interface Station {
  /** Leading-edge point of the section. */
  origin: THREE.Vector3
  chord: number
  /** Thickness as a share of chord. */
  thickness: number
  /** Unit direction in which the section's thickness is measured. */
  up: THREE.Vector3
  color?: THREE.Color
}

const SECTION_POINTS = 14

/** Points round a symmetric aerofoil, chord along +Z, from the leading edge over the top. */
function section(station: Station): THREE.Vector3[] {
  const half = (x: number) =>
    5 *
    station.thickness *
    station.chord *
    (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4)
  const points: THREE.Vector3[] = []
  const at = (x: number, sign: number) =>
    station.origin
      .clone()
      .add(new THREE.Vector3(0, 0, x * station.chord))
      .addScaledVector(station.up, sign * half(x))
  for (let i = 0; i < SECTION_POINTS; i++) {
    const x = 0.5 - 0.5 * Math.cos((Math.PI * i) / SECTION_POINTS)
    points.push(at(x, 1))
  }
  for (let i = SECTION_POINTS; i > 0; i--) {
    const x = 0.5 - 0.5 * Math.cos((Math.PI * i) / SECTION_POINTS)
    points.push(at(x, -1))
  }
  return points
}

/** A smooth surface through a row of aerofoil sections, closed at the last one. */
function loft(stations: Station[]): THREE.BufferGeometry {
  const rings = stations.map(section)
  const ring = SECTION_POINTS * 2
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  const white = new THREE.Color(1, 1, 1)
  rings.forEach((points, i) => {
    const color = stations[i]?.color ?? white
    for (const point of points) {
      positions.push(point.x, point.y, point.z)
      colors.push(color.r, color.g, color.b)
    }
  })
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < ring; j++) {
      const a = i * ring + j
      const b = i * ring + ((j + 1) % ring)
      indices.push(a, b, a + ring, b, b + ring, a + ring)
    }
  }
  // Close the tip.
  const last = (rings.length - 1) * ring
  for (let j = 1; j < ring - 1; j++) indices.push(last, last + j, last + j + 1)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** Height of the wing's leading edge at a spanwise position. */
const wingY = (x: number) => -0.2 + 0.095 * x

export function buildAirliner(): Airliner {
  const group = new THREE.Group()
  const fans: THREE.Object3D[] = []
  const disposables: { dispose: () => void }[] = []
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item)
    return item
  }
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D = group) => {
    const mesh = new THREE.Mesh(track(geometry), material)
    parent.add(mesh)
    return mesh
  }

  const textures = fuselageTextures()
  track(textures.map)
  track(textures.glow)
  // Every material is matt enough that no highlight can glint as the aircraft turns.
  const skin = track(
    new THREE.MeshStandardMaterial({
      map: textures.map,
      emissiveMap: textures.glow,
      emissive: '#ffffff',
      emissiveIntensity: 0.9,
      roughness: 0.62,
      metalness: 0.05,
      envMapIntensity: 0.7,
    }),
  )
  const surface = track(
    new THREE.MeshStandardMaterial({
      color: '#d9dce1',
      vertexColors: true,
      roughness: 0.6,
      metalness: 0.15,
      envMapIntensity: 0.7,
      side: THREE.DoubleSide,
    }),
  )
  const grey = track(new THREE.MeshStandardMaterial({ color: '#99a0aa', roughness: 0.65, metalness: 0.15 }))
  const cowl = track(new THREE.MeshStandardMaterial({ color: '#e4e2de', roughness: 0.6, metalness: 0.1, side: THREE.DoubleSide }))
  const metal = track(new THREE.MeshStandardMaterial({ color: '#aeb4bd', roughness: 0.5, metalness: 0.55 }))
  const dark = track(new THREE.MeshStandardMaterial({ color: '#0b0d12', roughness: 0.7, metalness: 0.2 }))
  const tyre = track(new THREE.MeshStandardMaterial({ color: '#08090b', roughness: 0.9 }))

  add(fuselageGeometry(), skin)

  // Fairing under the wing root.
  const fairing = add(new THREE.SphereGeometry(1, 28, 16), grey)
  fairing.scale.set(0.44, 0.17, 1.35)
  fairing.position.set(0, -0.31, 0.02)

  const flat = (x: number) => new THREE.Vector3(-Math.sin(0.095) * Math.sign(x || 1), Math.cos(0.095), 0)
  const tailTop = axisAt(2.9)
  // The livery: a dawn gradient up the fin and winglets, indigo at the root to peach.
  const indigo = new THREE.Color('#22327a')
  const rose = new THREE.Color('#c0607f')
  const peach = new THREE.Color('#f2ad78')

  for (const side of [1, -1]) {
    // Wing: root, kink, tip, then three sections that turn up into the winglet.
    const wing: Station[] = [
      { origin: new THREE.Vector3(side * 0.12, wingY(0.12), -1.12), chord: 1.95, thickness: 0.13, up: flat(side) },
      { origin: new THREE.Vector3(side * 1.18, wingY(1.18), -0.46), chord: 1.1, thickness: 0.12, up: flat(side) },
      { origin: new THREE.Vector3(side * 3.26, wingY(3.26), 0.92), chord: 0.42, thickness: 0.1, up: flat(side) },
      {
        origin: new THREE.Vector3(side * 3.4, wingY(3.4) + 0.05, 1.03),
        chord: 0.36,
        thickness: 0.1,
        up: new THREE.Vector3(-side * 0.55, 0.83, 0),
        color: indigo,
      },
      {
        origin: new THREE.Vector3(side * 3.5, wingY(3.4) + 0.28, 1.2),
        chord: 0.26,
        thickness: 0.09,
        up: new THREE.Vector3(-side * 0.95, 0.3, 0),
        color: rose,
      },
      {
        origin: new THREE.Vector3(side * 3.54, wingY(3.4) + 0.6, 1.42),
        chord: 0.13,
        thickness: 0.08,
        up: new THREE.Vector3(-side, 0.1, 0),
        color: peach,
      },
    ]
    add(loft(wing), surface)

    // Flap track fairings under the trailing edge.
    for (const x of [0.78, 1.55, 2.3]) {
      const canoe = add(new THREE.SphereGeometry(1, 12, 8), grey)
      canoe.scale.set(0.035, 0.045, 0.3)
      const t = (x - 0.12) / (3.26 - 0.12)
      canoe.position.set(side * x, wingY(x) - 0.07, -1.12 + 2.04 * t + (1.95 - 1.53 * t) * 0.8)
    }

    // Tailplane.
    add(
      loft([
        { origin: new THREE.Vector3(side * 0.06, tailTop + 0.06, 2.42), chord: 0.9, thickness: 0.1, up: flat(side) },
        { origin: new THREE.Vector3(side * 1.42, tailTop + 0.2, 3.12), chord: 0.32, thickness: 0.09, up: flat(side) },
      ]),
      surface,
    )

    // Engine: cowl, polished lip, fan, spinner, core exhaust and pylon.
    const engine = new THREE.Group()
    engine.position.set(side * 1.26, wingY(1.26) - 0.37, -0.82)
    group.add(engine)
    const cowlProfile = [
      [0.172, -0.56],
      [0.2, -0.62],
      [0.228, -0.57],
      [0.25, -0.38],
      [0.256, -0.1],
      [0.243, 0.2],
      [0.205, 0.44],
      [0.176, 0.5],
    ].map(([radius, z]) => new THREE.Vector2(radius, z))
    const cowlGeometry = new THREE.LatheGeometry(cowlProfile, 40)
    cowlGeometry.rotateX(Math.PI / 2)
    add(cowlGeometry, cowl, engine)
    const lip = new THREE.TorusGeometry(0.2, 0.024, 12, 40)
    add(lip, metal, engine).position.z = -0.6
    const fan = add(new THREE.CircleGeometry(0.19, 32), dark, engine)
    fan.rotation.y = Math.PI
    fan.position.z = -0.46
    const spinner = new THREE.ConeGeometry(0.062, 0.14, 20)
    spinner.rotateX(-Math.PI / 2)
    const cone = add(spinner, metal, engine)
    cone.position.z = -0.52
    fans.push(cone)
    const core = new THREE.LatheGeometry(
      [new THREE.Vector2(0.14, 0.4), new THREE.Vector2(0.118, 0.66), new THREE.Vector2(0.085, 0.82), new THREE.Vector2(0, 1.02)],
      28,
    )
    core.rotateX(Math.PI / 2)
    add(core, metal, engine)
    add(
      loft([
        { origin: new THREE.Vector3(0, 0.2, -0.42), chord: 1.05, thickness: 0.1, up: new THREE.Vector3(1, 0, 0) },
        { origin: new THREE.Vector3(0, 0.42, 0.1), chord: 0.9, thickness: 0.08, up: new THREE.Vector3(1, 0, 0) },
      ]),
      cowl,
      engine,
    )

    // Main landing gear, down for the approach.
    const leg = add(new THREE.CylinderGeometry(0.03, 0.03, 0.34, 10), metal)
    leg.position.set(side * 0.46, -0.4, 0.3)
    for (const offset of [-0.055, 0.055]) {
      const wheel = new THREE.CylinderGeometry(0.11, 0.11, 0.06, 20)
      wheel.rotateZ(Math.PI / 2)
      add(wheel, tyre).position.set(side * 0.46 + offset, -0.55, 0.3)
    }
  }

  // Fin, with a dorsal fillet running forward along the crown.
  add(
    loft([
      { origin: new THREE.Vector3(0, axisAt(1.6) + radiusAt(1.6) - 0.06, 1.35), chord: 2.05, thickness: 0.035, up: new THREE.Vector3(1, 0, 0), color: indigo },
      { origin: new THREE.Vector3(0, axisAt(2.4) + radiusAt(2.4) + 0.12, 2.05), chord: 1.42, thickness: 0.085, up: new THREE.Vector3(1, 0, 0), color: indigo },
      { origin: new THREE.Vector3(0, tailTop + 0.95, 2.62), chord: 1.02, thickness: 0.085, up: new THREE.Vector3(1, 0, 0), color: rose },
      { origin: new THREE.Vector3(0, tailTop + 1.62, 3.08), chord: 0.6, thickness: 0.08, up: new THREE.Vector3(1, 0, 0), color: peach },
    ]),
    surface,
  )

  // Nose gear.
  add(new THREE.CylinderGeometry(0.024, 0.024, 0.36, 10), metal).position.set(0, -0.44, -2.55)
  for (const offset of [-0.04, 0.04]) {
    const wheel = new THREE.CylinderGeometry(0.078, 0.078, 0.045, 18)
    wheel.rotateZ(Math.PI / 2)
    add(wheel, tyre).position.set(offset, -0.582, -2.55)
  }

  return { group, fans, dispose: () => disposables.forEach((item) => item.dispose()) }
}
