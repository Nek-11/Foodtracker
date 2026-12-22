/**
 * Format a number for display (round to nearest integer).
 */
export function fmt(n) {
  return Math.round(n || 0)
}

/**
 * Return progress as a percentage (capped at 200%).
 */
export function pct(value, goal) {
  if (!goal) return 0
  return Math.min(200, Math.round((value / goal) * 100))
}

export function progressColor(value, goal) {
  const p = pct(value, goal)
  if (p <= 105) return 'text-emerald-400'
  if (p <= 120) return 'text-amber-400'
  return 'text-red-400'
}

export function progressBgColor(value, goal) {
  const p = pct(value, goal)
  if (p <= 105) return 'bg-emerald-500'
  if (p <= 120) return 'bg-amber-500'
  return 'bg-red-500'
}

// Smooth HSL gradient centered at 100% of goal, symmetric in both directions.
// 70% → light yellow-green, 80% → green, 90–110% → emerald, then mirrors back to red.
// While the day is still in progress, being under goal is expected, so it stays neutral.
export function macroProgressColorStyle(value, goal, inProgress = false) {
  if (!goal) return undefined
  if (inProgress && value < goal * 0.9) return 'hsl(150, 10%, 55%)'
  const d = Math.abs((value / goal) * 100 - 100)
  let hue
  if (d <= 10)      hue = 145                              // 90–110%: emerald
  else if (d <= 20) hue = 145 - (d - 10) * 3              // →115 green
  else if (d <= 30) hue = 115 - (d - 20) * 3              // →85  yellow-green
  else if (d <= 45) hue = 85  - (d - 30) * 2.33           // →50  amber
  else if (d <= 55) hue = 50  - (d - 45) * 2.5            // →25  orange
  else              hue = Math.max(0, 25 - (d - 55) * 1.25) // →0  red
  return `hsl(${Math.round(hue)}, 68%, 55%)`
}

/**
 * @param {string} dateStr  - YYYY-MM-DD
 * @param {string} todayKey - the user's current day, from getTodayKey(resetHour)
 */
export function formatDate(dateStr, todayKey) {
  // Both parsed as UTC, so the difference is always whole days
  const daysAgo = (Date.parse(todayKey) - Date.parse(dateStr)) / 86400000
  if (daysAgo === 0) return 'Today'
  if (daysAgo === 1) return 'Yesterday'
  const d = new Date(dateStr + 'T00:00:00')
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

export function formatTime(isoString) {
  return new Date(isoString).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

export function groupByDate(meals) {
  const groups = {}
  meals.forEach(meal => {
    const date = meal.timestamp.slice(0, 10)
    if (!groups[date]) groups[date] = []
    groups[date].push(meal)
  })
  return Object.entries(groups).sort(([a], [b]) => b.localeCompare(a))
}

// ── Meal category logic ────────────────────────────────────────────────────────

/**
 * Minimum kcal for a timed meal to qualify as Lunch or Dinner.
 * Below this it's a Snack even if the time matches.
 * (Not configurable — keep it simple.)
 */
export const MEAL_CALORIE_THRESHOLD = 400

/** Default time windows used when none are configured in Settings. */
export const DEFAULT_MEAL_SLOTS = {
  breakfast: { start: '06:00', end: '10:00' },
  lunch:     { start: '11:00', end: '14:00' },
  dinner:    { start: '18:00', end: '22:00' },
}

function timeToMins(timeStr) {
  const [h, m] = timeStr.split(':').map(Number)
  return h * 60 + (m || 0)
}

function isInSlot(currentMin, start, end) {
  const s = timeToMins(start)
  const e = timeToMins(end)
  if (s <= e) return currentMin >= s && currentMin <= e
  // Wraps midnight
  return currentMin >= s || currentMin <= e
}

/**
 * Determine meal category from time-of-day, calories, and (optionally) configured time slots.
 *
 * Rules:
 *  - Breakfast: any meal whose time falls within the breakfast window (calories irrelevant)
 *  - Lunch:     time in lunch window AND calories ≥ MEAL_CALORIE_THRESHOLD
 *  - Dinner:    time in dinner window AND calories ≥ MEAL_CALORIE_THRESHOLD
 *  - Otherwise: Snack
 *
 * @param {string}  isoTimestamp
 * @param {number}  calories
 * @param {object}  timeSlots  - { breakfast, lunch, dinner } each with { start, end } "HH:MM"
 */
export function getMealCategory(isoTimestamp, calories = 0, timeSlots = DEFAULT_MEAL_SLOTS) {
  const d   = new Date(isoTimestamp)
  const min = d.getHours() * 60 + d.getMinutes()
  const { breakfast, lunch, dinner } = { ...DEFAULT_MEAL_SLOTS, ...timeSlots }

  if (isInSlot(min, breakfast.start, breakfast.end)) return 'Breakfast'
  if (isInSlot(min, lunch.start, lunch.end) && calories >= MEAL_CALORIE_THRESHOLD) return 'Lunch'
  if (isInSlot(min, dinner.start, dinner.end) && calories >= MEAL_CALORIE_THRESHOLD) return 'Dinner'
  return 'Snack'
}

/**
 * Return the display types for a meal.
 * Respects manually-assigned mealTypes; falls back to auto-computed category.
 *
 * @param {object} meal
 * @param {object} [timeSlots] - from settings.mealTimeSlots
 */
export function getMealTypes(meal, timeSlots = DEFAULT_MEAL_SLOTS) {
  if (meal.mealTypes && meal.mealTypes.length > 0) return meal.mealTypes
  return [getMealCategory(meal.timestamp, meal.analysis?.totals?.calories || 0, timeSlots)]
}

/** All selectable meal types. */
export const ALL_MEAL_TYPES = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Drink']

export const CATEGORY_STYLES = {
  Breakfast: { pill: 'bg-orange-100 dark:bg-orange-900/30 text-orange-600 dark:text-orange-400' },
  Lunch:     { pill: 'bg-sky-100 dark:bg-sky-900/30 text-sky-600 dark:text-sky-400' },
  Dinner:    { pill: 'bg-indigo-100 dark:bg-indigo-900/30 text-indigo-500 dark:text-indigo-400' },
  Snack:     { pill: 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400' },
  Drink:     { pill: 'bg-cyan-100 dark:bg-cyan-900/30 text-cyan-600 dark:text-cyan-400' },
}

export const MACRO_LABELS = [
  { key: 'proteinG',  label: 'Protein',  unit: 'g',  color: '#60a5fa' },
  { key: 'carbsG',    label: 'Carbs',    unit: 'g',  color: '#f59e0b' },
  { key: 'fatG',      label: 'Fat',      unit: 'g',  color: '#f87171' },
  { key: 'fiberG',    label: 'Fiber',    unit: 'g',  color: '#34d399' },
  { key: 'sugarG',    label: 'Sugar',    unit: 'g',  color: '#fb923c' },
  { key: 'sodiumMg',  label: 'Sodium',   unit: 'mg', color: '#a78bfa' },
]

// ── Analysis maths ────────────────────────────────────────────────────────────

const NUTRIENT_KEYS = ['calories', 'proteinG', 'carbsG', 'sugarG', 'fatG', 'fiberG', 'sodiumMg']

function sumItems(items) {
  return Object.fromEntries(
    NUTRIENT_KEYS.map(k => [k, Math.round(items.reduce((s, i) => s + (Number(i[k]) || 0), 0))])
  )
}

function median(values) {
  const v = [...values].sort((a, b) => a - b)
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

/**
 * Combine several estimates of the same meal into one.
 *
 * Takes the median of each nutrient, so one outlier can't skew the result, and
 * scales the items of the most typical run to match those totals.
 */
export function combineAnalyses(results) {
  if (results.length === 1) return results[0]

  const target = Object.fromEntries(
    NUTRIENT_KEYS.map(k => [k, median(results.map(r => Number(r.totals?.[k]) || 0))])
  )
  const distance = r => Math.abs((Number(r.totals?.calories) || 0) - target.calories)
  const typical = results.reduce((best, r) => (distance(r) < distance(best) ? r : best))

  const rawItems = typical.items || []
  const rawSums = sumItems(rawItems)
  const items = rawItems.map(item => ({
    ...item,
    ...Object.fromEntries(NUTRIENT_KEYS.map(k => [
      k, rawSums[k] ? Math.round((Number(item[k]) || 0) * target[k] / rawSums[k]) : 0,
    ])),
  }))

  const asking = results.reduce((best, r) =>
    ((r.questions?.length || 0) > (best.questions?.length || 0) ? r : best))
  const confidence = ['low', 'medium', 'high'].find(c => results.some(r => r.confidence === c)) || 'medium'

  return {
    ...typical,
    items,
    totals: items.length ? sumItems(items) : sumItems([target]),
    confidence,
    flagged: !!asking.flagged,
    questions: asking.questions || [],
  }
}

/**
 * Apply user-corrected item weights, scaling each item's nutrients to match.
 *
 * @param {object} analysis
 * @param {Array<number|string>} weights - grams per item, by position; blank or invalid = unchanged
 */
export function applyItemWeights(analysis, weights) {
  let changed = false
  const items = (analysis.items || []).map((item, i) => {
    const from = Number(item.estimatedWeightG)
    const to   = Number(weights[i])
    if (!(from > 0) || !(to > 0) || to === Math.round(from)) return item
    changed = true
    return {
      ...item,
      ...Object.fromEntries(NUTRIENT_KEYS.map(k => [k, Math.round((Number(item[k]) || 0) * to / from)])),
      estimatedWeightG: to,
      weightConfirmed: true,
    }
  })
  return changed ? { ...analysis, items, totals: sumItems(items) } : analysis
}

/** List a previous estimate's items for a re-analysis prompt. */
export function describePreviousItems(items = []) {
  return items
    .map(i => `  - ${i.name} (~${i.estimatedWeightG || '?'}g${i.weightConfirmed ? ', weight confirmed by the user — keep it' : ''}): ${i.calories} kcal, ${i.proteinG}g protein, ${i.carbsG}g carbs, ${i.fatG}g fat`)
    .join('\n')
}

/** Questions the user can answer with a tap, if the estimate depends on them. */
export function getOpenQuestions(analysis) {
  if (!analysis?.flagged) return []
  return (analysis.questions || []).filter(q => q?.text && q.options?.length)
}

export function mealName(meal) {
  return meal.customName || meal.analysis?.mealSummary || meal.note || 'Unnamed meal'
}
