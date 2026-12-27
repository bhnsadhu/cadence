import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** A short line and a dot: a hum and a tap. */
export function Mark() {
  return (
    <svg width="40" height="16" viewBox="0 0 40 16" aria-hidden="true">
      <path d="M6 8h14" stroke="currentColor" strokeWidth="9" strokeLinecap="round" />
      <circle cx="34" cy="8" r="6" fill="currentColor" />
    </svg>
  );
}

/** Text with musical names in it. The flat or sharp goes up in the corner, where musicians put it. */
export function Music({ children }: { children: string }) {
  const parts = children.split(/\b([A-G])([b#])(?=m|d|\s|\W|\d|$)/);
  return (
    <>
      {parts.map((p, i) => {
        if (i % 3 === 2) {
          return (
            <span key={i} className="accidental">
              <span aria-hidden="true">{p}</span>
              <span className="unseen">{p === "b" ? " flat " : " sharp "}</span>
            </span>
          );
        }
        return p;
      })}
    </>
  );
}

/** White words on a bright field are hard to read when they are smaller than this. */
const LEAST = 19;

/** Sets a headline as big as its style says, or as big as fits in its max-height. */
export function useFit(text: string) {
  const ref = useRef<HTMLHeadingElement>(null);
  const [size, setSize] = useState(0);
  useEffect(() => {
    const again = () => setSize((n) => n + 1);
    window.addEventListener("resize", again);
    void document.fonts.ready.then(again);
    return () => window.removeEventListener("resize", again);
  }, []);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.style.fontSize = "";
    el.style.fontWeight = "";
    const style = getComputedStyle(el);
    const room = parseFloat(style.maxHeight) + 1;
    const over = () => el.scrollHeight > room || el.scrollWidth > el.clientWidth + 1;
    for (let px = parseFloat(style.fontSize); px > LEAST && over(); ) {
      px = Math.max(px - 1, LEAST);
      el.style.fontSize = `${px}px`;
      // Small words need more weight, or white ones get lost on a bright colour.
      if (px < 24) el.style.fontWeight = "700";
    }
  }, [text, size]);
  return ref;
}

const ICONS = {
  play: <path d="M6 4.6v14.8L19 12Z" fill="currentColor" stroke="currentColor" strokeWidth="3.6" strokeLinejoin="round" />,
  pause: <path d="M8 5.2v13.6M16 5.2v13.6" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />,
  undo: <path d="M8.5 4 4 8.5 8.5 13M4.5 8.5H14a5.75 5.75 0 0 1 0 11.5h-3" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />,
  redo: <path d="M15.5 4 20 8.5 15.5 13M19.5 8.5H10a5.75 5.75 0 0 0 0 11.5h3" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />,
  close: <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />,
  plus: <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />,
  minus: <path d="M5 12h14" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />,
  down: <path d="M12 4v11M6.5 10 12 15.5 17.5 10M5 20h14" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />,
  send: <path d="M12 15V4M6.5 9 12 3.5 17.5 9M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />,
  link: <path d="M10 14.2a4.6 4.6 0 0 0 6.9.5l2.6-2.6a4.6 4.6 0 0 0-6.5-6.5l-1.3 1.3M14 9.8a4.6 4.6 0 0 0-6.9-.5l-2.6 2.6a4.6 4.6 0 0 0 6.5 6.5l1.3-1.3" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />,
  check: <path d="m5 12.5 4.8 4.8L19.5 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />,
};

export function Icon({ name, size = 24 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

/** A circle that fills up. */
export function Ring({ part, size = 26, children }: { part: number; size?: number; children?: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 34 34" aria-hidden="true">
      <circle cx="17" cy="17" r="14.5" fill="none" stroke="currentColor" strokeWidth="4" opacity="0.25" />
      <circle
        cx="17"
        cy="17"
        r="14.5"
        fill="none"
        stroke="var(--ring, currentColor)"
        strokeWidth="4"
        strokeLinecap="round"
        pathLength="1"
        strokeDasharray={`${Math.min(1, part)} 1`}
        transform="rotate(-90 17 17)"
      />
      {children}
    </svg>
  );
}

export interface Spot {
  x: number;
  y: number;
  /** Which corner of the panel sits on the spot. */
  corner?: "top left" | "bottom left" | "bottom right";
}

/**
 * A small black panel next to what it belongs to, or at the bottom of a phone, where the thumb is.
 * Closes on Escape or a click elsewhere.
 */
export function Panel({ at, label, onClose, children, wide, typing }: { at: Spot; label: string; onClose(): void; children: ReactNode; wide?: boolean; typing?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const el = ref.current!;
    const back = document.activeElement as HTMLElement | null;
    (el.querySelector<HTMLElement>("[data-first]") ?? el.querySelector<HTMLElement>("input, button") ?? el).focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      if (!el.contains(e.target as Node)) close.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
      }
      if (e.key !== "Tab") return;
      const all = [...el.querySelectorAll<HTMLElement>("button, input, a[href]")].filter((x) => !x.hasAttribute("disabled"));
      const end = e.shiftKey ? all[0] : all.at(-1);
      if (document.activeElement === end) {
        e.preventDefault();
        (e.shiftKey ? all.at(-1) : all[0])?.focus();
      }
    };
    // The click that opened it is still on its way.
    const wait = setTimeout(() => document.addEventListener("pointerdown", outside, true));
    el.addEventListener("keydown", key);
    return () => {
      clearTimeout(wait);
      document.removeEventListener("pointerdown", outside, true);
      el.removeEventListener("keydown", key);
      if (el.contains(document.activeElement) || document.activeElement === document.body) back?.focus({ preventScroll: true });
    };
  }, []);

  const corner = at.corner ?? "top left";
  const width = wide ? 372 : 316;
  const left = Math.max(12, Math.min(innerWidth - width - 12, corner.endsWith("right") ? at.x - width : at.x));
  const vertical = corner.startsWith("bottom") ? { bottom: Math.max(12, innerHeight - at.y) } : { top: at.y };
  // While typing, the keyboard covers the bottom.
  const low = innerWidth < 600 && !typing;
  return (
    <div ref={ref} className={low ? "panel low" : "panel"} role="dialog" aria-label={label} tabIndex={-1} style={low ? undefined : { left, width: Math.min(width, innerWidth - 24), ...vertical }}>
      {children}
    </div>
  );
}

export function Choices<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { id: T; name: ReactNode }[]; onPick(id: T): void }) {
  return (
    <div className="choices" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} data-first={o.id === value || undefined} onClick={() => onPick(o.id)}>
          {o.name}
        </button>
      ))}
    </div>
  );
}

export function Switch({ on, onFlip, children }: { on: boolean; onFlip(on: boolean): void; children: ReactNode }) {
  return (
    <button type="button" className="switch" role="switch" aria-checked={on} onClick={() => onFlip(!on)}>
      <i aria-hidden="true" />
      {children}
    </button>
  );
}
