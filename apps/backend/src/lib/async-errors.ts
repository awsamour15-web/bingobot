import { Router, type NextFunction } from 'express';

type AnyHandler = (this: unknown, ...args: unknown[]) => unknown;
type PatchTarget = Record<string, AnyHandler>;

const wrappedHandlers = new WeakSet<AnyHandler>();
const methods = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'all', 'use'] as const;

function wrapHandler(handler: unknown): unknown {
  if (typeof handler !== 'function') return handler;

  const fn = handler as AnyHandler;
  if (wrappedHandlers.has(fn)) return fn;

  // Express error-handling middleware has four parameters and must not be
  // converted into ordinary middleware. Its own internals remain responsible
  // for forwarding errors.
  if (fn.length === 4) return fn;

  const wrapped: AnyHandler = function (...args: unknown[]) {
    const next = args[args.length - 1];
    if (typeof next !== 'function') return fn.apply(this, args);

    const done = next as NextFunction;
    try {
      return Promise.resolve(fn.apply(this, args)).catch(done);
    } catch (err) {
      done(err);
      return undefined;
    }
  };

  wrappedHandlers.add(wrapped);
  return wrapped;
}

function patchMethod(target: PatchTarget, method: string): void {
  const original = target[method];
  if (typeof original !== 'function') return;
  if (wrappedHandlers.has(original)) {
    console.error('PATCH_SKIP', method, original.name);
    return;
  }

  const patched: AnyHandler = function (...args: unknown[]) {
    // Express app.get(setting) is a setting getter, not route registration.
    if (method === 'get' && args.length < 2) return original.apply(this, args);

    if (method === 'use') return original.apply(this, args.map(wrapHandler));

    const path = args[0];
    const rest = args.slice(1).map(wrapHandler);
    return original.apply(this, [path, ...rest]);
  };

  wrappedHandlers.add(patched);
  target[method] = patched;
}

export function patchAsyncErrors(app?: unknown): void {
  // Express 4's Router() returns a callable router. Its verb/middleware
  // methods are attached to the exported Router factory, not
  // Router.prototype (and the router itself uses a private prototype).
  const routerTarget = Router as unknown as PatchTarget;
  for (const method of methods) patchMethod(routerTarget, method);

  if (app && (typeof app === 'object' || typeof app === 'function')) {
    const appTarget = app as PatchTarget;
    for (const method of methods) patchMethod(appTarget, method);
  }
}
