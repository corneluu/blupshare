import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: '/blupshare/',
  plugins: [react(), tailwindcss()],
  // indoor data (iulius-*.json) comes from the Iulius Navigator server; on the laptop it is the same origin
  server: { proxy: { '/nav': 'http://127.0.0.1:7790' } },
})
