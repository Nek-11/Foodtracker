/** Error from an AI provider, keeping the HTTP status so it can be explained properly. */
export class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }

  static async fromResponse(response, label) {
    const body = await response.json().catch(() => ({}))
    return new ApiError(body?.error?.message || `${label} error ${response.status}`, response.status)
  }
}
