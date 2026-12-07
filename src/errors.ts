export class WebOSError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** A socket closed, could not be opened, or received no answer. */
export class UnreachableError extends WebOSError {}

/** The TV sent an explicit refusal. */
export class RefusedError extends WebOSError {}

/** The on-screen approval expired or registration did not return a key. */
export class PairingError extends WebOSError {}
