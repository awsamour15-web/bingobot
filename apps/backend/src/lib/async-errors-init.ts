import { patchAsyncErrors } from './async-errors.js';

// Install before any routers are constructed and before routes are registered.
patchAsyncErrors();
