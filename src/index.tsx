import "@mantine/core/styles.css";
import "./index.css";

import React, {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, useLocation } from "react-router-dom";

import { Home } from "./components/Home/Home";
import { Privacy, Terms, FAQ } from "./components/Pages/Pages";
import { TopBar } from "./components/TopBar/TopBar";
import { Footer } from "./components/Footer/Footer";
import { RoomSkeleton } from "./components/RoomSkeleton/RoomSkeleton";
import { InstallPrompt } from "./components/InstallPrompt/InstallPrompt";
import { UpdateNotice } from "./components/UpdateNotice/UpdateNotice";
import { serverPath } from "./utils/serverPath";
import config from "./config";
import { DEFAULT_STATE, MetadataContext } from "./MetadataContext";
import { Button, Container, createTheme, MantineProvider } from "@mantine/core";
import { t } from "./i18n";
import {
  ThemeModeContext,
  THEME_EXPLICIT_KEY,
  THEME_STORAGE_KEY,
  hasExplicitThemeChoice,
  resolveThemeMode,
  getDefaultThemeMode,
  type ThemeMode,
} from "./ThemeModeContext";
import { initAnalytics, runWhenIdle } from "./utils/analytics";
import { loadRouteModule } from "./utils/routeModule";

const theme = createTheme({
  white: "whitesmoke",
  fontFamily: '"Outfit", "Segoe UI", Tahoma, sans-serif',
  headings: {
    fontFamily: '"Sora", "Outfit", "Segoe UI", sans-serif',
    fontWeight: "700",
  },
  radius: {
    xs: "6px",
    sm: "10px",
    md: "12px",
    lg: "16px",
    xl: "20px",
  },
  defaultRadius: "md",
  colors: {
    // Mantine's default red with shade 7 darkened so white labels on filled
    // red buttons reach >= 4.5:1 (primaryShade is 7 for every color).
    red: [
      "#fff5f5",
      "#ffe3e3",
      "#ffc9c9",
      "#ffa8a8",
      "#ff8787",
      "#ff6b6b",
      "#fa5252",
      "#c92a2a",
      "#c92a2a",
      "#a61e1e",
    ],
    webgreen: [
      "#f8f8f8",
      "#ebebeb",
      "#d6d6d6",
      "#c0c0c0",
      "#9f9f9f",
      "#7f7f7f",
      "#5e5e5e",
      "#3f3f3f",
      "#272727",
      "#171717",
    ],
    webgold: [
      "#fff8e8",
      "#f8e9bb",
      "#f0d581",
      "#e8c04f",
      "#e0a82e",
      "#c99014",
      "#b77a08",
      "#955f05",
      "#744a08",
      "#5f3d0a",
    ],
  },
  primaryColor: "webgold",
  // Shade 7 keeps white button labels at >= 4.5:1 contrast on gold.
  primaryShade: 7,
  components: {
    Button: {
      defaultProps: {
        radius: "xl",
      },
      styles: {
        label: {
          fontWeight: 650,
          letterSpacing: "-0.01em",
        },
      },
    },
    ActionIcon: {
      defaultProps: {
        radius: "xl",
      },
    },
    Menu: {
      styles: {
        dropdown: {
          background: "var(--bg-panel)",
          border: "1px solid var(--border-soft)",
          backdropFilter: "blur(18px)",
          boxShadow: "var(--shadow-md)",
        },
      },
    },
    Modal: {
      styles: {
        content: {
          background: "var(--bg-panel)",
          border: "1px solid var(--border-soft)",
          backdropFilter: "blur(18px)",
          boxShadow: "var(--shadow-lg)",
        },
      },
    },
  },
});

function RouteLoadError() {
  return (
    <Container component="main" id="conteudo" size="sm" py="xl">
      <div role="alert">
        <h1>Não foi possível carregar esta página</h1>
        <p>Confira a conexão e tente abrir o mesmo link novamente.</p>
      </div>
      <Button onClick={() => window.location.reload()}>Tentar novamente</Button>
    </Container>
  );
}

const routeLoadFallback = { default: RouteLoadError };
const Debug = lazy(() =>
  loadRouteModule(() => import("./components/Debug/Debug"), routeLoadFallback),
);
type WatchAppProps = React.ComponentProps<typeof import("./components/App/App").App>;
const WatchApp = lazy(() =>
  loadRouteModule<{ default: React.ComponentType<WatchAppProps> }>(
    () => import("./components/App/App").then((mod) => ({ default: mod.App })),
    routeLoadFallback,
  ),
);
const CreatePage = lazy(() =>
  loadRouteModule(
    () => import("./components/Create/Create").then((mod) => ({ default: mod.Create })),
    routeLoadFallback,
  ),
);

const SITE_URL = "https://webcinetv.com.br";
const SITE_NAME = "WebCineTV";
type SeoConfig = {
  description: string;
  noIndex?: boolean;
  path: string;
  title: string;
};

const DEFAULT_SEO: SeoConfig = {
  title: "WebCineTV - Sua sala de cinema online",
  description:
    "Crie uma sala de cinema online, convide seus amigos e assistam juntos em tempo real. Sem instalar nada, sem criar conta e grátis.",
  path: "/",
};

const routeSeo: Record<string, SeoConfig> = {
  "/": DEFAULT_SEO,
  "/terms": {
    title: "Termos de uso - WebCineTV",
    description:
      "Leia os termos de uso do WebCineTV para criar salas, assistir vídeos com amigos e usar os recursos da plataforma.",
    path: "/terms",
  },
  "/privacy": {
    title: "Política de privacidade - WebCineTV",
    description:
      "Entenda como o WebCineTV lida com contas, salas, cookies e dados relacionados ao uso da plataforma.",
    path: "/privacy",
  },
  "/faq": {
    title: "Perguntas frequentes - WebCineTV",
    description:
      "Tire dúvidas sobre áudio no compartilhamento de tela, limite de pessoas nas salas e links para criar salas no WebCineTV.",
    path: "/faq",
  },
  "/create": {
    title: "Criando sala - WebCineTV",
    description:
      "Crie uma sala no WebCineTV para assistir vídeos com amigos em tempo real.",
    noIndex: true,
    path: "/create",
  },
  "/debug": {
    title: "Debug - WebCineTV",
    description: "Pagina tecnica interna do WebCineTV.",
    noIndex: true,
    path: "/debug",
  },
};

function getSeoForPath(pathname: string): SeoConfig {
  const exactSeo = routeSeo[pathname];
  if (exactSeo) {
    return exactSeo;
  }
  if (pathname.startsWith("/watch/") || pathname.startsWith("/r/")) {
    return {
      title: "Sala compartilhada - WebCineTV",
      description:
        "Sala compartilhada do WebCineTV para assistir vídeos com amigos em tempo real.",
      noIndex: true,
      path: pathname,
    };
  }
  return DEFAULT_SEO;
}

function upsertMeta(
  attribute: "name" | "property",
  key: string,
  content: string,
) {
  let meta = document.head.querySelector<HTMLMetaElement>(
    `meta[${attribute}="${key}"]`,
  );
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute(attribute, key);
    document.head.appendChild(meta);
  }
  meta.content = content;
}

function upsertCanonical(href: string) {
  let canonical = document.head.querySelector<HTMLLinkElement>(
    'link[rel="canonical"]',
  );
  if (!canonical) {
    canonical = document.createElement("link");
    canonical.rel = "canonical";
    document.head.appendChild(canonical);
  }
  canonical.href = href;
}

function upsertStructuredData(data: unknown) {
  const id = "webcinetv-structured-data";
  let script = document.getElementById(id) as HTMLScriptElement | null;
  if (!script) {
    script = document.createElement("script");
    script.id = id;
    script.type = "application/ld+json";
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(data);
}

const SeoManager = () => {
  const location = useLocation();

  useEffect(() => {
    const pathname = location.pathname.replace(/\/$/, "") || "/";
    const seo = getSeoForPath(pathname);
    const canonicalUrl = `${SITE_URL}${seo.path}`;
    const imageUrl = `${SITE_URL}/og-image.jpg`;

    document.title = seo.title;
    upsertMeta("name", "description", seo.description);
    upsertMeta(
      "name",
      "robots",
      seo.noIndex ? "noindex, nofollow" : "index, follow",
    );
    upsertMeta("name", "company", SITE_NAME);
    upsertCanonical(canonicalUrl);
    upsertMeta("property", "og:site_name", SITE_NAME);
    upsertMeta("property", "og:title", seo.title);
    upsertMeta("property", "og:description", seo.description);
    upsertMeta("property", "og:image", imageUrl);
    upsertMeta("property", "og:url", canonicalUrl);
    upsertMeta("property", "og:type", "website");
    upsertMeta("name", "twitter:card", "summary_large_image");
    upsertMeta("name", "twitter:title", seo.title);
    upsertMeta("name", "twitter:description", seo.description);
    upsertMeta("name", "twitter:image", imageUrl);

    upsertStructuredData({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebSite",
          "@id": `${SITE_URL}/#website`,
          name: SITE_NAME,
          url: SITE_URL,
          inLanguage: "pt-BR",
          description: DEFAULT_SEO.description,
        },
        {
          "@type": "Organization",
          "@id": `${SITE_URL}/#organization`,
          name: SITE_NAME,
          url: SITE_URL,
          logo: `${SITE_URL}/logo192.png`,
          sameAs: [
            "https://github.com/helisondias07",
            "https://www.linkedin.com/in/helisondias/",
          ],
        },
      ],
    });
  }, [location.pathname]);

  return null;
};

document.title = DEFAULT_SEO.title;

// Redirect old-style URLs
if (window.location.hash && window.location.pathname === "/") {
  const hashRoomId = window.location.hash.substring(1);
  window.location.href = "/watch/" + hashRoomId;
}

function readThemePreference() {
  try {
    return {
      stored: window.localStorage.getItem(THEME_STORAGE_KEY),
      explicit: window.localStorage.getItem(THEME_EXPLICIT_KEY) === "1",
    };
  } catch {
    return { stored: null, explicit: false };
  }
}

function getStoredThemeMode(): ThemeMode {
  const { stored, explicit } = readThemePreference();
  return resolveThemeMode(stored, explicit, window.location.pathname);
}

function persistThemeMode(mode: ThemeMode) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    window.localStorage.setItem(THEME_EXPLICIT_KEY, "1");
  } catch {
    // Storage may be unavailable (private mode); the choice lasts this session.
  }
}

// Rooms default to dark until the user picks a theme (SPA navigation from the
// home page to a room keeps working because this follows the route).
const ThemeRouteSync = () => {
  const location = useLocation();
  const { syncRouteDefault } = useContext(ThemeModeContext);
  useEffect(() => {
    syncRouteDefault?.(location.pathname);
  }, [location.pathname, syncRouteDefault]);
  return null;
};

class WebCineTVApp extends React.Component {
  public state = DEFAULT_STATE;
  private _isMounted = false;

  componentWillUnmount() {
    this._isMounted = false;
  }

  async componentDidMount() {
    this._isMounted = true;
    runWhenIdle(() => {
      const measurementIds = String(config.VITE_GA_MEASUREMENT_IDS ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
      void initAnalytics(measurementIds);
    });

    const metadataResponse = await window
      .fetch(serverPath + "/metadata")
      .catch(() => undefined);
    if (this._isMounted && metadataResponse?.ok) {
      const metadataData = await metadataResponse.json();
      this.setState({
        streamPath: metadataData.streamPath,
        convertPath: metadataData.convertPath,
        beta: metadataData.beta,
      });
    }
  }
  render() {
    return (
      <MetadataContext.Provider value={this.state}>
        <BrowserRouter>
          <SeoManager />
          <ThemeRouteSync />
          <UpdateNotice />
          <Route
            path="/"
            exact
            render={() => {
              return (
                <React.Fragment>
                  <TopBar hideNewRoom />
                  <Home />
                  <Footer />
                  <InstallPrompt />
                </React.Fragment>
              );
            }}
          />
          <Route
            path="/create"
            exact
            render={() => {
              return (
                <Suspense fallback={null}>
                  <CreatePage />
                </Suspense>
              );
            }}
          />
          <Route
            path="/watch/:roomId"
            exact
            render={(props) => {
              return (
                <Suspense fallback={<RoomSkeleton />}>
                  <WatchApp urlRoomId={props.match.params.roomId} />
                </Suspense>
              );
            }}
          />
          <Route
            path="/r/:vanity"
            exact
            render={(props) => {
              return (
                <Suspense fallback={<RoomSkeleton />}>
                  <WatchApp vanity={props.match.params.vanity} />
                </Suspense>
              );
            }}
          />
          <Route path="/terms">
            <TopBar />
            <Terms />
            <Footer />
          </Route>
          <Route path="/privacy">
            <TopBar />
            <Privacy />
            <Footer />
          </Route>
          <Route path="/faq">
            <TopBar />
            <FAQ />
            <Footer />
          </Route>
          <Route path="/debug">
            <TopBar />
            <Suspense fallback={null}>
              <Debug />
            </Suspense>
            <Footer />
          </Route>
        </BrowserRouter>
      </MetadataContext.Provider>
    );
  }
}

const RootApp = () => {
  const [mode, setModeState] = useState<ThemeMode>(getStoredThemeMode);

  useEffect(() => {
    if (config.NODE_ENV !== "production" || !("serviceWorker" in navigator)) {
      return;
    }
    let lastUpdateCheck = Date.now();
    let registration: ServiceWorkerRegistration | undefined;
    // Installed apps stay open for hours: look for a new deploy whenever the
    // app comes back to the foreground (at most every 30 min).
    const onVisible = () => {
      if (
        document.visibilityState === "visible" &&
        registration &&
        Date.now() - lastUpdateCheck > 30 * 60 * 1000
      ) {
        lastUpdateCheck = Date.now();
        registration.update().catch(() => undefined);
      }
    };
    runWhenIdle(() => {
      navigator.serviceWorker
        .register("/sw.min.js")
        .then((reg) => {
          registration = reg;
        })
        .catch((error) => console.warn("[serviceWorker]", error));
    }, 2500);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-mantine-color-scheme", mode);
  }, [mode]);

  // Only an explicit choice is persisted; otherwise the route default applies.
  const setMode = useCallback((next: ThemeMode) => {
    persistThemeMode(next);
    setModeState(next);
  }, []);

  const toggleMode = useCallback(() => {
    setMode(mode === "dark" ? "light" : "dark");
  }, [mode, setMode]);

  const syncRouteDefault = useCallback((pathname: string) => {
    const { stored, explicit } = readThemePreference();
    if (hasExplicitThemeChoice(stored, explicit)) {
      return;
    }
    setModeState(getDefaultThemeMode(pathname));
  }, []);

  const value = useMemo(
    () => ({
      mode,
      setMode,
      toggleMode,
      syncRouteDefault,
    }),
    [mode, setMode, toggleMode, syncRouteDefault],
  );

  return (
    <MantineProvider theme={theme} forceColorScheme={mode}>
      <ThemeModeContext.Provider value={value}>
        <a className="skipLink" href="#conteudo">
          Pular para o conteúdo
        </a>
        <WebCineTVApp />
      </ThemeModeContext.Provider>
    </MantineProvider>
  );
};

const container = document.getElementById("root");
const root = createRoot(container!);
root.render(<RootApp />);
