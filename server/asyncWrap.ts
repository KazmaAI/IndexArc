import type { NextFunction, Request, Response } from "express";

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

// Express 4 does not catch rejected promises from async handlers — a throw
// after an await leaves the request hanging forever (and can half-apply a
// multi-step operation). Wrap every async route handler.
export function wrapAsync(fn: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

/**
 * Wrap every async handler already registered on an app or router, including
 * nested routers. Call it once after all routes are mounted: a handler added
 * without `wrapAsync` is then covered too, instead of hanging its request the
 * first time it throws outside its own try/catch.
 */
export function guardAsyncHandlers(appOrRouter: unknown): number {
  let wrapped = 0;
  const seen = new Set<unknown>();
  const visit = (stack: unknown): void => {
    if (!Array.isArray(stack) || seen.has(stack)) return;
    seen.add(stack);
    for (const layer of stack as Array<{ handle?: unknown; route?: { stack?: unknown } }>) {
      if (layer.route) visit(layer.route.stack);
      const handle = layer.handle as (((...args: never[]) => unknown) & { stack?: unknown; length: number }) | undefined;
      if (typeof handle !== "function") continue;
      if (handle.stack) {
        visit(handle.stack);
        continue;
      }
      // Error middleware (4 arguments) keeps its arity; only request handlers are wrapped.
      if (handle.constructor?.name === "AsyncFunction" && handle.length < 4) {
        layer.handle = wrapAsync(handle as unknown as AsyncHandler);
        wrapped++;
      }
    }
  };
  const target = appOrRouter as { _router?: { stack?: unknown }; stack?: unknown };
  visit(target?._router?.stack ?? target?.stack);
  return wrapped;
}

/** Async request handlers that would still reject unhandled (test helper). */
export function unguardedAsyncHandlers(appOrRouter: unknown): number {
  let count = 0;
  const seen = new Set<unknown>();
  const visit = (stack: unknown): void => {
    if (!Array.isArray(stack) || seen.has(stack)) return;
    seen.add(stack);
    for (const layer of stack as Array<{ handle?: unknown; route?: { stack?: unknown } }>) {
      if (layer.route) visit(layer.route.stack);
      const handle = layer.handle as (((...args: never[]) => unknown) & { stack?: unknown; length: number }) | undefined;
      if (typeof handle !== "function") continue;
      if (handle.stack) visit(handle.stack);
      else if (handle.constructor?.name === "AsyncFunction" && handle.length < 4) count++;
    }
  };
  const target = appOrRouter as { _router?: { stack?: unknown }; stack?: unknown };
  visit(target?._router?.stack ?? target?.stack);
  return count;
}
