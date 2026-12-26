export type UserRole = 'admin' | 'user';
export type ServerType = 'plex' | 'jellyfin' | 'emby' | 'webdav' | 's3' | 'local_upload' | 'youtube';
export type ServerStatus = 'connected' | 'error' | 'untested';
export type MediaType = 'movie' | 'series' | 'anime' | 'kids' | 'podcast' | 'clip' | 'personal';
export type MetadataSource = 'manual' | 'plex' | 'jellyfin' | 'emby' | 'webdav' | 's3' | 'upload' | 'youtube';
export type UploadStatus = 'pending' | 'uploading' | 'processing' | 'ready' | 'failed';
export type PlaybackMode = 'direct' | 'hls' | 'dash' | 'proxy' | 'embed' | 'preview';

export interface UserPreferences {
  defaultSubtitleLang: string;
  autoplayNextEpisode: boolean;
  defaultPlaybackSpeed: number;
  streamingQuality: 'auto' | '4k' | '1080p' | '720p';
  seededAnimeKidsTemplates?: boolean;
  seededPodcastTemplates?: boolean;
  seededClipTemplates?: boolean;
}

export interface UserProfile {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  role: UserRole;
  preferences: UserPreferences;
  createdAt: string;
}

export interface PublicUserSummaryDTO {
  id: string;
  displayName: string;
  handle: string;
  avatarUrl: string | null;
  publicCount: number;
  clipCount: number;
  movieCount: number;
  podcastCount: number;
  followerCount: number;
  followingCount: number;
  isFollowing: boolean;
  previewPosters: string[];
  isSelf?: boolean;
}

export interface PublicUserProfileDTO {
  user: PublicUserSummaryDTO & {
    joinedAt: string;
  };
  items: MediaItemDTO[];
}

export interface DirectMessageDTO {
  id: string;
  senderId: string;
  recipientId: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export interface ConversationThreadDTO {
  partner: PublicUserSummaryDTO;
  lastMessage: DirectMessageDTO;
  unreadCount: number;
}

export interface MediaTrackDTO {
  id: string;
  mediaItemId: string | null;
  episodeId: string | null;
  trackType: 'subtitle' | 'audio';
  language: string;
  label: string;
  format: string;
  trackRef: string;
  isDefault: boolean;
}

export interface EpisodeDTO {
  id: string;
  seasonId: string;
  seriesId: string;
  episodeNumber: number;
  title: string;
  overview: string;
  runtimeMinutes: number | null;
  stillUrl: string | null;
  resolution: string | null;
  videoCodec: string | null;
  containerFormat: string | null;
  fileSizeBytes: number | null;
  storageKey: string | null;
  airDate: string | null;
  progress?: WatchProgressDTO | null;
}

export interface SeasonDTO {
  id: string;
  seriesId: string;
  seasonNumber: number;
  title: string;
  overview: string;
  posterUrl: string | null;
  releaseYear: number | null;
  episodes: EpisodeDTO[];
}

export interface WatchProgressDTO {
  id?: string;
  mediaItemId: string | null;
  episodeId: string | null;
  positionSeconds: number;
  durationSeconds: number;
  percentComplete: number;
  completed: boolean;
  lastWatchedAt: string;
}

export interface MediaItemDTO {
  id: string;
  userId: string;
  serverId: string | null;
  serverName?: string | null;
  serverType?: ServerType | null;
  externalId: string | null;
  mediaType: MediaType;
  title: string;
  originalTitle: string | null;
  overview: string;
  releaseYear: number | null;
  runtimeMinutes: number | null;
  rating: string | null;
  contentRating: string | null;
  genres: string[];
  language: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  trailerUrl: string | null;
  resolution: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
  containerFormat: string | null;
  fileSizeBytes: number | null;
  storageKey: string | null;
  isFeatured: boolean;
  isPublic?: boolean;
  canEdit?: boolean;
  ownerName?: string | null;
  metadataSource: MetadataSource;
  isFavorite?: boolean;
  progress?: WatchProgressDTO | null;
  seasons?: SeasonDTO[];
  tracks?: MediaTrackDTO[];
  hasPlayableSource: boolean;
  createdAt: string;
}

export interface MediaServerDTO {
  id: string;
  name: string;
  serverType: ServerType;
  baseUrl: string;
  hasCredentials: boolean;
  isActive: boolean;
  lastStatus: ServerStatus;
  lastError: string | null;
  lastSyncAt: string | null;
  libraryCount: number;
  createdAt: string;
}

export interface CollectionDTO {
  id: string;
  name: string;
  description: string;
  itemIds: string[];
  createdAt: string;
}

export interface UploadJobDTO {
  id: string;
  mediaItemId: string | null;
  filename: string;
  containerFormat: string;
  mimeType: string;
  fileSizeBytes: number;
  bytesUploaded: number;
  status: UploadStatus;
  errorMessage: string | null;
  createdAt: string;
}

export interface AdminOverviewDTO {
  totals: {
    users: number;
    mediaItems: number;
    movies: number;
    series: number;
    personalVideos: number;
    servers: number;
    connectedServers: number;
    storageBytes: number;
    streamSessions: number;
    uploads: number;
  };
  users: Array<{
    id: string;
    email: string;
    displayName: string;
    role: UserRole;
    mediaCount: number;
    serverCount: number;
    createdAt: string;
  }>;
  servers: Array<{
    id: string;
    name: string;
    ownerEmail: string;
    serverType: ServerType;
    baseUrl: string;
    lastStatus: ServerStatus;
    lastSyncAt: string | null;
    libraryCount: number;
  }>;
  uploads: Array<{
    id: string;
    filename: string;
    ownerEmail: string;
    containerFormat: string;
    fileSizeBytes: number;
    status: UploadStatus;
    createdAt: string;
  }>;
  recentStreams: Array<{
    id: string;
    userEmail: string;
    mediaTitle: string;
    deviceLabel: string;
    playbackMode: PlaybackMode;
    startedAt: string;
    bytesServed: number;
  }>;
  storageByType: Array<{
    type: string;
    bytes: number;
    count: number;
  }>;
  auditLogs: Array<{
    id: string;
    actorEmail: string | null;
    action: string;
    targetType: string;
    details: Record<string, unknown>;
    createdAt: string;
  }>;
}

export type AppView = 'home' | 'search' | 'clips' | 'library' | 'profile' | 'admin';
