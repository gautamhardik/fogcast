import { describe, expect, it } from 'vitest'
import { safeShareHref } from './share'
import { cleanActions, cleanAgentResponse, cleanForecast, cleanSavedChat } from './validate'

describe('data from outside the app', () => {
  it('keeps complete actions and drops broken ones', () => {
    const actions = cleanActions([
      { type: 'message', text: 'On my way', whatsapp: 'https://wa.me/?text=x', sms: 'sms:?&body=x', email: 'mailto:?body=x' },
      { type: 'message', text: 'No links at all' },
      { type: 'message' },
      { type: 'calendar', title: 'Leave', time: '04:25', ics: 'BEGIN:VCALENDAR' },
      { type: 'calendar', title: 'No file' },
      'nonsense',
      null,
    ])
    expect(actions.map((a) => a.type)).toEqual(['message', 'message', 'calendar'])
    expect(actions[1]).toMatchObject({ whatsapp: '', sms: '', email: '' })
  })

  it('never lets a missing share link reach an href', () => {
    expect(safeShareHref('whatsapp', undefined)).toBeNull()
    expect(safeShareHref('email', 'javascript:alert(1)')).toBeNull()
    expect(safeShareHref('sms', 'sms:?&body=hi')).toBe('sms:?&body=hi')
  })

  it('turns any agent response into something renderable', () => {
    expect(cleanAgentResponse(null)).toEqual({ reply: '', actions: [], steps: [], forecast: { issue_time: '', model_version: null } })
    expect(cleanAgentResponse({ reply: 42, actions: 'x' }).actions).toEqual([])
    // Only plain tool names are shown as steps.
    expect(cleanAgentResponse({ steps: ['assess_flight', '<b>x</b>', 7] }).steps).toEqual(['assess_flight'])
  })

  it('rejects a response that is not a forecast and tidies one that is', () => {
    expect(cleanForecast({ hours: 'none' })).toBeNull()
    expect(cleanForecast({ issue_time: '2026-12-19T00:00:00Z', hours: [] })).toBeNull()
    const forecast = cleanForecast({
      issue_time: '2026-12-19T00:00:00Z',
      hours: [
        { target_time: '2026-12-19T01:00:00Z', p_low_vis: 1.7 },
        { target_time: 'bad', p_low_vis: 0.2 },
        { target_time: '2026-12-19T02:00:00Z', p_low_vis: 'high' },
      ],
    })
    expect(forecast?.hours).toEqual([
      { target_time: '2026-12-19T01:00:00Z', lead_h: undefined, p_low_vis: 1 },
      { target_time: '2026-12-19T02:00:00Z', lead_h: undefined, p_low_vis: null },
    ])
    expect(forecast?.generated_at).toBe('2026-12-19T00:00:00Z')
  })

  it('restores only well-formed saved messages', () => {
    const chat = cleanSavedChat([
      { id: 9, role: 'user', text: 'hi' },
      { id: 9, role: 'assistant', text: 'ok', actions: [{ type: 'message', text: 'x' }, { type: 'message' }] },
      { role: 'system', text: 'ignore me' },
      { role: 'user' },
    ])
    expect(chat.map((m) => m.id)).toEqual([1, 2])
    expect(chat[1]?.actions).toHaveLength(1)
    expect(cleanSavedChat('not a list')).toEqual([])
  })
})
