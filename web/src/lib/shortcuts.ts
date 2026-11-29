const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** Label for the open-search shortcut, as the platform writes it. */
export const SEARCH_SHORTCUT = isMac ? '⌘K' : 'Ctrl+K'
export const SEARCH_ARIA_KEYS = isMac ? 'Meta+K /' : 'Control+K /'

/** True while the user is typing somewhere, so "/" stays a character. */
export const isTyping = (el: Element | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
