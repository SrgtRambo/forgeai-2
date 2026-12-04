// Minimal ambient types for the `jsdom` package: @types/jsdom is not
// installed, and store-built.test.ts only needs the JSDOM constructor
// plus the window it returns. Keep this narrow — if the test ever needs
// more of the API, prefer installing @types/jsdom instead of growing it.
declare module "jsdom" {
  export class JSDOM {
    constructor(
      html: string,
      options?: { url?: string; runScripts?: "outside-only" | "dangerously" },
    );
    readonly window: Window & { eval(code: string): unknown; Event: typeof Event };
  }
}
