/**
 * Copies the numbers the track-record screen shows out of the committed model reports
 * (ml/reports) into src/data/trackRecord.json. Runs before each build so the site cannot
 * drift from the evaluation; the result is committed so tests and editors work without it.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const source = resolve(here, '../../ml/reports/model_eval.json')
const target = resolve(here, '../src/data/trackRecord.json')

if (!existsSync(source)) {
  console.warn(`sync-reports: ${source} not found; keeping the committed track record.`)
  process.exit(0)
}

const report = JSON.parse(readFileSync(source, 'utf8'))
// "forecast" is the honest test: weather inputs as they were forecast at the time, not reanalysis.
const scores = report.test.forecast
// The calibrated scores are for the probabilities the live forecast actually serves, and are
// what the release gate checks; `model` is the raw score before calibration.
const served = scores.calibrated
if (!served) throw new Error('sync-reports: test.forecast.calibrated is missing from the report')
const buckets = ['1-6h', '7-12h', '13-24h', '25-48h', '1-48h']
const alert = report.alert_quality_calibrated_forecast_13_24h.find((row) => row.threshold === 0.3)
if (!alert) throw new Error('sync-reports: no alert-quality row for the 0.30 threshold')

const trackRecord = {
  modelVersion: report.version,
  testSeasons: report.test_seasons,
  leads: buckets.map((bucket) => ({
    bucket,
    hours: served[bucket].n,
    baseRate: served[bucket].base_rate,
    prAuc: {
      model: served[bucket].pr_auc,
      climatology: scores.climatology[bucket].pr_auc,
      persistence: scores.persistence[bucket].pr_auc,
    },
    brierSkill: served[bucket].brier_skill,
  })),
  alert: { threshold: 0.3, lead: '13-24h', pod: alert.pod, far: alert.far, csi: alert.csi },
  reliability: Object.values(report.reliability_forecast_calibrated).map((bin) => ({
    predicted: bin.mean_prob,
    observed: bin.observed,
    hours: bin.n,
  })),
  gatePassed: report.gate.passed,
}

// Airports served by the shared regional model: the same figures, one entry per airport.
const regionalSource = resolve(here, '../../ml/reports/regional_eval.json')
if (existsSync(regionalSource)) {
  const regional = JSON.parse(readFileSync(regionalSource, 'utf8'))
  trackRecord.stations = Object.fromEntries(
    regional.released
      .map((code) => {
        const station = regional.by_station[code]
        const point = station['alert_13_24h_at_0.30']
        return [
          code,
          {
            city: station.city,
            modelVersion: regional.version,
            testSeasons: regional.test_seasons,
            leads: buckets.map((bucket) => ({
              bucket,
              hours: station.scores.calibrated[bucket].n,
              baseRate: station.scores.calibrated[bucket].base_rate,
              prAuc: {
                model: station.scores.calibrated[bucket].pr_auc,
                climatology: station.scores.climatology[bucket].pr_auc,
                persistence: station.scores.persistence[bucket].pr_auc,
              },
              brierSkill: station.scores.calibrated[bucket].brier_skill,
            })),
            alert: { threshold: 0.3, lead: '13-24h', pod: point.pod, far: point.far, csi: point.csi },
            reliability: Object.values(station.reliability ?? {}).map((bin) => ({
              predicted: bin.mean_prob,
              observed: bin.observed,
              hours: bin.n,
            })),
            gatePassed: station.gate.passed,
          },
        ]
      }),
  )
}

writeFileSync(target, `${JSON.stringify(trackRecord, null, 2)}\n`)
console.warn(`sync-reports: wrote track record for model ${report.version}`)
