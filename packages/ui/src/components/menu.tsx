import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { cx, Icon } from './basics';

const CloseMenu = createContext(() => {});

/** A button that opens a list of `MenuItem`s. */
export function Menu(props: {
  trigger: ReactNode;
  className: string;
  /** Read out instead of the button's own text. */
  label?: string;
  align?: 'left' | 'right' | undefined;
  /** Opens above the button. */
  up?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = () => [...(root.current?.querySelectorAll<HTMLElement>('[role^=menuitem]') ?? [])];

  useEffect(() => {
    if (!open) return;
    const all = items();
    const checked = all.find((item) => item.getAttribute('aria-checked') === 'true');
    (checked ?? all[0])?.focus({ preventScroll: true });
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  function close() {
    setOpen(false);
    button.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab') {
      setOpen(false);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const all = items();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? all.length - 1
            : (at + step + all.length) % all.length;
      all[next]?.focus();
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only passes on keys from the menu inside.
    <span className="bt-menuwrap" ref={root} onKeyDown={onKeyDown}>
      <button
        type="button"
        ref={button}
        className={props.className}
        aria-label={props.label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {props.trigger}
      </button>
      {open && (
        <div
          className={cx(
            'bt-menu',
            props.align === 'right' && 'bt-menu-r',
            props.up && 'bt-menu-up',
          )}
          role="menu"
        >
          <CloseMenu.Provider value={close}>{props.children}</CloseMenu.Provider>
        </div>
      )}
    </span>
  );
}

export function MenuItem(props: {
  icon?: ReactNode;
  /** Set for one choice out of several. */
  checked?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  const close = useContext(CloseMenu);
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-checked is only set for menuitemradio.
    <button
      type="button"
      role={props.checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={props.checked}
      onClick={() => {
        props.onSelect();
        close();
      }}
    >
      {props.icon}
      <span>{props.children}</span>
      {props.checked && <Icon name="check" size={14} />}
    </button>
  );
}
