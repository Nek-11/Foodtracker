/**
 * Convert raw API / network errors into friendly, actionable messages.
 */
export function friendlyError(err) {
  // No API key configured
  if (err?.name === 'NoApiKeyError') {
    return 'No API key set — go to Settings to add a Claude or OpenAI key, then tap Retry.'
  }

  const status = err?.status
  const msg = (err?.message || String(err)).toLowerCase()

  if (err instanceof TypeError || msg.includes('failed to fetch') || msg.includes('networkerror')) {
    return 'No network connection — check your internet and try again.'
  }
  if (status === 401 || msg.includes('unauthorized') || msg.includes('api key') || msg.includes('api-key')) {
    return 'Invalid API key — double-check the key you entered in Settings.'
  }
  // Providers report this with different statuses (400, 402, 429)
  if (msg.includes('credit balance') || msg.includes('quota') || msg.includes('billing')) {
    return 'Your AI account is out of credit — top it up, then try again.'
  }
  if (status === 403 || msg.includes('forbidden')) {
    return "API key doesn't have permission for this request — check your account plan."
  }
  if (status === 429 || msg.includes('rate limit')) {
    return 'Rate limit reached — wait a moment, then try again.'
  }
  if (status >= 500 || msg.includes('overloaded')) {
    return 'The AI service is temporarily unavailable — try again in a minute.'
  }
  if (msg.includes('context length') || msg.includes('too long') || msg.includes('max token')) {
    return 'The meal description is too long. Shorten your note and try again.'
  }
  if (status === 413 || (status === 400 && msg.includes('image'))) {
    return 'The image may be too large or in an unsupported format. Try a different photo.'
  }
  if (!status && (msg.includes('json') || msg.includes('unexpected response'))) {
    return 'AI returned an unreadable response. Add a text description and try again.'
  }

  return err?.message || 'Something went wrong — please try again.'
}
