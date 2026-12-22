import { describe, it, expect, vi, beforeEach } from 'vitest'
import { saveSettings } from '../services/storage.js'

// We test the habit-appending logic by importing the module after setting up settings
describe('analyzer habits context', () => {
  beforeEach(() => {
    // Reset modules between tests so settings are re-read
    vi.resetModules()
  })

  it('appends habits to note when habits exist', async () => {
    saveSettings({
      provider: 'claude',
      claudeApiKey: 'sk-ant-test',
      habits: ['I always add sugar to coffee', 'I cook with olive oil'],
    })

    // Mock fetch to capture what gets sent
    const calls = []
    globalThis.fetch = vi.fn(async (url, opts) => {
      calls.push({ url, body: JSON.parse(opts.body) })
      return {
        ok: true,
        json: async () => ({
          content: [{ type: 'text', text: JSON.stringify({
            items: [], totals: { calories: 0, proteinG: 0, carbsG: 0, sugarG: 0, fatG: 0, fiberG: 0, sodiumMg: 0 },
            confidence: 'high', flagged: false, questions: [], notes: [], mealSummary: 'Test',
          })}],
        }),
      }
    })

    const { analyzeMeal } = await import('../services/analyzer.js')
    await analyzeMeal({ foodImage: null, labelImage: null, note: 'a cappuccino' })

    // Now runs 3 analyses in parallel + 1 merge call = 4 total calls
    expect(calls.length).toBeGreaterThanOrEqual(3)
    // Habits should be present in all analysis calls (first 3)
    const userMsg = calls[0].body.messages[0].content
    const textContent = userMsg.find(c => c.type === 'text')?.text || ''
    expect(textContent).toContain('I always add sugar to coffee')
    expect(textContent).toContain('I cook with olive oil')
    expect(textContent).toContain('ONLY apply a habit if it is clearly relevant')
  })

  it('does not append habits section when no habits configured', async () => {
    saveSettings({
      provider: 'claude',
      claudeApiKey: 'sk-ant-test',
      habits: [],
    })

    const calls = []
    globalThis.fetch = vi.fn(async (url, opts) => {
      calls.push({ url, body: JSON.parse(opts.body) })
      return {
        ok: true,
        json: async () => ({
          content: [{ type: 'text', text: JSON.stringify({
            items: [], totals: { calories: 0, proteinG: 0, carbsG: 0, sugarG: 0, fatG: 0, fiberG: 0, sodiumMg: 0 },
            confidence: 'high', flagged: false, questions: [], notes: [], mealSummary: 'Test',
          })}],
        }),
      }
    })

    const { analyzeMeal } = await import('../services/analyzer.js')
    await analyzeMeal({ foodImage: null, labelImage: null, note: 'a sandwich' })

    const textContent = calls[0].body.messages[0].content.find(c => c.type === 'text')?.text || ''
    expect(textContent).not.toContain('recurring habits')
    expect(textContent).not.toContain('Recurring habits')
  })

  const okAnalysis = JSON.stringify({ items: [], totals: {}, mealSummary: 'Test' })

  it('sends valid Claude requests for every analysis and merge call', async () => {
    saveSettings({ provider: 'claude', claudeApiKey: 'sk-ant-test' })
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      // Haiku thinks by default, so the text block is not always first
      json: async () => ({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: okAnalysis }] }),
    }))

    const { analyzeMeal } = await import('../services/analyzer.js')
    const result = await analyzeMeal({ note: 'a sandwich' })

    expect(result.mealSummary).toBe('Test')
    expect(fetch).toHaveBeenCalledTimes(4)
    for (const [, opts] of fetch.mock.calls) {
      const body = JSON.parse(opts.body)
      expect(opts.headers['anthropic-dangerous-direct-browser-access']).toBe('true')
      expect(body.model).toBe('claude-haiku-5-5')
      expect(body.output_config).toEqual({ effort: 'low' })
      expect(body.thinking).toBeUndefined()
    }
  })

  it('sends valid OpenAI requests for every analysis and merge call', async () => {
    saveSettings({ provider: 'openai', openaiApiKey: 'sk-test' })
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: okAnalysis } }] }),
    }))

    const { analyzeMeal } = await import('../services/analyzer.js')
    await analyzeMeal({ note: 'a sandwich' })

    expect(fetch).toHaveBeenCalledTimes(4)
    for (const [, opts] of fetch.mock.calls) {
      const body = JSON.parse(opts.body)
      expect(body.model).toBe('gpt-6.1-terra')
      expect(body.reasoning_effort).toBe('low')
    }
  })

  it('throws NoApiKeyError when no API key', async () => {
    saveSettings({ provider: 'claude', claudeApiKey: '' })

    const { analyzeMeal, NoApiKeyError } = await import('../services/analyzer.js')
    await expect(analyzeMeal({ foodImage: null, labelImage: null, note: 'test' }))
      .rejects.toThrow(NoApiKeyError)
  })
})
