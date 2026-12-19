import { describe, expect, it } from 'vitest'
import { replyBlocks } from './reply'

describe('replyBlocks', () => {
  it('groups bullet lines into one list between paragraphs', () => {
    const text = 'Fog risk is high:\n- From 04:30\n* Peak 71%\n\n1. Leave early\nSafe travels'
    expect(replyBlocks(text)).toEqual([
      { kind: 'text', text: 'Fog risk is high:' },
      { kind: 'list', items: ['From 04:30', 'Peak 71%', 'Leave early'] },
      { kind: 'text', text: 'Safe travels' },
    ])
  })

  it('drops bold markers and keeps Hindi text', () => {
    expect(replyBlocks('**उच्च** खतरा')).toEqual([{ kind: 'text', text: 'उच्च खतरा' }])
  })
})
