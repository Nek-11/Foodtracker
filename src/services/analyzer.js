import { getSettings } from './storage.js'
import * as claude from './claude.js'
import * as openai from './openai.js'
import { CLAUDE_MODEL, OPENAI_MODEL, REASONING_EFFORT } from './models.js'
import { combineAnalyses } from '../utils/nutritionUtils.js'

/** Thrown when no API key is configured — pending data is preserved so user can retry. */
export class NoApiKeyError extends Error {
  constructor() {
    super('No API key configured')
    this.name = 'NoApiKeyError'
  }
}

/**
 * Test whether an error is a transient network failure (typical when iOS
 * suspends the page during a phone-lock, the wifi blips, etc.). The caller
 * should keep the meal in a "retryable" state instead of marking it failed.
 */
export function isNetworkError(err) {
  if (!err) return false
  if (err.name === 'NetworkError' || err.name === 'AbortError') return true
  if (err instanceof TypeError) return true
  const msg = (err.message || String(err)).toLowerCase()
  return msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('load failed')
}

// In-memory set of meal IDs whose analyze() promise is still pending in this
// JS context. Used by the auto-resume logic so it doesn't kick off a duplicate
// fetch while the original is still running.
const _inFlight = new Set()
export function markInFlight(id)   { _inFlight.add(id) }
export function unmarkInFlight(id) { _inFlight.delete(id) }
export function isInFlight(id)     { return _inFlight.has(id) }

function resolveParams(settings) {
  const provider = settings.provider || 'claude'
  const apiKey = provider === 'openai' ? settings.openaiApiKey : settings.claudeApiKey
  return { provider, apiKey }
}

function appendHabits(note, settings) {
  const habits = (settings.habits || []).filter(h => h.trim())
  if (habits.length === 0) return note
  const habitsContext = `\n\nUser's recurring habits (ONLY apply a habit if it is clearly relevant to this specific meal — ignore habits that don't match what's being logged):\n${habits.map(h => `- ${h}`).join('\n')}`
  return (note || '') + habitsContext
}

// Photo estimates vary between runs, so take several and combine them.
// Text-only meals are consistent enough for a single call.
const PHOTO_RUNS = 3

async function runAnalyses(method, { foodImage, labelImage, note, previousAnalysis }) {
  const settings = getSettings()
  const { provider, apiKey } = resolveParams(settings)

  if (!apiKey?.trim()) throw new NoApiKeyError()

  const service = provider === 'openai' ? openai : claude
  const params = {
    apiKey: apiKey.trim(),
    model: provider === 'openai' ? OPENAI_MODEL : CLAUDE_MODEL,
    reasoningEffort: REASONING_EFFORT,
    foodImage,
    labelImage,
    note: appendHabits(note, settings),
    previousAnalysis,
  }

  const runs = foodImage || labelImage ? PHOTO_RUNS : 1
  const settled = await Promise.allSettled(
    Array.from({ length: runs }, () => service[method](params))
  )
  const successful = settled.filter(r => r.status === 'fulfilled').map(r => r.value)

  // All failed — surface the first error
  if (successful.length === 0) throw settled[0].reason

  return combineAnalyses(successful)
}

export function analyzeMeal(params) {
  return runAnalyses('analyzeMeal', params)
}

export function reanalyzeMeal(params) {
  return runAnalyses('reanalyzeMeal', params)
}
