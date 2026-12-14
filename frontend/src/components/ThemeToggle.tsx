import { Moon, Sun } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { getThemeSnapshot, setThemePreference, subscribeTheme, type ThemePreference } from '../theme'

/**
 * 화면 테마 단추. `icon`(기본)은 아이콘만, `row`는 사이드바 바닥줄(shadcn NavUser 자리)처럼
 * 아이콘 사각 + 두 줄 글자로 그린다. 접근 이름은 두 모양 모두 "○○ 모드로 전환".
 */
export function ThemeToggle({ variant = 'icon' }: { variant?: 'icon' | 'row' }) {
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, (): ThemePreference => 'light')

  const dark = theme === 'dark'
  const size = variant === 'row' ? 16 : 18
  const icon = dark ? <Sun size={size} aria-hidden="true" /> : <Moon size={size} aria-hidden="true" />
  return (
    <button
      type="button"
      className={variant === 'row' ? 'theme-toggle sb-menu-button sb-menu-button--lg' : 'theme-toggle'}
      aria-label={dark ? '라이트 모드로 전환' : '다크 모드로 전환'}
      data-tooltip={variant === 'row' ? '화면 테마' : undefined}
      onClick={() => {
        const next: ThemePreference = dark ? 'light' : 'dark'
        setThemePreference(next)
      }}
    >
      {variant === 'row' ? (
        <>
          <span className="sb-avatar" aria-hidden="true">{icon}</span>
          <span className="sb-two-line">
            <strong>화면 테마</strong>
            <span>{dark ? '라이트 모드로 전환' : '다크 모드로 전환'}</span>
          </span>
        </>
      ) : icon}
    </button>
  )
}
