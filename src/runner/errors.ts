export class BudgetExceededError extends Error {
  readonly used: number;
  readonly limit: number;
  constructor(used: number, limit: number) {
    super(`Daily LLM budget exhausted: ${used}/${limit} calls`);
    this.name = "BudgetExceededError";
    this.used = used;
    this.limit = limit;
  }
}

export class InvalidOutputError extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super(`LLM output invalid after retry: ${detail}`);
    this.name = "InvalidOutputError";
    this.detail = detail;
  }
}
