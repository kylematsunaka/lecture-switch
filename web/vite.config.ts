import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// The build lands inside the add-on folder, where Anki serves it from
// /_addons/<addon>/web/. Two fixed names, because anki_entry.py asks for them.
const ADDON_WEB = fileURLToPath(new URL('../src/lecture_switch/web', import.meta.url))

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // A library build doesn't set this, and React reads it at startup.
  define: command === 'build' ? { 'process.env.NODE_ENV': JSON.stringify('production') } : {},
  build: {
    outDir: ADDON_WEB,
    emptyOutDir: true,
    // Fonts are inlined into app.css: Anki serves only what the add-on exports,
    // and an inlined font can never go missing.
    assetsInlineLimit: 400_000,
    cssCodeSplit: false,
    lib: {
      entry: 'src/main.tsx',
      name: 'LectureSwitch',
      formats: ['iife'],
      fileName: () => 'app.js',
      cssFileName: 'app',
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    css: false,
  },
}))
