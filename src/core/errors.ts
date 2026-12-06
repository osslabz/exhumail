export class ExhumailError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

export const NO_ERROR_DETAILS = 'No details were given.';

/** For UI text: the message only, since class names say nothing to a user and are mangled in production builds. */
export function describeError(error: unknown): string {
  const description = error instanceof Error ? error.message : String(error);
  return description === '' ? NO_ERROR_DETAILS : description;
}

/** For logs: `Name: message`, or the name alone for an empty message. */
export function describeErrorForLog(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.message === '' ? error.name : `${error.name}: ${error.message}`;
}

export class MessageParseError extends ExhumailError {}

export class FormatError extends ExhumailError {}

export class SchemaVersionError extends ExhumailError {
  readonly found: number;
  readonly supported: number;

  constructor(found: number, supported: number) {
    super(
      `Index schema version ${found} is newer than the supported version ${supported}`,
    );
    this.found = found;
    this.supported = supported;
  }
}

export class InvalidSchemaVersionError extends ExhumailError {
  constructor(value: string) {
    super(`Index schema version "${value}" is not a number`);
  }
}

/** The SQLite engine did not load, so the app cannot start. */
export class EngineLoadError extends ExhumailError {
  // Class names are mangled in the production bundle; the literal still matches across the worker boundary.
  override readonly name = 'EngineLoadError';
}

export class QueryTooComplexError extends ExhumailError {
  // Class names are mangled in the production bundle; the literal still matches across the worker boundary.
  override readonly name = 'QueryTooComplexError';
}
