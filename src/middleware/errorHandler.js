function notFound(req, res) {
  res.status(404).json({ error: 'Route not found', path: req.originalUrl });
}

function errorHandler(error, req, res, next) {
  console.error('[api] Request error:', error);
  if (res.headersSent) return next(error);
  res.status(error.status || 500).json({ error: error.message || 'Internal server error' });
}

module.exports = { notFound, errorHandler };
