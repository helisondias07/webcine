import { describe, expect, it } from "vitest";
import { shouldShowRoomDetails } from "./debugUi";

describe("shouldShowRoomDetails", () => {
  it("stays hidden in production even when the URL asks", () => {
    expect(
      shouldShowRoomDetails({
        dev: false,
        mode: "production",
        search: "?debug=details",
      }),
    ).toBe(false);
  });

  it("stays hidden in development without an explicit request", () => {
    expect(
      shouldShowRoomDetails({ dev: true, mode: "development", search: "" }),
    ).toBe(false);
    expect(
      shouldShowRoomDetails({
        dev: true,
        mode: "development",
        search: "?debug=chat",
      }),
    ).toBe(false);
  });

  it("opens in development and test only with the explicit flag", () => {
    expect(
      shouldShowRoomDetails({
        dev: true,
        mode: "development",
        search: "?debug=details",
      }),
    ).toBe(true);
    expect(
      shouldShowRoomDetails({
        dev: true,
        mode: "development",
        search: "?debug=1",
      }),
    ).toBe(true);
    expect(
      shouldShowRoomDetails({ dev: false, mode: "test", search: "?debug=details" }),
    ).toBe(true);
  });
});
