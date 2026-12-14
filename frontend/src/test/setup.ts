import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => cleanup())

// Lazy route compilation may exceed the library's 1s default on CI/shared hosts.
// Keep the actual readiness assertions; do not retry failed tests or add sleeps.
configure({ asyncUtilTimeout: 5000 })

Object.defineProperty(window, 'scrollTo', {
  value: () => undefined,
  writable: true,
})
