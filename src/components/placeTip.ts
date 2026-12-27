interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}
interface Size {
  width: number;
  height: number;
}

const GAP = 8;
const EDGE = 8;
const within = (value: number, max: number) => Math.min(Math.max(value, EDGE), max - EDGE);

/** Where a tooltip goes: beside the left toolbar, otherwise above (below if there is no room). */
export function placeTip(target: Box, tip: Size, viewport: Size) {
  const beside = target.left < 64 && target.width < 64;
  const above = target.top - GAP - tip.height;
  const left = beside ? target.right + GAP : target.left + target.width / 2 - tip.width / 2;
  const top = beside
    ? target.top + target.height / 2 - tip.height / 2
    : above >= EDGE
      ? above
      : target.bottom + GAP;
  return { left: within(left, viewport.width - tip.width), top: within(top, viewport.height - tip.height) };
}
