/**
 * Shared state between the React screens and the WebGL backdrop. Screens set targets (how
 * foggy, which camera view, which hours to show); the scene reads them every frame and eases
 * towards them, so no React re-render is needed on the 3D side.
 */
export type SceneView = 'forecast' | 'trip' | 'assistant' | 'replay'

export interface SceneTargets {
  /** 0 = clear night, 1 = dense fog. */
  fog: number
  view: SceneView
  /** Short-lived extra fog that rolls through on screen changes. */
  burst: number
  /** Page scroll progress, 0 at the top to 1 at the bottom; the camera flies with it. */
  scroll: number
  /** Hourly fog probabilities shown as the colour of the runway edge lights. */
  hours: number[] | null
  /** Bumped whenever `hours` changes so the scene knows to repaint the lights. */
  hoursVersion: number
  /** Index of the hour being inspected in a chart, or -1. Its lights flash. */
  activeHour: number
}

export const sceneTargets: SceneTargets = {
  fog: 0.35,
  view: 'forecast',
  burst: 0,
  scroll: 0,
  hours: null,
  hoursVersion: 0,
  activeHour: -1,
}

/** Map a fog probability to scene fog so that "high" (>= 30%) already looks dense. */
export function fogFromProbability(probability: number): number {
  const p = Math.min(1, Math.max(0, probability))
  // Capped below 1 so the nearest runway lights stay visible even at the highest risk.
  return Math.min(0.88, 0.12 + 1.1 * Math.sqrt(p))
}

export function setSceneFog(probability: number): void {
  sceneTargets.fog = fogFromProbability(probability)
}

export function setSceneView(view: SceneView): void {
  if (sceneTargets.view !== view) sceneTargets.burst = 1
  sceneTargets.view = view
}

export function setSceneScroll(progress: number): void {
  sceneTargets.scroll = Math.min(1, Math.max(0, progress))
}

export function setSceneHours(probabilities: number[] | null): void {
  sceneTargets.hours = probabilities
  sceneTargets.hoursVersion += 1
}

export function setSceneActiveHour(index: number | null): void {
  sceneTargets.activeHour = index ?? -1
}
