import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
const apiTarget = `http://127.0.0.1:${process.env.FORGE_SERVER_PORT || '8787'}`
export default defineConfig({ plugins: [react(), tailwindcss()], resolve: { alias: { '@': path.resolve(__dirname, './src') } }, server: { proxy: { '/api/v1': { target: apiTarget }, '/api/ai': { target: apiTarget, configure(proxy) { proxy.on('proxyReq', (proxyReq, req) => proxyReq.setHeader('x-forwarded-host', req.headers.host || '')) } } } } })
