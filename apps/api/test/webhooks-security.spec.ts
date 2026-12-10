import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHmac } from 'crypto';
import { PERMISSIONS } from '@ti/shared';
import { WebhooksController } from '../src/modules/webhooks/webhooks.controller';
import { PermissionsGuard } from '../src/common/guards/permissions.guard';
import { PERMISSIONS_KEY } from '../src/common/decorators/permissions.decorator';

const SECRET = 'meta-app-secret';

function makeController(env: Record<string, string | undefined>) {
  const service = { handleInbound: jest.fn().mockResolvedValue(undefined) };
  const config = { get: (k: string) => env[k] };
  const controller = new WebhooksController(service as never, config as never);
  return { controller, service };
}

const sign = (raw: Buffer) => 'sha256=' + createHmac('sha256', SECRET).update(raw).digest('hex');

describe('WebhooksController.receive (public endpoint)', () => {
  const original = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = original;
  });

  const body = { entry: [] };
  const raw = Buffer.from(JSON.stringify(body));

  it('rejects unsigned payloads in production when no app secret is configured (fail closed)', async () => {
    process.env.NODE_ENV = 'production';
    const { controller, service } = makeController({});
    await expect(controller.receive('', { rawBody: raw } as never, body)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.handleInbound).not.toHaveBeenCalled();
  });

  it('still accepts unsigned payloads outside production so the flow can be tried locally', async () => {
    process.env.NODE_ENV = 'development';
    const { controller, service } = makeController({});
    await expect(controller.receive('', { rawBody: raw } as never, body)).resolves.toEqual({
      status: 'ok',
    });
    expect(service.handleInbound).toHaveBeenCalledTimes(1);
  });

  it('accepts a correctly signed payload when the secret is configured', async () => {
    process.env.NODE_ENV = 'production';
    const { controller, service } = makeController({ META_APP_SECRET: SECRET });
    await controller.receive(sign(raw), { rawBody: raw } as never, body);
    expect(service.handleInbound).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['missing signature', ''],
    ['wrong signature', 'sha256=' + '0'.repeat(64)],
    ['signature of a different body', sign(Buffer.from('{"other":1}'))],
  ])('rejects %s', async (_name, sig) => {
    const { controller, service } = makeController({ META_APP_SECRET: SECRET });
    await expect(controller.receive(sig, { rawBody: raw } as never, body)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.handleInbound).not.toHaveBeenCalled();
  });
});

describe('WebhooksController.verify (Meta handshake)', () => {
  it('rejects when no verify token is configured, even if the caller sends none', () => {
    const { controller } = makeController({});
    // undefined === undefined used to pass this check
    expect(() => controller.verify('subscribe', undefined as never, '123')).toThrow(
      ForbiddenException,
    );
  });

  it('echoes the challenge only for the configured token', () => {
    const { controller } = makeController({ WA_VERIFY_TOKEN: 'tok' });
    expect(controller.verify('subscribe', 'tok', '42')).toBe(42);
    expect(() => controller.verify('subscribe', 'wrong', '42')).toThrow(ForbiddenException);
  });
});

describe('client message inbox authorisation', () => {
  const proto = WebhooksController.prototype;
  const guard = new PermissionsGuard(new Reflector());
  const ctxFor = (handler: () => unknown, perms: string[]) =>
    ({
      getHandler: () => handler,
      getClass: () => WebhooksController,
      switchToHttp: () => ({ getRequest: () => ({ user: { rolePermissions: perms } }) }),
    }) as unknown as ExecutionContext;

  it.each(['findClientMessages', 'markRead'] as const)(
    '%s requires approvals:decide',
    (method) => {
      expect(Reflect.getMetadata(PERMISSIONS_KEY, proto[method])).toEqual([
        PERMISSIONS.APPROVALS_DECIDE,
      ]);
    },
  );

  it('lets MD/GM (approvals:decide) in and keeps an Employee out', () => {
    expect(guard.canActivate(ctxFor(proto.findClientMessages, [PERMISSIONS.APPROVALS_DECIDE]))).toBe(
      true,
    );
    expect(() =>
      guard.canActivate(ctxFor(proto.findClientMessages, [PERMISSIONS.PROJECTS_READ_OWN])),
    ).toThrow(ForbiddenException);
  });
});
