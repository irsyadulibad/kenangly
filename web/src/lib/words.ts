/**
 * Same folding as the API's canonicalWord: repeated letters collapse and a
 * repeated two-letter unit becomes two of it ("sayanggg" → "sayang",
 * "wkwkwk" → "wkwk"). Used to tell whether two typed words are the same.
 */
export function canonicalWord(w: string): string {
  const b: string[] = []
  for (const ch of w.toLowerCase()) if (b.at(-1) !== ch) b.push(ch)
  if (b.length < 2) return ''
  if (b.length >= 4 && b[0] !== b[1] && b.every((ch, i) => ch === b[i % 2])) return b[0] + b[1] + b[0] + b[1]
  return b.join('')
}

/** Up to five tracked words; each keeps its color slot (1–5) while others come and go. */
export const MAX_TRACKED = 5
