import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { placeTip } from "./placeTip.ts";

/**
 * One tooltip for the whole page: shows the `data-tip` of whatever is under the pointer or has
 * keyboard focus, at once. (The browser's own `title` tooltip waits, and the wait can't be changed.)
 */
export function Tooltips() {
  const [tip, setTip] = useState<{ text: string; target: DOMRect } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const find = (node: EventTarget | null) =>
      node instanceof Element ? node.closest<HTMLElement>("[data-tip]") : null;
    const show = (element: HTMLElement | null) =>
      setTip(element ? { text: element.dataset.tip!, target: element.getBoundingClientRect() } : null);
    const hover = (e: PointerEvent) => {
      if (e.pointerType !== "touch") show(find(e.target));
    };
    const focus = (e: FocusEvent) => {
      const element = find(e.target);
      if (element?.matches(":focus-visible")) show(element);
    };
    // A click or key press may change or remove the button, so the tip goes until the pointer moves on.
    const hide = () => setTip(null);
    const page = document.documentElement;
    document.addEventListener("pointerover", hover);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    document.addEventListener("pointerdown", hide);
    document.addEventListener("keydown", hide);
    page.addEventListener("pointerleave", hide);
    window.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("pointerover", hover);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("pointerdown", hide);
      document.removeEventListener("keydown", hide);
      page.removeEventListener("pointerleave", hide);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);

  // Measured before it is painted, so it never flashes in the wrong place.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !tip) return;
    const { left, top } = placeTip(
      tip.target,
      { width: element.offsetWidth, height: element.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight }
    );
    element.style.transform = `translate(${left}px, ${top}px)`;
    element.style.visibility = "visible";
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={ref}
      role="tooltip"
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        visibility: "hidden",
        width: "max-content",
        maxWidth: "260px",
        padding: "5px 9px",
        borderRadius: "6px",
        background: "#111522",
        border: "1px solid rgba(255,255,255,0.18)",
        color: "#fff",
        fontSize: "12px",
        lineHeight: 1.35,
        pointerEvents: "none",
        zIndex: 10000,
      }}
    >
      {tip.text}
    </div>
  );
}
