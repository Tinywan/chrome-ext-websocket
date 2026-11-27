import { useEffect, useState } from "react"

export type ThemeMode = "light" | "dark"

const STORAGE_KEY = "wsi_theme"

function getSystemTheme(): ThemeMode {
  if (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches
  ) {
    return "dark"
  }
  return "light"
}

export function useTheme(): [ThemeMode, () => void] {
  const [theme, setTheme] = useState<ThemeMode>(getSystemTheme)

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme)
  }, [theme])

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) return

    chrome.storage.local.get(STORAGE_KEY, (res) => {
      const saved = res?.[STORAGE_KEY]
      if (saved === "light" || saved === "dark") {
        setTheme(saved)
      }
    })

    const onChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string
    ) => {
      if (area !== "local" || !changes[STORAGE_KEY]) return
      const next = changes[STORAGE_KEY].newValue
      if (next === "light" || next === "dark") {
        setTheme(next)
      }
    }

    chrome.storage.onChanged.addListener(onChanged)
    return () => {
      chrome.storage.onChanged.removeListener(onChanged)
    }
  }, [])

  const toggleTheme = () => {
    setTheme((prev) => {
      const next: ThemeMode = prev === "dark" ? "light" : "dark"
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.set({ [STORAGE_KEY]: next })
      }
      return next
    })
  }

  return [theme, toggleTheme]
}
