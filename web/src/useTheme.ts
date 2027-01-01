import { useEffect, useLayoutEffect, useState } from 'react'

const darkMode = matchMedia('(prefers-color-scheme: dark)')
const system = () => (darkMode.matches ? 'dark' : 'light')

/** Nothing, if the browser doesn't let pages keep anything. */
const saved = () => {
  try {
    return localStorage.getItem('theme')
  } catch {
    return null
  }
}

/** Follows the computer's setting until someone picks a theme themselves. */
export function useTheme() {
  const [theme, setTheme] = useState(() => saved() ?? system())

  // A layout effect, so the colours are in place before the charts redraw.
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    const follow = () => {
      if (!saved()) setTheme(system())
    }
    darkMode.addEventListener('change', follow)
    return () => darkMode.removeEventListener('change', follow)
  }, [])

  const choose = (next: string) => {
    setTheme(next)
    try {
      localStorage.setItem('theme', next)
    } catch {
      // Then it lasts until the page is closed.
    }
  }
  return [theme, choose] as const
}
