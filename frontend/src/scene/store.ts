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
  /** Page scroll progress, 0 at the top to 1 at the bottom; the camera flies with it. */
  scroll: number
  /** Hourly fog probabilities shown as the colour of the runway edge lights. */
  hours: number[] | null
  /** Bumped whenever `hours` changes so the scene knows to repaint the lights. */
  hoursVersion: number
  /** Index of the hour being inspected in a chart, or -1. Its lights stand a little larger. */
  activeHour: number
}

export const sceneTargets: SceneTargets = {
  fog: 0.35,
  view: 'forecast',
  scroll: 0,
  hours: null,
  hoursVersion: 0,
  activeHour: -1,
}

/** Map a fog probability to scene fog so that "high" (>= 30%) already looks dense. */
export function fogFromProbability(probability: number): number {
  const p = Math.min(1, Math.max(0, probability))
  // Low risk reads as clear air (2% gives about 0.11, 10% about 0.22), high risk as thick
  // fog (30% about 0.42, 60% about 0.67). Capped below 1 so the nearest runway lights stay
  // visible even at the highest risk.
  return Math.min(0.88, 0.06 + 0.9 * Math.pow(p, 0.75))
}

/**
 * Every section of the page is mounted at once, so each keeps its own fog and hours here and
 * the scene shows those of the section on screen. A section with none of its own (the
 * assistant, or the trip check before a flight is checked) shows the forecast's.
 */
const bySection: Partial<Record<SceneView, { fog?: number; hours?: number[] | null }>> = {}
let shown: SceneView = 'forecast'

function own(section: SceneView) {
  return (bySection[section] ??= {})
}

function apply(): void {
  const fog = bySection[shown]?.fog ?? bySection.forecast?.fog
  if (fog !== undefined) sceneTargets.fog = fogFromProbability(fog)
  const hours = bySection[shown]?.hours !== undefined ? bySection[shown]?.hours : bySection.forecast?.hours
  if (hours !== undefined && hours !== sceneTargets.hours) {
    sceneTargets.hours = hours
    sceneTargets.hoursVersion += 1
  }
}

/** The peak fog probability a section is showing; null when it has none of its own. */
export function setSceneFog(section: SceneView, probability: number | null): void {
  own(section).fog = probability ?? undefined
  apply()
}

/** Called as the reader scrolls: the scene switches to that section's fog and hours. */
export function setSceneSection(section: SceneView): void {
  shown = section
  apply()
}

export function setSceneView(view: SceneView): void {
  sceneTargets.view = view
}

export function setSceneScroll(progress: number): void {
  sceneTargets.scroll = Math.min(1, Math.max(0, progress))
}

export function setSceneHours(section: SceneView, probabilities: number[] | null): void {
  own(section).hours = probabilities ?? undefined
  apply()
}

export function setSceneActiveHour(index: number | null): void {
  sceneTargets.activeHour = index ?? -1
}
