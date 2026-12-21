export class AppError extends Error {
  constructor(message, { code = 'request_failed', statusCode = 500, category = 'server', retryable = false } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.category = category;
    this.retryable = retryable;
  }
}

export class RequestValidationError extends AppError {
  constructor(message, code = 'invalid_request') {
    super(message, { code, statusCode: 400, category: 'validation' });
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(maxBytes) {
    super(`Request is too large. The limit for this operation is ${Math.ceil(maxBytes / 1_048_576)} MB.`, {
      code: 'payload_too_large', statusCode: 413, category: 'validation',
    });
  }
}

export class ProviderError extends AppError {
  constructor(message, { code = 'provider_failed', statusCode = 502, retryable = true } = {}) {
    super(message, { code, statusCode, category: 'provider', retryable });
  }
}

export function normalizeHttpError(error) {
  if (error instanceof AppError || error?.statusCode) return error;
  const message = String(error?.message || 'The request could not be completed.');
  const lower = message.toLowerCase();
  if (/sqlite|database|constraint failed|disk i\/o/.test(lower)) {
    return new AppError('The campaign database could not complete the operation.', {
      code: 'database_failure', statusCode: 500, category: 'database', retryable: true,
    });
  }
  if (lower.includes('not found')) {
    return new AppError(message, { code: 'not_found', statusCode: 404, category: 'validation' });
  }
  if (/already|pending|in progress|cannot .* while/.test(lower)) {
    return new AppError(message, { code: 'request_conflict', statusCode: 409, category: 'validation' });
  }
  if (/required|invalid|unsupported|must |needs |cannot |expected /.test(lower)) {
    return new RequestValidationError(message);
  }
  return new AppError(message, { code: 'server_failure', statusCode: 500, category: 'server', retryable: true });
}
