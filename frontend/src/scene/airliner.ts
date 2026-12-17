/**
 * A procedural airliner: no model file to download, just geometry built from a few profiles.
 * The nose points along -Z, up is +Y and the right wing is +X. About 7 units long.
 */
import * as THREE from 'three'

export interface Airliner {
  group: THREE.Group
  dispose: () => void
}

/** A swept, tapered flying surface lying in the XZ plane. `side` is +1 (right) or -1 (left). */
function surface(
  side: number,
  rootX: number,
  tipX: number,
  rootLead: number,
  rootTrail: number,
  tipLead: number,
  tipTrail: number,
  thickness: number,
): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  shape.moveTo(side * rootX, rootLead)
  shape.lineTo(side * tipX, tipLead)
  shape.lineTo(side * tipX, tipTrail)
  shape.lineTo(side * rootX, rootTrail)
  shape.closePath()
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.45,
    bevelSize: 0.03,
    bevelSegments: 2,
  })
  // Drawn in XY with thickness along Z; lay it flat so the chord runs along Z.
  geometry.translate(0, 0, -thickness / 2)
  geometry.rotateX(Math.PI / 2)
  return geometry
}

export function buildAirliner(): Airliner {
  const group = new THREE.Group()
  const disposables: { dispose: () => void }[] = []
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item)
    return item
  }

  const paint = track(
    new THREE.MeshPhysicalMaterial({
      color: '#e2dfd8',
      roughness: 0.5,
      metalness: 0.12,
      clearcoat: 0.2,
      clearcoatRoughness: 0.5,
      envMapIntensity: 0.55,
    }),
  )
  const belly = track(
    new THREE.MeshStandardMaterial({ color: '#8d949b', roughness: 0.5, metalness: 0.3, envMapIntensity: 0.5 }),
  )
  const dark = track(
    new THREE.MeshStandardMaterial({ color: '#07090b', roughness: 0.25, metalness: 0.7, envMapIntensity: 0.8 }),
  )
  const glass = track(
    new THREE.MeshStandardMaterial({
      color: '#0b0e12',
      roughness: 0.2,
      metalness: 0.6,
      envMapIntensity: 0.9,
      side: THREE.DoubleSide,
    }),
  )
  const livery = track(
    new THREE.MeshStandardMaterial({ color: '#cfae72', roughness: 0.7, metalness: 0.05, envMapIntensity: 0.5 }),
  )

  const add = (geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
    const mesh = new THREE.Mesh(track(geometry), material)
    group.add(mesh)
    return mesh
  }

  // Fuselage: a profile of radius against length, spun round the long axis.
  const profile: [number, number][] = [
    [0.0, -3.45],
    [0.09, -3.38],
    [0.19, -3.2],
    [0.28, -2.9],
    [0.34, -2.45],
    [0.365, -1.8],
    [0.37, -0.6],
    [0.37, 1.1],
    [0.345, 1.8],
    [0.28, 2.5],
    [0.18, 3.1],
    [0.09, 3.5],
    [0.0, 3.62],
  ]
  const fuselage = new THREE.LatheGeometry(
    profile.map(([radius, along]) => new THREE.Vector2(radius, along)),
    36,
  )
  fuselage.rotateX(Math.PI / 2)
  add(fuselage, paint)

  // Flight-deck windows: a dark band wrapped over the nose.
  // It is a strip of the same surface of revolution, a hair proud of the skin, covering the
  // upper part of the nose only.
  const visor = new THREE.LatheGeometry(
    [new THREE.Vector2(0.279, -2.93), new THREE.Vector2(0.293, -2.84), new THREE.Vector2(0.304, -2.76)],
    24,
    Math.PI - 1.05,
    2.1,
  )
  visor.rotateX(Math.PI / 2)
  add(visor, glass)

  // Wings with a little dihedral, and winglets.
  for (const side of [1, -1]) {
    const wing = add(surface(side, 0.3, 3.35, -0.95, 0.62, 0.62, 1.0, 0.075), paint)
    wing.position.set(0, -0.14, -0.1)
    wing.rotation.z = side * 0.075
    const winglet = add(new THREE.BoxGeometry(0.035, 0.5, 0.34), livery)
    winglet.position.set(side * 3.36, 0.35, 0.74)
    winglet.rotation.set(-0.3, 0, side * -0.22)

    const tailplane = add(surface(side, 0.12, 1.4, 2.55, 3.25, 3.12, 3.42, 0.05), paint)
    tailplane.position.set(0, 0.14, 0)
    tailplane.rotation.z = side * 0.09

    // Engine under the wing: nacelle, dark intake, a thin ring in the livery colour, pylon.
    const nacelle = new THREE.CylinderGeometry(0.215, 0.165, 0.92, 28, 1, false)
    nacelle.rotateX(-Math.PI / 2)
    add(nacelle, belly).position.set(side * 1.28, -0.47, -0.42)
    const intake = new THREE.CircleGeometry(0.19, 28)
    intake.rotateY(Math.PI)
    add(intake, dark).position.set(side * 1.28, -0.47, -0.885)
    const ring = new THREE.TorusGeometry(0.205, 0.016, 10, 36)
    add(ring, livery).position.set(side * 1.28, -0.47, -0.87)
    add(new THREE.BoxGeometry(0.05, 0.2, 0.55), belly).position.set(side * 1.28, -0.24, -0.25)
  }

  // Fin: drawn side-on, then turned to stand on the centreline.
  const finShape = new THREE.Shape()
  finShape.moveTo(2.15, 0.22)
  finShape.lineTo(3.12, 1.55)
  finShape.lineTo(3.5, 1.55)
  finShape.lineTo(3.42, 0.16)
  finShape.closePath()
  const fin = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.06,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 2,
  })
  fin.translate(0, 0, -0.03)
  fin.rotateY(-Math.PI / 2)
  add(fin, livery)

  return { group, dispose: () => disposables.forEach((item) => item.dispose()) }
}
