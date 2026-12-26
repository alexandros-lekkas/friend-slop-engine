// The one module only Cloudflare has. Declared here in two lines, because the whole of @cloudflare/workers-types would
// replace the browser's own types (Response, WebSocket) for every other part of this package.
declare module 'cloudflare:workers' {
  export abstract class DurableObject<Env = unknown> {
    protected ctx: import('./runtime.ts').State;
    protected env: Env;
    constructor(ctx: import('./runtime.ts').State, env: Env);
  }
}
