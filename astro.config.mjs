import node from '@astrojs/node';
import { defineConfig, envField } from 'astro/config';

// Runtime settings are server secrets: Astro reads them from the environment when the
// server starts and never inlines them into the build.
export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  env: {
    schema: {
      SLIP_ORIGIN: envField.string({ context: 'server', access: 'secret', url: true }),
      SUPABASE_URL: envField.string({ context: 'server', access: 'secret', url: true }),
      SUPABASE_PUBLISHABLE_KEY: envField.string({ context: 'server', access: 'secret', min: 1 }),
      DATABASE_URL: envField.string({ context: 'server', access: 'secret', min: 1 }),
      SLIP_SECRET: envField.string({ context: 'server', access: 'secret', min: 32 }),
    },
  },
});
