import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

// O app da TV. As Samsung de 2021 (Tizen 6.0) tem o navegador do Chromium 76,
// de 2019: o build sai para ele (sintaxe rebaixada), num pacote proprio em
// /tv/, sem Tailwind nem as bibliotecas de animacao do site.
export default defineConfig({
  base: '/tv/',
  plugins: [react()],
  // O public/ do site (parser de legendas etc.) ja sai no build principal.
  publicDir: false,
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    target: 'chrome76',
    cssTarget: 'chrome76',
    outDir: 'dist/tv',
    emptyOutDir: true,
    rolldownOptions: {
      input: fileURLToPath(new URL('./tv.html', import.meta.url)),
    },
  },
})
