import { describe, expect, it } from "vitest";

import { PANELS_CLOSED, panelLayout, togglePanel } from "./panels";

describe("panelLayout", () => {
  it("uses the side rail on a wide screen and a sheet below it", () => {
    expect(panelLayout(1280)).toBe("side");
    expect(panelLayout(1120)).toBe("side");
    expect(panelLayout(1024)).toBe("sheet");
    expect(panelLayout(768)).toBe("sheet");
    expect(panelLayout(375)).toBe("sheet");
  });
});

describe("togglePanel", () => {
  it("keeps the film free by opening one sheet at a time", () => {
    const chat = togglePanel(PANELS_CLOSED, "chat", "sheet");
    expect(chat.chat).toBe(true);
    const queue = togglePanel(chat, "queue", "sheet");
    expect(queue).toEqual({ chat: false, queue: true, details: false });
    expect(togglePanel(queue, "queue", "sheet")).toEqual(PANELS_CLOSED);
  });

  it("allows more than one open panel beside the film on a wide screen", () => {
    const chat = togglePanel(PANELS_CLOSED, "chat", "side");
    const both = togglePanel(chat, "details", "side");
    expect(both).toEqual({ chat: true, queue: false, details: true });
  });
});
