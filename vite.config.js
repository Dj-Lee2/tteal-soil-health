/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiTarget = process.env.VITE_API_PROXY_TARGET || env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000'

  return {
    root: 'frontend',
    plugins: [react()],
    build: {
      outDir: '../dist',
      emptyOutDir: true,
      target: 'es2022',
      rollupOptions: {
        output: {
          // 앱 코드가 바뀌어도 프레임워크 청크 해시가 유지되도록 분리(캐시 안정화).
          // vite 8(rolldown)은 함수형만 지원한다.
          manualChunks(id) {
            if (/node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/.test(id)) {
              return 'react-vendor'
            }
          },
        },
      },
    },
    server: {
      host: '127.0.0.1',
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true, xfwd: false, timeout: 45_000, proxyTimeout: 45_000 },
        '/health': { target: apiTarget, changeOrigin: true, xfwd: false, timeout: 45_000, proxyTimeout: 45_000 },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: true,
      fileParallelism: false,
      restoreMocks: true,
    },
  }
})
