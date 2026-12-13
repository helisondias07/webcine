/**
 * "Detalhes da sala" is a diagnostic panel, not part of the normal room.
 * It only appears when the build is a development/test build AND the URL asks
 * for it explicitly. A production build ignores the query string.
 */
export function shouldShowRoomDetails(options: {
  dev: boolean;
  mode: string;
  search: string;
}): boolean {
  const allowedBuild = options.dev || options.mode === "test";
  if (!allowedBuild) {
    return false;
  }
  const value = new URLSearchParams(options.search).get("debug");
  return value === "details" || value === "1";
}
