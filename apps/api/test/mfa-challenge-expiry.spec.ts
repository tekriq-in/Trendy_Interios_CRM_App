import { isMfaChallengeExpired } from '@ti/shared';

describe('isMfaChallengeExpired', () => {
  it('separates a dead challenge from a wrong code', () => {
    expect(isMfaChallengeExpired('auth.invalid_token')).toBe(true);
    expect(isMfaChallengeExpired('auth.invalid_mfa_token')).toBe(false);
  });
});
