export type ThemePreference = 'light' | 'dark'

const STORAGE_KEY = 'soil.theme'
const CHANGE_EVENT = 'soil-theme-change'
let themeSnapshot: ThemePreference | null = null

// 저장된 선택 > OS 선호 > 라이트. localStorage/matchMedia가 없는 환경(jsdom 등)은 라이트.
export function getInitialTheme(): ThemePreference {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    /* storage unavailable */
  }
  try {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark'
    }
  } catch {
    /* matchMedia unavailable */
  }
  return 'light'
}

export function applyTheme(theme: ThemePreference) {
  document.documentElement.classList.toggle('dark', theme === 'dark')
}

export function saveTheme(theme: ThemePreference) {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    /* storage unavailable */
  }
}

export function getThemeSnapshot(): ThemePreference {
  if (themeSnapshot === null) themeSnapshot = getInitialTheme()
  return themeSnapshot
}

export function subscribeTheme(listener: () => void): () => void {
  const onChange = () => listener()
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      themeSnapshot = event.newValue === 'light' || event.newValue === 'dark'
        ? event.newValue
        : getInitialTheme()
      applyTheme(themeSnapshot)
      listener()
    }
  }
  window.addEventListener(CHANGE_EVENT, onChange)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange)
    window.removeEventListener('storage', onStorage)
  }
}

export function setThemePreference(theme: ThemePreference): void {
  themeSnapshot = theme
  saveTheme(theme)
  applyTheme(theme)
  window.dispatchEvent(new Event(CHANGE_EVENT))
}
