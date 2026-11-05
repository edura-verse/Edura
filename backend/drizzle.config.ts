import { defineConfig } from 'drizzle-kit';

// Each module owns its tables: schema lives next to the module that owns it.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./src/modules/**/infrastructure/schema.ts', './src/platform/**/schema.ts'],
  out: '../database/migrations',
});
