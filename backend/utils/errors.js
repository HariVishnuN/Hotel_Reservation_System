export class AppError extends Error {
  constructor(statusCode, message, code = 'APP_ERROR', details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function formatErrorBody(code = 'APP_ERROR', message = 'Request failed.', details = null) {
  return {
    error: {
      code,
      message,
      ...(details ? { details } : {})
    }
  };
}

export function sendError(res, statusCode, code, message, details = null, extra = {}) {
  return res.status(statusCode).json({
    ...formatErrorBody(code, message, details),
    ...extra
  });
}
