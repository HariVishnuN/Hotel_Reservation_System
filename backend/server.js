import { config } from './config/env.js';
import { createApp } from './app.js';

const app = createApp();

app.listen(config.port, () => {
  console.log(
    `[Cloud Gateway] AetherStay API running on http://localhost:${config.port} (mode: ${config.resolvedMode})`
  );
});
