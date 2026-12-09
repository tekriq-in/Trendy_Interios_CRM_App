import { Controller, Get, Post, Patch, Param, Query, Body, Headers, RawBodyRequest, Req, UseGuards, ForbiddenException, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ConfigService } from '@nestjs/config';
import { PERMISSIONS } from '@ti/shared';
import { WebhooksService } from './webhooks.service';

@Controller('webhooks')
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);

  constructor(
    private readonly webhooksService: WebhooksService,
    private readonly config: ConfigService,
  ) {}

  /** Meta webhook verification handshake */
  @Get('whatsapp')
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ): number {
    const expected = this.config.get<string>('WA_VERIFY_TOKEN');
    // Without a configured token, `undefined === undefined` would pass.
    if (expected && mode === 'subscribe' && token === expected) {
      this.logger.log('WhatsApp webhook verified');
      return Number(challenge);
    }
    throw new ForbiddenException('Invalid verify token');
  }

  /** Inbound messages and delivery status updates from Meta */
  @Post('whatsapp')
  async receive(
    @Headers('x-hub-signature-256') sig: string,
    @Req() req: RawBodyRequest<{ rawBody?: Buffer }>,
    @Body() body: Record<string, unknown>,
  ): Promise<{ status: string }> {
    const appSecret = this.config.get<string>('META_APP_SECRET');
    // Fail closed: with no app secret we cannot authenticate the sender, and
    // this endpoint is public. Accepting unsigned payloads in production would
    // let anyone forge "client replies". (Unsigned is still allowed in dev so
    // the flow can be exercised locally without Meta.)
    if (!appSecret && process.env.NODE_ENV === 'production') {
      this.logger.warn('Rejected inbound WhatsApp webhook: META_APP_SECRET is not configured');
      throw new ForbiddenException('Webhook not configured');
    }
    if (appSecret) {
      if (!sig) throw new ForbiddenException('Missing signature');
      const rawBody = req.rawBody;
      if (!rawBody) throw new ForbiddenException('Raw body unavailable');
      const expected = 'sha256=' + createHmac('sha256', appSecret).update(rawBody).digest('hex');
      const sigBuf = Buffer.from(sig);
      const expBuf = Buffer.from(expected);
      if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
        throw new ForbiddenException('Invalid signature');
      }
    }
    await this.webhooksService.handleInbound(body as never);
    return { status: 'ok' };
  }

  /**
   * Client reply inbox — MD/GM only. Previously any logged-in user (including
   * Employees, who must not see client conversations) could read it.
   */
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermissions(PERMISSIONS.APPROVALS_DECIDE)
  @Get('client-messages')
  findClientMessages() {
    return this.webhooksService.findClientMessages();
  }

  /** Mark a client message as read (same MD/GM restriction as the inbox) */
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermissions(PERMISSIONS.APPROVALS_DECIDE)
  @Patch('client-messages/:id/read')
  async markRead(@Param('id') id: string): Promise<{ ok: boolean }> {
    await this.webhooksService.markMessageRead(id);
    return { ok: true };
  }
}
