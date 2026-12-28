/**
 * True when /auth/mfa/verify refused the challenge itself (expired, or the account
 * changed) rather than the code: the user has to enter their password again.
 */
export const isMfaChallengeExpired = (apiMessage: unknown): boolean =>
  apiMessage === 'auth.invalid_token';
