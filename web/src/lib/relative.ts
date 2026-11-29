/** "2 tahun lalu", "9 bulan lalu", "5 hari lalu" for a "YYYY-MM-DD" day relative to today. */
export function relativeDay(day: string, today: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const [ty, tm, td] = today.split('-').map(Number)
  const months = (ty - y) * 12 + (tm - m) - (td < d ? 1 : 0)
  if (months >= 12) return `${Math.floor(months / 12)} tahun lalu`
  if (months >= 1) return `${months} bulan lalu`
  const days = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(y, m - 1, d)) / 86_400_000)
  return days === 0 ? 'Hari ini' : `${days} hari lalu`
}
