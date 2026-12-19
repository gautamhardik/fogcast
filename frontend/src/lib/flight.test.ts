import { describe, expect, it } from 'vitest'
import { cleanFlight, fillFromFlight, flightNumber, type FlightInfo } from './flight'

const base: FlightInfo = {
  flight: '6E2045',
  status: 'scheduled',
  international: false,
  from: 'DEL',
  to: 'LKO',
  departure: '2026-12-20T01:00:00+00:00',
  arrival: '2026-12-20T02:10:00+00:00',
  fromStation: 'VIDP',
  toStation: 'VILK',
}

describe('flight lookup', () => {
  it('reads flight numbers the way people type them', () => {
    expect(flightNumber('6e 2045')).toBe('6E2045')
    expect(flightNumber(' ai-435 ')).toBe('AI435')
    expect(flightNumber('hello')).toBeNull()
    expect(flightNumber('AI12345')).toBeNull()
  })

  it('accepts only a well-formed response', () => {
    expect(cleanFlight(null)).toBeNull()
    expect(cleanFlight({ flight: '6E2045', from: 'DEL', to: 'LKO', departure: 'soon' })).toBeNull()
    const ok = cleanFlight({
      flight: '6E2045', from: 'DEL', to: 'BOM', departure: base.departure, arrival: null,
      from_station: 'VIDP', to_station: '<script>',
    })
    expect(ok).toMatchObject({ fromStation: 'VIDP', toStation: null, arrival: null })
  })

  it('fills the form for the airport on screen when the flight touches it', () => {
    // 01:00 UTC is 06:30 IST; 02:10 UTC is 07:40 IST.
    expect(fillFromFlight(base, 'VIDP')).toEqual({ station: 'VIDP', direction: 'departure', international: false, flight: '2026-12-20T06:30' })
    expect(fillFromFlight(base, 'VILK')).toEqual({ station: 'VILK', direction: 'arrival', international: false, flight: '2026-12-20T07:40' })
    expect(fillFromFlight({ ...base, international: true }, 'VIDP')?.international).toBe(true)
  })

  it('otherwise moves to the departure end, then the arrival end', () => {
    expect(fillFromFlight(base, 'VECC')?.station).toBe('VIDP')
    const inbound = { ...base, from: 'BOM', fromStation: null }
    expect(fillFromFlight(inbound, 'VECC')).toMatchObject({ station: 'VILK', direction: 'arrival' })
    expect(fillFromFlight({ ...inbound, arrival: null }, 'VECC')).toBeNull()
  })
})
