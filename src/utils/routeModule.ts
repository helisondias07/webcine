type RouteWindow = {
  navigator: Pick<Navigator, "onLine">;
  location: Pick<Location, "pathname" | "reload">;
  sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
};

export async function loadRouteModule<T>(
  load: () => Promise<T>,
  fallback: T,
  page: RouteWindow = window,
): Promise<T> {
  const retryKey = `webcine:route-retry:${page.location.pathname}`;
  let route: T;
  try {
    route = await load();
  } catch {
    if (page.navigator.onLine) {
      // A new deploy may have removed the old chunk. Reload the same link once.
      // Without writable session storage, use the manual retry to avoid a loop.
      try {
        if (!page.sessionStorage.getItem(retryKey)) {
          page.sessionStorage.setItem(retryKey, "1");
          page.location.reload();
        }
      } catch {
        // Storage may be disabled by the browser.
      }
    }
    return fallback;
  }
  try {
    page.sessionStorage.removeItem(retryKey);
  } catch {
    // The route can render with storage disabled.
  }
  return route;
}
