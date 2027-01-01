import { useEffect, useLayoutEffect, useState } from 'react'

const darkMode = matchMedia('(prefers-color-scheme: dark)')
const system = () => (darkMode.matches ? 'dark' : 'light')

/** Follows the computer's setting until someone picks a theme themselves. */
export function useTheme() {
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') ?? system())

  // A layout effect, so the colours are in place before the charts redraw.
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    const follow = () => {
      if (!localStorage.getItem('theme')) setTheme(system())
    }
    darkMode.addEventListener('change', follow)
    return () => darkMode.removeEventListener('change', follow)
  }, [])

  const choose = (next: string) => {
    localStorage.setItem('theme', next)
    setTheme(next)
  }
  return [theme, choose] as const
}
