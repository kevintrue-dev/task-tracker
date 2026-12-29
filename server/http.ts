import type { ErrorRequestHandler, RequestHandler } from 'express'

// HTML forms on other websites can't send JSON, so refusing everything
// else stops them from submitting data to the API.
export const requireJson: RequestHandler = (req, res, next) => {
  const isRead = req.method === 'GET' || req.method === 'HEAD'
  const mediaType = req.headers['content-type']
    ?.split(';')[0]
    .trim()
    .toLowerCase()

  if (isRead || mediaType === undefined || mediaType === 'application/json') {
    next()
    return
  }

  res.status(415).json({ error: 'Content-Type must be application/json' })
}

export const apiErrorHandler: ErrorRequestHandler = (
  error,
  _req,
  res,
  next,
) => {
  // Part of a response was already sent, so let Express close the connection.
  if (res.headersSent) {
    next(error)
    return
  }

  // Don't log these: a JSON parsing error contains the request body,
  // which could include a password.
  if (error?.status === 413) {
    res.status(413).json({ error: 'request body is too large' })
    return
  }
  if (error?.status >= 400 && error?.status < 500) {
    res.status(error.status).json({ error: 'invalid request' })
    return
  }

  console.error(
    'API request failed:',
    error instanceof Error ? error.stack : error,
  )
  res.status(500).json({ error: 'internal server error' })
}
