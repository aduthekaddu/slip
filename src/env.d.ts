declare namespace App {
  interface Locals {
    // The account the auth server verified for this request, or null when signed out.
    guest?: string;
    viewer: import('./lib/server/auth.ts').Viewer | null;
  }
}
