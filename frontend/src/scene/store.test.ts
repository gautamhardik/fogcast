import { describe, expect, it } from 'vitest'
import { fogFromProbability, sceneTargets, setSceneFog, setSceneHours, setSceneSection } from './store'

describe('scene fog follows the section on screen', () => {
  it('shows each section its own fog, and the forecast where a section has none', () => {
    setSceneSection('forecast')
    setSceneFog('forecast', 0.02)
    setSceneFog('replay', 0.95)
    // The replay loading in the background does not fog the forecast.
    expect(sceneTargets.fog).toBeCloseTo(fogFromProbability(0.02))

    setSceneSection('replay')
    expect(sceneTargets.fog).toBeCloseTo(fogFromProbability(0.95))

    // No flight checked yet: the trip check shows the forecast's fog; after a check, its own.
    setSceneSection('trip')
    setSceneFog('trip', null)
    expect(sceneTargets.fog).toBeCloseTo(fogFromProbability(0.02))
    setSceneFog('trip', 0.4)
    expect(sceneTargets.fog).toBeCloseTo(fogFromProbability(0.4))

    // The assistant has none of its own; back at the top the forecast's returns.
    setSceneSection('assistant')
    expect(sceneTargets.fog).toBeCloseTo(fogFromProbability(0.02))
    setSceneSection('forecast')
    expect(sceneTargets.fog).toBeCloseTo(fogFromProbability(0.02))
  })

  it('repaints the runway lights only when the shown hours change', () => {
    const forecastHours = [0.1, 0.2]
    setSceneHours('forecast', forecastHours)
    setSceneHours('replay', [0.9])
    setSceneSection('forecast')
    const version = sceneTargets.hoursVersion
    setSceneSection('assistant')
    expect(sceneTargets.hours).toBe(forecastHours)
    expect(sceneTargets.hoursVersion).toBe(version)
    setSceneSection('replay')
    expect(sceneTargets.hours).toEqual([0.9])
    expect(sceneTargets.hoursVersion).toBe(version + 1)
  })
})
