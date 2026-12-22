/**
 * Stable error codes. They are part of the public contract of the API and the
 * MCP tools, so clients (and AI assistants) can react to them reliably.
 */
export const ERROR_STATUS = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  EMAIL_TAKEN: 409,
  RESTAURANT_CLOSED: 409,
  DIFFERENT_RESTAURANT: 409,
  DIET_CONFLICT: 422,
  ALLERGEN_CONFLICT: 422,
  OVER_LIMIT: 422,
  EMPTY_CART: 422,
  CONFIRMATION_REQUIRED: 400,
  CONFIRMATION_INVALID: 404,
  CONFIRMATION_EXPIRED: 410,
  CONFIRMATION_USED: 409,
  CART_CHANGED: 409,
  SECOND_CONFIRMATION_REQUIRED: 428,
  CANNOT_CANCEL: 409,
  RATE_LIMITED: 429,
  LLM_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = ERROR_STATUS[code];
  }

  toJSON() {
    return { code: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) };
  }
}
