import { createApp } from './app.js';

createApp().listen(3000, () => {
  process.stdout.write('Backend listening on port 3000\n');
});
