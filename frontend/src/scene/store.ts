/**
 * Shared state between the React screens and the WebGL backdrop. Screens set targets (how
 * foggy, which camera view); the scene reads them every frame and eases towards them, so no
 * React re-render is needed on the 3D side.
 */
export type SceneView = 'forecast' | 'trip' | 'assistant' | 'replay'

export interface SceneTargets {
  /** 0 = clear night, 1 = dense fog. */
  fog: number
  view: SceneView
  /** Short-lived extra fog that rolls through on screen changes. */
  burst: number
}

export const sceneTargets: SceneTargets = { fog: 0.35, view: 'forecast', burst: 0 }

/** Map a fog probability to scene fog so that "high" (>= 30%) already looks dense. */
export function fogFromProbability(probability: number): number {
  const p = Math.min(1, Math.max(0, probability))
  return Math.min(1, 0.12 + 1.15 * Math.sqrt(p))
}

export function setSceneFog(probability: number): void {
  sceneTargets.fog = fogFromProbability(probability)
}

export function setSceneView(view: SceneView): void {
  if (sceneTargets.view !== view) sceneTargets.burst = 1
  sceneTargets.view = view
}
