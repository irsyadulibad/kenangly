import { useCallback, useState } from 'react'
import { copyText } from '../lib/clipboard'
import { restoreStarred, setStarred, type StarredEntry } from '../lib/starred'
import type { Message } from '../lib/types'
import type { MenuOpener } from './MessageItem'
import { MessageMenu, type MenuAction } from './MessageMenu'

export interface Notice {
  text: string
  action?: { label: string; run: () => void }
}

interface Options {
  me: string
  starred: StarredEntry[]
  notify: (n: Notice) => void
  /** Offered as "Lihat" after starring. */
  onOpenStarred?: () => void
  /** Extra actions at the end, e.g. "Lihat di chat" on the starred page. */
  extra?: (m: Message) => MenuAction[]
}

/** The message action menu: star, copy text, copy link, plus extras. */
export function useMessageMenu({ me, starred, notify, onOpenStarred, extra }: Options) {
  const [menu, setMenu] = useState<{ m: Message; album?: Message[]; anchor: DOMRect } | null>(null)
  const open = useCallback<MenuOpener>((m, album, anchor) => setMenu({ m, album, anchor }), [])
  const close = useCallback(() => setMenu(null), [])

  let element = null
  if (menu) {
    const { m, album } = menu
    const items = album ?? [m]
    const seqs = new Set(items.map((x) => x.seq))
    const on = items.every((x) => starred.some((e) => e.m.seq === x.seq))
    const actions: MenuAction[] = [
      {
        icon: on ? 'star' : 'starOutline',
        label: on ? 'Batalkan bintang' : 'Bintangi',
        run: () => {
          if (on) {
            const removed = starred.filter((e) => seqs.has(e.m.seq))
            setStarred(items, false)
            notify({ text: 'Bintang dihapus', action: { label: 'Urungkan', run: () => restoreStarred(removed) } })
          } else {
            setStarred(items, true)
            notify({
              text: album ? `${album.length} media dibintangi` : 'Pesan dibintangi',
              action: onOpenStarred && { label: 'Lihat', run: onOpenStarred },
            })
          }
        },
      },
    ]
    const body = m.body?.trim()
    if (body && !album) {
      actions.push({
        icon: 'copy',
        label: 'Salin teks',
        run: () => void copyText(body).then((ok) => notify({ text: ok ? 'Teks disalin' : 'Gagal menyalin teks' })),
      })
    }
    actions.push({
      icon: 'link',
      label: 'Salin tautan',
      run: () =>
        void copyText(`${location.origin}/?seq=${m.seq}`).then((ok) =>
          notify({ text: ok ? 'Tautan ke pesan ini disalin' : 'Gagal menyalin tautan' }),
        ),
    })
    if (extra) actions.push(...extra(m))
    element = <MessageMenu anchor={menu.anchor} side={m.sender === me ? 'out' : 'in'} actions={actions} onClose={close} />
  }

  return { open, openSeq: menu?.m.seq ?? null, element }
}
