/** The TMS understood the request and said no. Retrying will not help. */
export class TmsRejected extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(`TMS rejected the request (${status} ${code}): ${message}`);
    this.name = 'TmsRejected';
  }
}

/** We ran out of retries. A write may or may not have been applied. */
export class TmsUnavailable extends Error {
  constructor(readonly attempts: number, readonly lastProblem: string) {
    super(`TMS unavailable after ${attempts} attempts: ${lastProblem}`);
    this.name = 'TmsUnavailable';
  }
}
