import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

interface ClientErrorBody {
  statusCode: number;
  message: string;
  error: string;
}

/**
 * Maps driver/ORM errors that originate from bad client input to a proper 4xx.
 * Matching is by error name/code (not instanceof) so it works across duplicated
 * package copies and never needs to import mongoose into the filter.
 * Returns null for anything that is genuinely a server fault.
 */
export function classifyClientDataError(exception: unknown): ClientErrorBody | null {
  if (typeof exception !== 'object' || exception === null) return null;
  const e = exception as { name?: string; code?: number | string; message?: string };

  // new Types.ObjectId('not-an-id') and similar
  if (e.name === 'BSONError' || e.name === 'BSONTypeError') {
    return { statusCode: 400, message: 'validation.invalid_id', error: 'Bad Request' };
  }
  // Mongoose could not cast a value (e.g. findById('abc'), a string where a number is expected)
  if (e.name === 'CastError') {
    return { statusCode: 400, message: 'validation.invalid_value', error: 'Bad Request' };
  }
  // Mongoose schema validation (required field missing, enum mismatch, ...)
  if (e.name === 'ValidationError') {
    return { statusCode: 400, message: 'validation.failed', error: 'Bad Request' };
  }
  // MongoServerError E11000
  if (e.code === 11000) {
    return { statusCode: 409, message: 'validation.duplicate', error: 'Conflict' };
  }
  return null;
}

/**
 * Last line of defence for every HTTP error.
 *
 * - HttpExceptions keep their existing body (status, message, error), so
 *   current clients that read `message` / i18n keys are unaffected. We only
 *   add `requestId` so a user-reported error can be matched to a log line.
 * - Anything else is an unexpected failure: the stack is logged server-side
 *   and the client gets a generic 500 with no internals leaked.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    // Socket.IO / non-HTTP contexts are handled by their own adapters.
    if (host.getType() !== 'http') throw exception;

    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();
    const requestId = req.id;

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const payload =
        typeof body === 'string'
          ? { statusCode: status, message: body }
          : { ...(body as Record<string, unknown>) };

      if (status >= 500) {
        this.logger.error(`[${requestId}] ${req.method} ${req.url} -> ${status}`, exception.stack);
      }
      res.status(status).json({ ...payload, requestId });
      return;
    }

    // Errors caused by what the client sent (a malformed id, a value of the
    // wrong type, a duplicate key) are the client's fault: answer 4xx, not 500.
    const clientError = classifyClientDataError(exception);
    if (clientError) {
      res.status(clientError.statusCode).json({ ...clientError, requestId });
      return;
    }

    const error = exception instanceof Error ? exception : new Error(String(exception));
    this.logger.error(
      `[${requestId}] Unhandled ${req.method} ${req.url}: ${error.message}`,
      error.stack,
    );
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
      requestId,
    });
  }
}
