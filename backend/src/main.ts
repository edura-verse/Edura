import { createApp } from './app.js';
import { loadEnv } from './platform/config/env.js';

const env = loadEnv();
const app = await createApp(env);
await app.listen(env.PORT, '0.0.0.0');
