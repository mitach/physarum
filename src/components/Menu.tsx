import { useEffect, useLayoutEffect, useRef, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { COMMANDS, keyLabels } from '../commands'
import { useStore } from '../store'
import { Icon, type IconName } from './Icon'

export interface MenuItem {
  label: string
  icon?: IconName
  /** A colored square in place of an icon. */
  color?: string
  keys?: string
  checked?: boolean
  danger?: boolean
  disabled?: boolean
  run: () => void
}
export interface MenuGroup {
  title?: string
  items: MenuItem[]
}
export interface OpenMenu {
  label: string
  groups: MenuGroup[]
  x: number
  y: number
  /** Show the groups side by side, as the main menu does. */
  wide?: boolean
}

/** A menu item for a command, so its name and shortcut are written once. */
export function item(id: string, icon?: IconName, label?: string): MenuItem {
  const c = COMMANDS.find((c) => c.id === id)!
  return { label: label ?? c.title, icon, keys: c.keys, run: c.run }
}

export const closeMenu = () => useStore.setState({ menu: null })
/** Open below a button, or where the mouse is for a right click. */
export function openMenu(e: MouseEvent, menu: Pick<OpenMenu, 'label' | 'groups' | 'wide'>): void {
  e.preventDefault()
  e.stopPropagation()
  if (useStore.getState().menu?.label === menu.label && e.type === 'click') return closeMenu()
  const box = e.currentTarget.getBoundingClientRect()
  const at = e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : { x: box.left, y: box.bottom + 5 }
  useStore.setState({ menu: { ...menu, ...at } })
}

export function Menu({ menu }: { menu: OpenMenu }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    // A popover stays above dialogs and is never cut off by what it was opened from.
    el.showPopover()
    const { width, height } = el.getBoundingClientRect()
    el.style.left = `${Math.max(6, Math.min(menu.x, innerWidth - width - 6))}px`
    el.style.top = `${menu.y + height > innerHeight - 6 ? Math.max(6, innerHeight - height - 6) : menu.y}px`
    el.focus()
  }, [menu])
  useEffect(() => {
    const away = (e: globalThis.MouseEvent) => !ref.current?.contains(e.target as Node) && !(e.target as Element).closest?.('[data-menu]') && closeMenu()
    window.addEventListener('mousedown', away, true)
    window.addEventListener('blur', closeMenu)
    return () => {
      window.removeEventListener('mousedown', away, true)
      window.removeEventListener('blur', closeMenu)
    }
  }, [])
  const step = (by: number) => {
    const all = [...ref.current!.querySelectorAll<HTMLElement>('button:enabled')]
    const at = all.indexOf(document.activeElement as HTMLElement)
    all[at < 0 ? (by > 0 ? 0 : all.length - 1) : (at + by + all.length) % all.length]?.focus()
  }
  // Nothing outside of an open dialog can be clicked.
  return createPortal(
    <div
      ref={ref}
      className={`menu ${menu.wide ? 'wide' : ''}`}
      role="menu"
      aria-label={menu.label}
      popover="manual"
      tabIndex={-1}
      onKeyDown={(e) => {
        const by = { ArrowDown: 1, ArrowUp: -1, Tab: e.shiftKey ? -1 : 1 }[e.key]
        if (by) step(by)
        else if (e.key === 'Escape') closeMenu()
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {menu.groups.map((g, i) => (
        <section key={i} role="group" aria-label={g.title}>
          {g.title && <h3 role="presentation">{g.title}</h3>}
          {g.items.map((m) => (
            <button
              key={m.label}
              role={m.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={m.checked}
              aria-label={m.label}
              aria-keyshortcuts={m.keys?.replace(/Key|Digit/g, '')}
              className={m.danger ? 'bad' : ''}
              disabled={m.disabled}
              onMouseEnter={(e) => e.currentTarget.focus()}
              onClick={() => {
                closeMenu()
                m.run()
              }}
            >
              {m.color ? <span className="swatch" style={{ background: m.color }} /> : m.checked ? <Icon name="check" /> : m.icon ? <Icon name={m.icon} /> : <span className="ico" />}
              <span className="grow">{m.label}</span>
              {m.keys && <span className="keys">{keyLabels(m.keys).join(' ')}</span>}
            </button>
          ))}
        </section>
      ))}
    </div>,
    document.querySelector('dialog:modal') ?? document.body
  )
}
