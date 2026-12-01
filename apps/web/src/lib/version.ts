// Set at build time from `git describe --tags --always` (see vite.config.ts).
declare const __APP_VERSION__: string;

export const APP_VERSION: string = __APP_VERSION__;
