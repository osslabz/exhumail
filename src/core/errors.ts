export class ExhumailError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message}`
    : String(error);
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

export class QueryTooComplexError extends ExhumailError {
  // Class names are mangled in the production bundle; the literal still matches across the worker boundary.
  override readonly name = 'QueryTooComplexError';
}
