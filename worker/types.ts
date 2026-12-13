export interface Env {
  ROOMS: DurableObjectNamespace;
  REGISTRY: DurableObjectNamespace;
  ASSETS?: Fetcher;
  ENVIRONMENT?: string;
  ALLOWED_ORIGINS?: string;
  FRONTEND_URL?: string;
  ROOM_CAPACITY?: string;
  TURN_URLS?: string;
  TURN_SHARED_SECRET?: string;
  TURN_TTL_SECONDS?: string;
  YOUTUBE_API_KEY?: string;
  TMDB_READ_TOKEN?: string;
  TMDB_API_KEY?: string;
  MIGRATION_KEY?: string;
  BUILD_REVISION?: string;
  STATS_KEY?: string;
}

export interface ChatMessage {
  id: string;
  msg: string;
  cmd?: string;
  system?: boolean;
  timestamp: string;
  videoTS?: number;
}

export interface PlaylistItem {
  url: string;
  name: string;
  channel: string;
  duration: number;
  type: string;
  img?: string;
}

export interface HostState {
  video: string;
  videoTS: number;
  playbackRate: number;
  paused: boolean;
  isVBrowserLarge: boolean;
  controller?: string;
  loop: boolean;
}

export interface RoomMeta {
  roomId: string;
  roomTitle: string;
  roomTitleColor: string;
  roomDescription: string;
  vanity: string | null;
  owner: string | null;
  password: string | null;
  isChatDisabled: boolean;
  mediaPath: string | null;
  creator: string | null;
  video: string;
  videoTs: number;
  playbackRate: number;
  paused: boolean;
  loop: boolean;
  lock: string;
  createdAt: number;
  updatedAt: number;
}

export interface RoomStatePayload {
  hasPassword?: boolean;
  vanity?: string | null;
  owner?: string | null;
  isChatDisabled?: boolean;
  roomTitle?: string;
  roomDescription?: string;
  roomTitleColor?: string;
  mediaPath?: string | null;
}
