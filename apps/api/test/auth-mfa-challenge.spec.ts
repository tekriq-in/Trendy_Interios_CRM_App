import { JwtService } from '@nestjs/jwt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import * as bcrypt from 'bcrypt';
import * as speakeasy from 'speakeasy';
import { Types } from 'mongoose';
import { AuthService } from '../src/modules/auth/auth.service';
import { MfaVerifyDto } from '../src/modules/auth/dto/login.dto';

const secret = speakeasy.generateSecret().base32;
const env: Record<string, string> = { JWT_SECRET: 'access-secret', JWT_REFRESH_SECRET: 'refresh-secret' };

async function setup() {
  const user = {
    _id: new Types.ObjectId(),
    email: 'md@example.com',
    mfaEnabled: true,
    mfaSecret: secret,
    passwordHash: await bcrypt.hash('correct-password', 4),
  };
  const chain = () => ({
    select: jest.fn().mockReturnThis(),
    populate: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(user),
  });
  const userModel = { findOne: jest.fn(chain), findByIdAndUpdate: jest.fn() };
  const jwt = new JwtService({ secret: env.JWT_SECRET });
  const config = { get: (_k: string, d?: string) => d, getOrThrow: (k: string) => env[k] };
  const service = new AuthService(userModel as never, jwt, config as never, {} as never);
  const code = () => speakeasy.totp({ secret, encoding: 'base32' });
  const login = async () =>
    (await service.login('md@example.com', 'correct-password')) as { challengeToken: string };
  return { service, jwt, user, userModel, code, login };
}

describe('MFA challenge', () => {
  it('login returns a challenge instead of the user id, and it completes sign-in', async () => {
    const { service, code, login } = await setup();
    const result = await login();
    expect(result).toEqual({ requiresMfa: true, challengeToken: expect.any(String) });
    await expect(service.verifyMfa(result.challengeToken, code())).resolves.toHaveProperty('accessToken');
  });

  it('rejects a valid code presented with only a user id, or a forged or expired challenge', async () => {
    const { service, jwt, user, code } = await setup();
    const sub = String(user._id);
    const forged = [
      sub,
      jwt.sign({ sub }), // signed like an access token
      jwt.sign({ sub }, { secret: `${env.JWT_SECRET}:mfa-challenge`, expiresIn: -10 }),
    ];
    for (const challenge of forged) {
      await expect(service.verifyMfa(challenge, code())).rejects.toThrow('auth.invalid_token');
    }
  });

  it('issues a challenge that does not work as an access token and expires in 5 minutes', async () => {
    const { jwt, login } = await setup();
    const { challengeToken } = await login();
    expect(() => jwt.verify(challengeToken)).toThrow('invalid signature');
    const { iat, exp } = jwt.decode(challengeToken) as { iat: number; exp: number };
    expect(exp - iat).toBe(300);
  });

  it('still requires the right code, and an active user', async () => {
    const { service, userModel, login } = await setup();
    const { challengeToken } = await login();
    await expect(service.verifyMfa(challengeToken, '000000x')).rejects.toThrow('auth.invalid_mfa_token');
    expect(userModel.findOne).toHaveBeenLastCalledWith(
      expect.objectContaining({ isActive: true, mfaEnabled: true }),
    );
  });

  it('the request body must carry challengeToken', async () => {
    const errors = await validate(plainToInstance(MfaVerifyDto, { userId: 'abc', token: '123456' }));
    expect(errors.map((e) => e.property)).toContain('challengeToken');
  });
});
