export class CliError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'CliError';
    this.exitCode = options.exitCode ?? 1;
    this.status = options.status ?? null;
    this.code = options.code ?? null;
    this.retryAfter = options.retryAfter ?? null;
  }
}

export class UsageError extends CliError {
  constructor(message) {
    super(message, { exitCode: 2, code: 'usage_error' });
    this.name = 'UsageError';
  }
}
