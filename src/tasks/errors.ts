// Errors the service throws on purpose. The MCP layer turns each into a
// tool result with isError: true and a plain sentence, so the calling Claude
// session can correct itself (re-read the task, pick a known project).

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends Error {
  constructor(
    public readonly taskId: string,
    public readonly currentVersion: number,
  ) {
    super(
      `task ${taskId} changed since you read it (it is now version ${currentVersion}); read it again with get_task and retry`,
    );
    this.name = "ConflictError";
  }
}

export class InvalidStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidStateError";
  }
}

export function isExpectedError(e: unknown): e is Error {
  return e instanceof NotFoundError || e instanceof ConflictError || e instanceof InvalidStateError;
}
