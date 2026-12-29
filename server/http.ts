import type { RequestHandler } from 'express'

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
