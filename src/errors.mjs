export class GameDebugError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = "GameDebugError";
    this.code = code;
    this.details = details;
  }
}

export function fail(code, message, details) {
  throw new GameDebugError(code, message, details);
}

export function asPublicError(error) {
  if (error instanceof GameDebugError) {
    return {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    };
  }
  if (error instanceof TypeError) {
    return {
      error: {
        code: "invalid_arguments",
        message: error.message,
      },
    };
  }
  return {
    error: {
      code: "internal_error",
      message: error instanceof Error ? error.message : String(error),
    },
  };
}
