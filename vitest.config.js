import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    include: [
      'tests/Unit-Testing/**/*.test.{js,jsx}',
      'tests/Integration-Testing/**/*.test.{js,jsx}',
    ],
    environment: 'node',
  },
});
