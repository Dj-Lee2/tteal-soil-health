import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import { App } from './App'
import { applyTheme, getInitialTheme } from './theme'
import './tokens.css'
import './styles.css'
import './ui/ui.css'

applyTheme(getInitialTheme())

const root = document.getElementById('root')
if (!root) throw new Error('Application root element was not found.')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
