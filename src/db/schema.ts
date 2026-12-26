import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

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

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull().default('CineVault User'),
  avatarUrl: text('avatar_url'),
  role: text('role').$type<UserRole>().notNull().default('user'),
  preferences: jsonb('preferences').$type<UserPreferences>().notNull().default({
    defaultSubtitleLang: 'off',
    autoplayNextEpisode: true,
    defaultPlaybackSpeed: 1,
    streamingQuality: 'auto',
  }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const mediaServers = pgTable(
  'media_servers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    serverType: text('server_type').$type<ServerType>().notNull(),
    baseUrl: text('base_url').notNull(),
    encryptedCredentials: text('encrypted_credentials'),
    authIv: text('auth_iv'),
    authTag: text('auth_tag'),
    isActive: boolean('is_active').notNull().default(true),
    lastStatus: text('last_status').$type<ServerStatus>().notNull().default('untested'),
    lastError: text('last_error'),
    lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
    libraryCount: integer('library_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('media_servers_user_idx').on(table.userId)],
);

export const mediaItems = pgTable(
  'media_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    serverId: uuid('server_id').references(() => mediaServers.id, { onDelete: 'set null' }),
    externalId: text('external_id'),
    mediaType: text('media_type').$type<MediaType>().notNull().default('movie'),
    title: text('title').notNull(),
    originalTitle: text('original_title'),
    overview: text('overview').notNull().default(''),
    releaseYear: integer('release_year'),
    runtimeMinutes: integer('runtime_minutes'),
    rating: numeric('rating', { precision: 3, scale: 1 }),
    contentRating: text('content_rating'),
    genres: text('genres').array().notNull().default([]),
    language: text('language').notNull().default('English'),
    posterUrl: text('poster_url'),
    backdropUrl: text('backdrop_url'),
    trailerUrl: text('trailer_url'),
    resolution: text('resolution'),
    videoCodec: text('video_codec'),
    audioCodec: text('audio_codec'),
    containerFormat: text('container_format'),
    fileSizeBytes: bigint('file_size_bytes', { mode: 'number' }),
    storageKey: text('storage_key'),
    isFeatured: boolean('is_featured').notNull().default(false),
    isPublic: boolean('is_public').notNull().default(false),
    metadataSource: text('metadata_source').$type<MetadataSource>().notNull().default('manual'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('media_items_user_type_idx').on(table.userId, table.mediaType),
    index('media_items_user_created_idx').on(table.userId, table.createdAt),
    index('media_items_public_created_idx').on(table.isPublic, table.createdAt),
  ],
);

export const seasons = pgTable(
  'seasons',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => mediaItems.id, { onDelete: 'cascade' }),
    seasonNumber: integer('season_number').notNull(),
    title: text('title').notNull(),
    overview: text('overview').notNull().default(''),
    posterUrl: text('poster_url'),
    releaseYear: integer('release_year'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('seasons_series_number_uidx').on(table.seriesId, table.seasonNumber)],
);

export const episodes = pgTable(
  'episodes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => mediaItems.id, { onDelete: 'cascade' }),
    episodeNumber: integer('episode_number').notNull(),
    title: text('title').notNull(),
    overview: text('overview').notNull().default(''),
    runtimeMinutes: integer('runtime_minutes'),
    stillUrl: text('still_url'),
    resolution: text('resolution'),
    videoCodec: text('video_codec'),
    containerFormat: text('container_format'),
    fileSizeBytes: bigint('file_size_bytes', { mode: 'number' }),
    storageKey: text('storage_key'),
    externalId: text('external_id'),
    airDate: text('air_date'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('episodes_season_number_uidx').on(table.seasonId, table.episodeNumber)],
);

export const mediaTracks = pgTable('media_tracks', {
  id: uuid('id').defaultRandom().primaryKey(),
  mediaItemId: uuid('media_item_id').references(() => mediaItems.id, { onDelete: 'cascade' }),
  episodeId: uuid('episode_id').references(() => episodes.id, { onDelete: 'cascade' }),
  trackType: text('track_type').$type<'subtitle' | 'audio'>().notNull(),
  language: text('language').notNull(),
  label: text('label').notNull(),
  format: text('format').notNull(),
  trackRef: text('track_ref').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
});

export const watchProgress = pgTable(
  'watch_progress',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    mediaItemId: uuid('media_item_id').references(() => mediaItems.id, { onDelete: 'cascade' }),
    episodeId: uuid('episode_id').references(() => episodes.id, { onDelete: 'cascade' }),
    positionSeconds: integer('position_seconds').notNull().default(0),
    durationSeconds: integer('duration_seconds').notNull().default(0),
    percentComplete: numeric('percent_complete', { precision: 5, scale: 2 }).notNull().default('0'),
    completed: boolean('completed').notNull().default(false),
    lastWatchedAt: timestamp('last_watched_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('watch_progress_user_idx').on(table.userId, table.lastWatchedAt),
  ],
);

export const favorites = pgTable(
  'favorites',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    mediaItemId: uuid('media_item_id')
      .notNull()
      .references(() => mediaItems.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('favorites_user_item_uidx').on(table.userId, table.mediaItemId)],
);

export const collections = pgTable(
  'collections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('collections_user_idx').on(table.userId)],
);

export const collectionItems = pgTable(
  'collection_items',
  {
    collectionId: uuid('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    mediaItemId: uuid('media_item_id')
      .notNull()
      .references(() => mediaItems.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    addedAt: timestamp('added_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.collectionId, table.mediaItemId] })],
);

export const uploadJobs = pgTable(
  'upload_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    mediaItemId: uuid('media_item_id').references(() => mediaItems.id, { onDelete: 'set null' }),
    filename: text('filename').notNull(),
    containerFormat: text('container_format').notNull(),
    mimeType: text('mime_type').notNull(),
    fileSizeBytes: bigint('file_size_bytes', { mode: 'number' }).notNull().default(0),
    bytesUploaded: bigint('bytes_uploaded', { mode: 'number' }).notNull().default(0),
    status: text('status').$type<UploadStatus>().notNull().default('pending'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('upload_jobs_user_idx').on(table.userId)],
);

export const streamSessions = pgTable(
  'stream_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    mediaItemId: uuid('media_item_id').references(() => mediaItems.id, { onDelete: 'set null' }),
    episodeId: uuid('episode_id').references(() => episodes.id, { onDelete: 'set null' }),
    serverId: uuid('server_id').references(() => mediaServers.id, { onDelete: 'set null' }),
    deviceLabel: text('device_label').notNull().default('Web Browser'),
    playbackMode: text('playback_mode').$type<PlaybackMode>().notNull().default('direct'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    bytesServed: bigint('bytes_served', { mode: 'number' }).notNull().default(0),
  },
  (table) => [index('stream_sessions_user_idx').on(table.userId, table.startedAt)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id'),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('audit_logs_created_idx').on(table.createdAt)],
);

export const userFollows = pgTable(
  'user_follows',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    followerId: uuid('follower_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    followingId: uuid('following_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('user_follows_pair_uidx').on(table.followerId, table.followingId),
    index('user_follows_following_idx').on(table.followingId),
  ],
);

export const directMessages = pgTable(
  'direct_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    senderId: uuid('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('dm_sender_recipient_created_idx').on(table.senderId, table.recipientId, table.createdAt),
    index('dm_recipient_unread_idx').on(table.recipientId, table.readAt),
  ],
);
