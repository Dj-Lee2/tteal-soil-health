import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ThemeToggle } from '../components/ThemeToggle'

afterEach(() => {
  window.localStorage.removeItem('soil.theme')
  document.documentElement.classList.remove('dark')
})

describe('ThemeToggle shared state', () => {
  it('keeps every visible toggle synchronized in both directions', () => {
    render(<><ThemeToggle /><ThemeToggle /></>)

    const darkButtons = screen.getAllByRole('button', { name: '다크 모드로 전환' })
    expect(darkButtons).toHaveLength(2)
    fireEvent.click(darkButtons[0])

    const lightButtons = screen.getAllByRole('button', { name: '라이트 모드로 전환' })
    expect(lightButtons).toHaveLength(2)
    expect(document.documentElement).toHaveClass('dark')
    fireEvent.click(lightButtons[1])

    expect(screen.getAllByRole('button', { name: '다크 모드로 전환' })).toHaveLength(2)
    expect(document.documentElement).not.toHaveClass('dark')
    expect(window.localStorage.getItem('soil.theme')).toBe('light')
  })

  it('keeps the in-memory snapshot and DOM synchronized when storage is blocked', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    try {
      render(<><ThemeToggle /><ThemeToggle /></>)
      fireEvent.click(screen.getAllByRole('button', { name: '다크 모드로 전환' })[0])
      expect(screen.getAllByRole('button', { name: '라이트 모드로 전환' })).toHaveLength(2)
      expect(document.documentElement).toHaveClass('dark')

      fireEvent.click(screen.getAllByRole('button', { name: '라이트 모드로 전환' })[1])
      expect(screen.getAllByRole('button', { name: '다크 모드로 전환' })).toHaveLength(2)
      expect(document.documentElement).not.toHaveClass('dark')
    } finally {
      getItem.mockRestore()
      setItem.mockRestore()
    }
  })
})
