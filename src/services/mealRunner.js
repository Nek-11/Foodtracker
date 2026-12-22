import { analyzeMeal, reanalyzeMeal, isNetworkError, isInFlight, markInFlight, unmarkInFlight } from './analyzer.js'
import { getMeals, updateMeal, getPendingData, keepPhotos } from './storage.js'
import { friendlyError } from '../utils/errorMessages.js'

/**
 * Analyze a stored meal and save the outcome on it. A meal that already has an
 * analysis is re-analyzed with the user's notes; otherwise it's a first analysis.
 *
 * The status is set synchronously, so callers can refresh right after calling.
 *
 * @param {string} id
 * @param {object} [data] - { foodImage, labelImage, note }, defaults to what was stored
 * @returns {Promise<string|null>} final status, or null if there was nothing to run
 */
export async function processMeal(id, data = getPendingData(id)) {
  const meal = getMeals().find(m => m.id === id)
  if (!meal || isInFlight(id)) return null

  if (!meal.analysis && !data) {
    updateMeal(id, { status: 'error', errorMessage: "This meal couldn't be analyzed. Please log it again." })
    return 'error'
  }

  markInFlight(id)
  updateMeal(id, { status: 'analyzing', errorMessage: null })
  try {
    const images = { foodImage: data?.foodImage || null, labelImage: data?.labelImage || null }
    let analysis
    if (meal.analysis) {
      const note = [meal.userNotes, meal.note].filter(Boolean).join('\n')
      analysis = await reanalyzeMeal({ ...images, note, previousAnalysis: meal.analysis })
      // The user has already had their say — don't ask again
      analysis = { ...analysis, flagged: false }
    } else {
      analysis = await analyzeMeal({ ...images, note: data.note || '' })
    }
    updateMeal(id, { analysis, status: 'done' })
    keepPhotos(id)
    return 'done'
  } catch (err) {
    // Network failures are usually iOS suspending the page or a brief wifi
    // drop — 'interrupted' meals resume quietly when the app is next in focus.
    const status = isNetworkError(err) ? 'interrupted' : 'error'
    updateMeal(id, {
      status,
      errorMessage: status === 'interrupted'
        ? 'Paused — will resume when the connection is back.'
        : friendlyError(err),
    })
    return status
  } finally {
    unmarkInFlight(id)
  }
}
