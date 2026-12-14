import { afterEach, describe, expect, it } from 'vitest'
import { applyTheme, getInitialTheme, saveTheme } from '../theme'

afterEach(() => {
  window.localStorage.removeItem('soil.theme')
  document.documentElement.classList.remove('dark')
})

describe('theme', () => {
  it('저장값이 없고 matchMedia 선호도 없으면 라이트가 기본', () => {
    expect(getInitialTheme()).toBe('light')
  })

  it('저장된 선택을 우선한다', () => {
    saveTheme('dark')
    expect(getInitialTheme()).toBe('dark')
    saveTheme('light')
    expect(getInitialTheme()).toBe('light')
  })

  it('applyTheme가 <html>의 dark 클래스를 토글한다', () => {
    applyTheme('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    applyTheme('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })
})
