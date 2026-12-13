/**
 * A phone and a tablet in portrait get a bottom sheet; a wide screen gets a
 * side rail. The film keeps the free area; opening a panel never covers the
 * video controls.
 */
export type PanelLayout = "side" | "sheet";

export const SIDE_FROM = 1120;

export function panelLayout(width: number): PanelLayout {
  return width >= SIDE_FROM ? "side" : "sheet";
}

export type PanelId = "chat" | "queue" | "details";

export type PanelState = Record<PanelId, boolean>;

export const PANELS_CLOSED: PanelState = { chat: false, queue: false, details: false };

/** Only one sheet at a time on the narrow layout, so the film stays visible. */
export function togglePanel(
  state: PanelState,
  panel: PanelId,
  layout: PanelLayout,
): PanelState {
  const open = !state[panel];
  if (layout === "sheet") {
    const next: PanelState = { ...PANELS_CLOSED };
    next[panel] = open;
    return next;
  }
  return { ...state, [panel]: open };
}
