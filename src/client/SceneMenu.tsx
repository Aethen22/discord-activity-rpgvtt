import { t } from './i18n'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Eye, LockKeyhole, Map, PencilLine } from 'lucide-react'
import type { Snapshot } from '../shared/types'
import './scene-menu.css'

type SceneChoicesProps = Pick<Snapshot, 'scenes' | 'activeId'> & {
  currentId: string
  view: (id: string) => void
}

export function SceneChoices({
  scenes,
  activeId,
  currentId,
  view,
  menu = false,
}: Readonly<SceneChoicesProps & { menu?: boolean }>) {
  return scenes.map(({ id, name }) => {
    const current = currentId === id
    const live = activeId === id
    return (
      <button
        key={id}
        className={current ? 'entry marked' : 'entry'}
        role={menu ? 'menuitemradio' : undefined}
        aria-checked={menu ? current : undefined}
        tabIndex={menu ? -1 : undefined}
        title={name}
        onClick={() => view(id)}
      >
        {live ? <Eye /> : <LockKeyhole />}
        <span>
          <b>{name}</b>
          <em>{live ? t('Live') : t('Private')}</em>
        </span>
        {current && <Check />}
      </button>
    )
  })
}

export function SceneMenu({
  gm,
  scene,
  scenes,
  activeId,
  view,
  rename,
}: Readonly<
  Pick<Snapshot, 'scene' | 'scenes' | 'activeId'> & {
    gm: boolean
    view: (id: string) => void
    rename: () => void
  }
>) {
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => setOpen(false), [gm, scene.id])
  useEffect(() => {
    if (!open) return
    wrapper.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]')?.focus()
    function outside(e: Event) {
      if (!wrapper.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  function dismiss() {
    setOpen(false)
    trigger.current?.focus()
  }
  function onTriggerKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
    }
  }
  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // Keep board shortcuts, including Delete and Escape, out of the menu.
    e.stopPropagation()
    if (e.key === 'Escape' || e.key === 'Tab') return dismiss()
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]'))
    const index = items.indexOf(e.target as HTMLButtonElement)
    const next = index + (e.key === 'ArrowUp' ? -1 : 1)
    if (e.key === 'Home') items[0].focus()
    else if (e.key === 'End') items.at(-1)?.focus()
    else items[(next + items.length) % items.length].focus()
  }

  return (
    <div className="sceneSwitch" ref={wrapper}>
      <button
        ref={trigger}
        onKeyDown={onTriggerKeyDown}
        className="sceneName"
        title={gm ? t('Switch scene') : t('Current scene')}
        disabled={!gm}
        aria-haspopup={gm ? 'menu' : undefined}
        aria-expanded={gm ? open : undefined}
        aria-controls={gm && open ? 'scene-menu' : undefined}
        onClick={() => setOpen(!open)}
      >
        <Map />
        <b>{scene.name}</b>
        {gm && <ChevronDown />}
      </button>
      {gm && open && (
        <div
          id="scene-menu"
          className="sceneMenu"
          role="menu"
          tabIndex={-1}
          aria-label={t('Scenes')}
          onKeyDown={onMenuKeyDown}
        >
          <fieldset className="scroll" aria-label={t('Choose a scene')}>
            <SceneChoices
              menu
              scenes={scenes}
              activeId={activeId}
              currentId={scene.id}
              view={(id) => {
                dismiss()
                if (id !== scene.id) view(id)
              }}
            />
          </fieldset>
          <button
            className="line"
            role="menuitem"
            tabIndex={-1}
            onClick={() => {
              dismiss()
              rename()
            }}
          >
            <PencilLine />
            {t('Rename scene')}
          </button>
        </div>
      )}
    </div>
  )
}
