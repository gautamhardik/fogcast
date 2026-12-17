import { Words } from '../components/kinetic'
import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { RiskChart } from '../components/charts/RiskChart'
import { VisibilityChart } from '../components/charts/VisibilityChart'
import { PauseIcon, PlayIcon } from '../components/icons'
import { AnimatedNumber, Badge, Button, Card, ErrorNote } from '../components/ui'
import trackRecord from '../data/trackRecord.json'
import { fetchReplayIndex, fetchReplayNight } from '../lib/api'
import { replayHours, scoreIssue } from '../lib/replay'
import { BAND_COLOR, fmtPercent, riskBand } from '../lib/risk'
import { fmtIst, fmtIstDay } from '../lib/time'
import type { ReplayNight } from '../lib/types'
import { setSceneFog, setSceneHours } from '../scene/store'

const SAMPLE = 'sample'

function nightLabel(name: string): string {
  if (name === SAMPLE) return 'Sample night'
  const date = new Date(`${name}T00:00:00+05:30`)
  return Number.isNaN(date.getTime()) ? name : fmtIstDay(date)
}

function Replay() {
  const [nights, setNights] = useState<string[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<{ name: string; data: ReplayNight } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    let live = true
    fetchReplayIndex()
      .then((all) => {
        if (!live) return
        // The synthetic sample is only a stand-in until real nights are published.
        const real = all.filter((name) => name !== SAMPLE)
        const list = real.length > 0 ? real : all
        setNights(list)
        setSelected(list[0] ?? null)
        if (list.length === 0) setError('No replay nights have been published yet.')
      })
      .catch(() => live && setError('Could not load the list of replay nights.'))
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (!selected) return
    let live = true
    fetchReplayNight(selected)
      .then((data) => {
        if (!live) return
        if (!Array.isArray(data.issues) || data.issues.length === 0 || !Array.isArray(data.observations)) {
          setError('That replay file has no forecasts in it.')
          return
        }
        setError(null)
        setLoaded({ name: selected, data })
        setIndex(0)
      })
      .catch(() => live && setError('Could not load that night.'))
    return () => {
      live = false
    }
  }, [selected])

  const night = loaded && loaded.name === selected ? loaded.data : null
  const count = night?.issues.length ?? 0
  useEffect(() => {
    if (!playing || count === 0) return
    const id = setInterval(() => {
      setIndex((current) => {
        if (current >= count - 1) {
          setPlaying(false)
          return current
        }
        return current + 1
      })
    }, 1100)
    return () => clearInterval(id)
  }, [playing, count])

  const hours = useMemo(() => (night ? replayHours(night, index) : []), [night, index])
  const previous = useMemo(() => (night && index > 0 ? replayHours(night, index - 1) : undefined), [night, index])
  const score = useMemo(() => (night ? scoreIssue(night, index) : null), [night, index])
  const observed = useMemo(
    () =>
      (night?.observations ?? [])
        .map((o) => ({ time: new Date(o.time), visM: o.vis_m, low: o.low_vis === true }))
        .sort((a, b) => a.time.getTime() - b.time.getTime()),
    [night],
  )

  useEffect(() => {
    if (score?.peak) setSceneFog(score.peak.probability)
  }, [score])
  useEffect(() => {
    if (hours.length) setSceneHours(hours.map((h) => h.probability))
  }, [hours])

  if (error && !night) return <ErrorNote message={error} />
  const firstObserved = observed[0]
  const lastObserved = observed[observed.length - 1]
  if (!night || !score || !firstObserved || !lastObserved || observed.length < 2) {
    return <div className="skeleton h-96 rounded-2xl" aria-busy="true" />
  }

  const issue = night.issues[index]
  const issued = new Date(issue?.issue_time ?? 0)
  const domain: [Date, Date] = [firstObserved.time, lastObserved.time]
  const inDomain = hours.filter((h) => h.time >= domain[0] && h.time <= domain[1])
  const points = observed.filter((o): o is typeof o & { visM: number } => typeof o.visM === 'number')
  const peakBand = score.peak ? riskBand(score.peak.probability) : 'low'

  return (
    <Card index={0} aria-labelledby="replay-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="eyebrow">Replay · forecast against reality</p>
          <h1 id="replay-heading" className="display mt-2 text-4xl leading-[1.05] sm:text-5xl">
            <Words text="Watch a foggy night *unfold*" delay={0.9} />
          </h1>
          <p className="mt-3 max-w-2xl text-mist-200">
            Step through the forecasts as they were issued. Pale bands mark the hours when dense
            fog was actually observed.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selected === SAMPLE && <Badge tone="warn">Synthetic sample data</Badge>}
          {nights && nights.length > 1 && (
            <label className="glass-soft flex items-center gap-2 rounded-2xl px-3 text-sm">
              <span className="text-mist-300">Night</span>
              <select
                value={selected ?? ''}
                onChange={(event) => {
                  setPlaying(false)
                  setSelected(event.target.value)
                }}
                className="min-h-11 bg-transparent font-semibold text-mist-50 focus:outline-none"
              >
                {nights.map((name) => (
                  <option key={name} value={name} className="bg-night-800">
                    {nightLabel(name)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <div className="glass-soft rounded-2xl p-4">
          <p className="eyebrow">Issued</p>
          <p className="mt-1 text-lg font-semibold">{fmtIst(issued)}</p>
          <p className="text-sm text-mist-300">
            {score.leadHours === null
              ? 'after the fog had set in'
              : `${score.leadHours} h before the fog set in`}
          </p>
        </div>
        <div className="glass-soft rounded-2xl p-4">
          <p className="eyebrow">Peak it predicted</p>
          <p className="display mt-1 text-4xl leading-none" style={{ color: BAND_COLOR[peakBand] }}>
            {score.peak ? fmtPercent(score.peak.probability) : 'n/a'}
          </p>
          <p className="mt-1 text-sm text-mist-300">for the hours still ahead that night</p>
        </div>
        <div className="glass-soft rounded-2xl p-4">
          <p className="eyebrow">Fog hours flagged at 30%+</p>
          <p className="display mt-1 text-4xl leading-none text-mist-50">
            {score.caught}
            <span className="ml-1 text-lg text-mist-300">of {score.fogHours}</span>
          </p>
          <p className="mt-1 text-sm text-mist-300">
            {score.falseAlarms === 0 ? 'no false alarms' : `${score.falseAlarms} flagged hour${score.falseAlarms === 1 ? '' : 's'} stayed clear`}
          </p>
        </div>
      </div>

      <div className="mt-6">
        {inDomain.length > 1 ? (
          <RiskChart
            hours={inDomain}
            ghost={previous}
            domain={domain}
            fogHours={observed.filter((o) => o.low).map((o) => o.time)}
            marker={{ time: issued, label: 'ISSUED' }}
            label={`Forecast issued ${fmtIst(issued)} against observed fog`}
            height={300}
            animateIn={false}
          />
        ) : (
          <p className="py-10 text-center text-mist-300">This forecast does not cover the night.</p>
        )}
      </div>

      <div className="mt-2 flex items-center gap-4">
        <Button
          onClick={() => {
            if (index >= count - 1) setIndex(0)
            setPlaying((value) => !value)
          }}
          aria-label={playing ? 'Pause replay' : 'Play replay'}
          className="!h-12 !w-12 shrink-0 !rounded-xl !px-0"
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </Button>
        <div className="flex-1">
          <label htmlFor="replay-slider" className="sr-only">
            Forecast issue time
          </label>
          <input
            id="replay-slider"
            type="range"
            className="range"
            min={0}
            max={count - 1}
            step={1}
            value={index}
            onChange={(event) => {
              setPlaying(false)
              setIndex(Number(event.target.value))
            }}
            style={{ '--fill': `${count > 1 ? (index / (count - 1)) * 100 : 0}%` } as React.CSSProperties}
            aria-valuetext={`Forecast ${index + 1} of ${count}, issued ${fmtIst(issued)}`}
          />
          <div className="flex justify-between text-xs text-mist-300">
            <span>{fmtIst(new Date(night.issues[0]?.issue_time ?? 0))}</span>
            <span>
              Forecast {index + 1} of {count}
            </span>
            <span>{fmtIst(new Date(night.issues[count - 1]?.issue_time ?? 0))}</span>
          </div>
        </div>
      </div>

      {points.length > 1 && (
        <div className="mt-8">
          <h2 className="text-lg font-semibold">What was observed</h2>
          <p className="text-sm text-mist-300">Visibility reported at the airport that night.</p>
          <div className="mt-3">
            <VisibilityChart points={points} domain={domain} cursor={issued} label="Observed visibility during the replayed night" height={170} />
          </div>
        </div>
      )}
    </Card>
  )
}

const LEAD_LABEL: Record<string, string> = {
  '1-6h': '1–6 h ahead',
  '7-12h': '7–12 h ahead',
  '13-24h': '13–24 h ahead',
  '25-48h': '25–48 h ahead',
}

const METHODS = [
  { key: 'model', label: 'Fogcast', color: '#dcb97c' },
  { key: 'climatology', label: 'Typical for the date and hour', color: '#8399b2' },
  { key: 'persistence', label: 'Assume it stays as it is now', color: '#4d6480' },
] as const

function TrackRecord() {
  const reduced = useReducedMotion() ?? false
  const leads = trackRecord.leads.filter((lead) => lead.bucket in LEAD_LABEL)
  const overall = trackRecord.leads.find((lead) => lead.bucket === '1-48h')
  const { pod, far } = trackRecord.alert
  const size = 220
  const pad = 30
  const scale = (value: number) => pad + value * (size - 2 * pad)

  return (
    <div className="grid gap-5 lg:grid-cols-[1.35fr_1fr]">
      <Card index={1} aria-labelledby="skill-heading">
        <p className="eyebrow">Track record · winters {trackRecord.testSeasons.join(' and ')}</p>
        <h2 id="skill-heading" className="display mt-2 text-3xl sm:text-4xl">
          <Words text="Better than the two obvious guesses, *at every range*" />
        </h2>
        <p className="mt-3 text-mist-200">
          Scored on two winters the model never saw, using weather forecasts as they were issued at
          the time. The score (PR-AUC) measures how well a method picks out the foggy hours: 1.0 is
          perfect, and guessing at random scores about{' '}
          {overall ? overall.baseRate.toFixed(2) : '0.08'}, the share of hours that had dense fog.
        </p>
        <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-1 text-sm text-mist-200">
          {METHODS.map((method) => (
            <li key={method.key} className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-xl" style={{ background: method.color }} />
              {method.label}
            </li>
          ))}
        </ul>
        <div className="mt-5 grid gap-5">
          {leads.map((lead, row) => (
            <div key={lead.bucket} role="group" aria-label={`${LEAD_LABEL[lead.bucket]}: Fogcast ${lead.prAuc.model.toFixed(2)}, typical for the date ${lead.prAuc.climatology.toFixed(2)}, assume no change ${lead.prAuc.persistence.toFixed(2)}`}>
              <p className="mb-1.5 text-sm font-semibold text-mist-100">{LEAD_LABEL[lead.bucket]}</p>
              <div className="grid gap-1.5">
                {METHODS.map((method, i) => {
                  const value = lead.prAuc[method.key]
                  return (
                    <div key={method.key} className="flex items-center gap-3">
                      <div className="h-3 flex-1 overflow-hidden rounded-xl bg-white/[0.07]">
                        <motion.div
                          className="h-full rounded-xl"
                          style={{ background: method.color }}
                          initial={reduced ? false : { width: 0 }}
                          whileInView={{ width: `${value * 100}%` }}
                          viewport={{ once: true, margin: '-40px' }}
                          transition={{ duration: 1.1, delay: row * 0.08 + i * 0.06, ease: [0.22, 1, 0.36, 1] }}
                        />
                      </div>
                      <span className={method.key === 'model' ? 'w-10 text-right text-sm font-semibold text-mist-50' : 'w-10 text-right text-sm text-mist-300'}>
                        {value.toFixed(2)}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-5 text-xs text-mist-400">
          Model {trackRecord.modelVersion}. Source: ml/reports/model_eval.json in the project repository.
        </p>
      </Card>

      <div className="grid gap-5">
        <Card tilt index={2} aria-labelledby="alert-heading">
          <p className="eyebrow">When it says 30% or more · 13–24 h ahead</p>
          <h2 id="alert-heading" className="sr-only">
            Alert quality
          </h2>
          <div className="mt-3 grid grid-cols-2 gap-4">
            <div>
              <p className="display text-6xl leading-none text-risk-low">
                <AnimatedNumber value={pod * 100} />
                <span className="text-[0.45em]">%</span>
              </p>
              <p className="mt-2 text-sm text-mist-200">of dense-fog hours were flagged in advance</p>
            </div>
            <div>
              <p className="display text-6xl leading-none text-beacon">
                <AnimatedNumber value={far * 100} />
                <span className="text-[0.45em]">%</span>
              </p>
              <p className="mt-2 text-sm text-mist-200">of flagged hours turned out clear</p>
            </div>
          </div>
          <p className="mt-4 text-sm text-mist-300">
            At this level the forecast catches about {Math.round(pod * 100)}% of dense-fog hours
            13–24 h ahead, and about {Math.round((1 - far) * 100)}% of its high-risk warnings turn
            out foggy. Treat a warning as a reason to plan extra time, not as a certainty.
          </p>
        </Card>

        <Card index={3} aria-labelledby="reliability-heading">
          <h2 id="reliability-heading" className="text-lg font-semibold">
            Do the percentages mean what they say?
          </h2>
          <p className="mt-1 text-sm text-mist-300">
            Each dot compares what was forecast with how often fog followed. On the line is perfect.
          </p>
          <svg
            viewBox={`0 0 ${size} ${size}`}
            className="mx-auto mt-3 w-full max-w-[280px]"
            role="img"
            aria-label={`Reliability: ${trackRecord.reliability
              .filter((bin) => bin.hours >= 500)
              .map((bin) => `forecast ${Math.round(bin.predicted * 100)}%, observed ${Math.round(bin.observed * 100)}%`)
              .join('; ')}`}
          >
            {[0, 0.5, 1].map((tick) => (
              <g key={tick}>
                <line x1={scale(0)} x2={scale(1)} y1={size - scale(tick)} y2={size - scale(tick)} stroke="#fff" strokeOpacity="0.08" />
                <text x={scale(0) - 6} y={size - scale(tick)} dy="0.32em" textAnchor="end" className="fill-mist-300 text-[9px]">
                  {tick * 100}%
                </text>
                <text x={scale(tick)} y={size - pad + 14} textAnchor="middle" className="fill-mist-300 text-[9px]">
                  {tick * 100}%
                </text>
              </g>
            ))}
            <line x1={scale(0)} y1={size - scale(0)} x2={scale(1)} y2={size - scale(1)} stroke="#fff" strokeOpacity="0.35" strokeDasharray="3 5" />
            {trackRecord.reliability
              .filter((bin) => bin.hours >= 500)
              .map((bin, i) => (
                <motion.circle
                  key={bin.predicted}
                  cx={scale(bin.predicted)}
                  cy={size - scale(bin.observed)}
                  r="5"
                  fill="#dcb97c"
                  stroke="#0a0d10"
                  strokeWidth="1.5"
                  initial={reduced ? false : { opacity: 0, scale: 0 }}
                  whileInView={{ opacity: 1, scale: 1 }}
                  viewport={{ once: true }}
                  transition={{ delay: 0.08 * i, type: 'spring', stiffness: 300, damping: 18 }}
                />
              ))}
            <text x={size / 2} y={size - 2} textAnchor="middle" className="fill-mist-300 text-[9px]">
              forecast chance
            </text>
          </svg>
        </Card>
      </div>
    </div>
  )
}

export default function ReplayScreen() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Replay />
      <TrackRecord />
    </div>
  )
}
