import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import {
  saveMeal, getMeals, saveSettings, getSettings, savePendingData, getPendingData,
  keepPhotos, repeatMeal, getFrequentMeals,
} from '../services/storage.js'
import { combineAnalyses, applyItemWeights, macroProgressColorStyle } from '../utils/nutritionUtils.js'
import { friendlyError } from '../utils/errorMessages.js'
import { ApiError } from '../utils/apiError.js'
import { processMeal } from '../services/mealRunner.js'
import { transcribeAudio, startListening } from '../services/speech.js'
import Settings from '../components/Settings.jsx'
import History from '../components/History.jsx'
import LogScreen from '../components/LogScreen.jsx'

const nutrients = calories => ({ calories, proteinG: 20, carbsG: 30, sugarG: 5, fatG: 10, fiberG: 4, sodiumMg: 300 })
const analysis = (calories = 400, extra = {}) => ({
  items: [{ name: 'Rice', estimatedWeightG: 150, ...nutrients(calories) }],
  totals: nutrients(calories), confidence: 'high', flagged: false, questions: [], notes: [], mealSummary: 'Rice bowl', ...extra,
})
const meal = (extra = {}) => ({ id: 'm1', timestamp: new Date().toISOString(), note: 'rice', analysis: analysis(), status: 'done', ...extra })
const question = { flagged: true, questions: [{ text: 'How much oil?', options: ['None', '1 tbsp'] }] }

function mockClaude(result) {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ content: [{ type: 'text', text: JSON.stringify(result) }] }) }))
}

beforeEach(() => saveSettings({ provider: 'claude', claudeApiKey: 'sk-ant-test' }))
afterEach(cleanup)

describe('combineAnalyses', () => {
  it('uses the median so an outlier does not skew the result', () => {
    const r = combineAnalyses([analysis(400), analysis(440), analysis(1500)])
    expect(r.totals.calories).toBe(440)
  })

  it('keeps items and totals consistent, and the most cautious confidence and questions', () => {
    const r = combineAnalyses([analysis(400), analysis(500, { confidence: 'low', ...question })])
    expect(r.totals.calories).toBe(450)
    expect(r.items.reduce((s, i) => s + i.calories, 0)).toBe(450)
    expect(r.confidence).toBe('low')
    expect(r.flagged).toBe(true)
    expect(r.questions).toHaveLength(1)
  })
})

describe('applyItemWeights', () => {
  it('scales nutrients and totals', () => {
    const r = applyItemWeights(analysis(300), ['300'])
    expect(r.items[0]).toMatchObject({ estimatedWeightG: 300, calories: 600, proteinG: 40 })
    expect(r.totals.calories).toBe(600)
  })

  it('leaves the analysis untouched for unchanged or invalid weights', () => {
    const a = analysis()
    for (const w of [[150], [''], ['0'], ['-5']]) expect(applyItemWeights(a, w)).toBe(a)
  })
})

describe('macro colours', () => {
  it('is neutral under goal only while the day is in progress', () => {
    expect(macroProgressColorStyle(10, 100, true)).not.toBe(macroProgressColorStyle(10, 100))
    expect(macroProgressColorStyle(160, 100, true)).toBe(macroProgressColorStyle(160, 100))
  })
})

describe('friendlyError', () => {
  it.each([
    [new ApiError('invalid x-api-key', 401), /Invalid API key/],
    [new ApiError('Your credit balance is too low to access the Anthropic API', 400), /out of credit/],
    [new ApiError('You exceeded your current quota', 429), /out of credit/],
    [new ApiError('Too many requests', 429), /Rate limit/],
    [new ApiError('Overloaded', 529), /temporarily unavailable/],
  ])('explains %s', (err, expected) => expect(friendlyError(err)).toMatch(expected))
})

describe('photos kept for corrections', () => {
  it('keeps only the five most recent, and never drops unanalyzed ones', () => {
    savePendingData('waiting', { foodImage: 'x' })
    for (let i = 0; i < 7; i++) { savePendingData(`p${i}`, { foodImage: 'x' }); keepPhotos(`p${i}`) }
    expect(getPendingData('p1')).toBeNull()
    expect(getPendingData('p2')).not.toBeNull()
    expect(getPendingData('waiting')).not.toBeNull()
  })

  it('makes room for a new meal when storage is full', () => {
    savePendingData('old', { foodImage: 'x' }); keepPhotos('old')
    const original = localStorage.setItem
    localStorage.setItem = (k, v) => {
      if (v.includes('"old"')) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' })
      original(k, v)
    }
    try { savePendingData('new', { foodImage: 'y' }) } finally { localStorage.setItem = original }
    expect(getPendingData('new')).not.toBeNull()
    expect(getPendingData('old')).toBeNull()
  })
})

describe('processMeal', () => {
  it('recovers a re-analysis that was cut off, using the photo and notes', async () => {
    saveMeal(meal({ status: 'analyzing', userNotes: 'extra oil' }))
    savePendingData('m1', { foodImage: 'data:image/jpeg;base64,AAAA' }); keepPhotos('m1')
    mockClaude(analysis(500))
    expect(await processMeal('m1')).toBe('done')
    expect(getMeals()[0].analysis.totals.calories).toBe(500)
    const body = fetch.mock.calls[0][1].body
    expect(body).toContain('extra oil')
    expect(body).toContain('Previous estimate')
    expect(body).toContain('"image"')
  })

  it('does not leave a meal stuck when there is nothing to analyze', async () => {
    saveMeal(meal({ status: 'analyzing', analysis: null }))
    expect(await processMeal('m1')).toBe('error')
    expect(getMeals()[0].status).toBe('error')
  })

  it('keeps the previous estimate and pauses on a network failure', async () => {
    saveMeal(meal())
    globalThis.fetch = vi.fn(async () => { throw new TypeError('Failed to fetch') })
    expect(await processMeal('m1')).toBe('interrupted')
    expect(getMeals()[0].analysis.totals.calories).toBe(400)
  })
})

describe('repeat meals', () => {
  it('logs a copy as eaten now', () => {
    const old = meal({ timestamp: '2026-01-01T08:00:00.000Z', mealTypes: ['Breakfast'] })
    const copy = repeatMeal(old)
    expect(copy.id).not.toBe(old.id)
    expect(Date.now() - new Date(copy.timestamp)).toBeLessThan(5000)
    expect(copy.mealTypes).toBeNull()
  })

  it('offers the most frequent meals first', () => {
    const at = h => new Date(Date.now() - h * 3600000).toISOString()
    saveMeal(meal({ id: 'a', customName: 'Cappuccino', timestamp: at(30) }))
    saveMeal(meal({ id: 'b', customName: 'cappuccino', timestamp: at(50) }))
    saveMeal(meal({ id: 'c', customName: 'Pizza', timestamp: at(1) }))
    expect(getFrequentMeals().map(m => m.id)).toEqual(['a', 'c'])
  })

  it('re-logs from the Log tab in one tap', () => {
    saveMeal(meal())
    const onMealSubmitted = vi.fn()
    render(<LogScreen refreshKey={0} onMealSubmitted={onMealSubmitted} />)
    fireEvent.click(screen.getByText('Rice bowl'))
    expect(getMeals()).toHaveLength(2)
    expect(onMealSubmitted).toHaveBeenCalled()
  })
})

describe('day labels just after midnight', () => {
  afterEach(() => vi.useRealTimers())

  // Local times, so this holds in any time zone (run with TZ=Europe/Paris to hit the old bug)
  it.each([
    [0, 30, 'Today'],     // before the 2am reset: still the previous day
    [2, 30, 'Yesterday'], // after it: a new day has started
  ])('at %i:%i an evening meal is under %s', (h, m, label) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 6, 15, h, m) })
    saveMeal(meal({ timestamp: new Date(2026, 6, 14, 20, 0).toISOString() }))
    render(<History refreshKey={0} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })
})

describe('History', () => {
  it('updates the estimate from tapped answers', async () => {
    saveMeal(meal({ analysis: analysis(400, question) }))
    mockClaude(analysis(520, question))
    render(<History refreshKey={0} />)
    fireEvent.click(screen.getByText('Rice bowl'))
    fireEvent.click(screen.getByText('1 tbsp'))
    fireEvent.click(screen.getByText('Update estimate'))
    await waitFor(() => expect(getMeals()[0].analysis.totals.calories).toBe(520))
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][1].body).toContain('How much oil? 1 tbsp')
    expect(getMeals()[0].analysis.flagged).toBe(false)
  })

  it('rescales a meal when a weight is edited', () => {
    saveMeal(meal())
    render(<History refreshKey={0} />)
    fireEvent.click(screen.getByText('Rice bowl'))
    fireEvent.click(screen.getByText('Edit'))
    fireEvent.change(screen.getByLabelText('Rice weight in grams'), { target: { value: '300' } })
    fireEvent.click(screen.getByText('Done'))
    expect(getMeals()[0].analysis.totals.calories).toBe(800)
  })
})

describe('Settings', () => {
  it('keeps theme and excluded days when saving', () => {
    saveSettings({ theme: 'dark', excludedDays: ['2026-12-20'] })
    render(<Settings />)
    fireEvent.click(screen.getByText('Save Settings'))
    expect(getSettings()).toMatchObject({ theme: 'dark', excludedDays: ['2026-12-20'] })
  })
})

describe('built-in dictation', () => {
  let rec
  beforeEach(() => {
    vi.useFakeTimers()
    window.webkitSpeechRecognition = class { constructor() { rec = this } start() {} stop() {} }
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR')
  })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); delete window.webkitSpeechRecognition })

  it("listens in the device's language", () => {
    startListening(() => {}, () => {})
    expect(rec.lang).toBe('fr-FR')
  })

  it('suggests the keyboard mic, once, when nothing was heard', () => {
    const onError = vi.fn()
    const stop = startListening(() => {}, onError)
    stop()
    vi.advanceTimersByTime(2000)
    rec.onend()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toMatch(/keyboard/)
  })

  it('still reports a connection error after speech was heard', () => {
    const onError = vi.fn()
    startListening(() => {}, onError)
    rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'une salade' }], { isFinal: true })] })
    rec.onerror({ error: 'network' })
    expect(onError).toHaveBeenCalledWith(expect.stringMatching(/Network/))
  })

  it('stays quiet when speech was heard or the meal is being submitted', () => {
    const onError = vi.fn()
    let stop = startListening(() => {}, onError)
    rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'une salade' }], { isFinal: true })] })
    stop()
    vi.advanceTimersByTime(2000)
    stop = startListening(() => {}, onError)
    stop(true)
    rec.onend()
    vi.advanceTimersByTime(2000)
    expect(onError).not.toHaveBeenCalled()
  })
})

describe('transcribeAudio', () => {
  it('uses the current transcription model', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ text: ' hello ' }) }))
    expect(await transcribeAudio(new Blob(['x'], { type: 'audio/mp4' }), 'sk-test')).toBe('hello')
    expect(fetch.mock.calls[0][1].body.get('model')).toBe('gpt-transcribe')
  })
})
