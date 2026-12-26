import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  collectionItems,
  collections,
  directMessages,
  episodes,
  favorites,
  mediaItems,
  mediaServers,
  mediaTracks,
  seasons,
  streamSessions,
  uploadJobs,
  userFollows,
  users,
  watchProgress,
  type MediaType,
  type MetadataSource,
  type PlaybackMode,
  type ServerStatus,
  type ServerType,
  type UploadStatus,
  type UserPreferences,
  type UserRole,
} from './schema.ts';
import { ANIME_KIDS_SHOWCASE_ITEMS, CLIP_SHOWCASE_ITEMS, PODCAST_SHOWCASE_ITEMS } from '../data/showcaseCatalog.ts';

export const ADMIN_EMAILS = new Set([
  'geraldy.leondas@gmail.com',
  'rde7702@gmail.com',
]);

export function isAllowlistedAdminEmail(email: string): boolean {
  return ADMIN_EMAILS.has(email.trim().toLowerCase());
}

const DEFAULT_PREFERENCES: UserPreferences = {
  defaultSubtitleLang: 'off',
  autoplayNextEpisode: true,
  defaultPlaybackSpeed: 1,
  streamingQuality: 'auto',
};

export const SHOWCASE_ART = {
  heroSolstice: '/src/assets/images/hero_solstice_1798057770248.jpg',
  posterSolstice: '/src/assets/images/poster_solstice_1798057770462.jpg',
  posterHarborFog: '/src/assets/images/poster_harbor_fog_1798057770358.jpg',
  posterAlpineEcho: '/src/assets/images/poster_alpine_echo_1798057771675.jpg',
  posterGlassCircuit: '/src/assets/images/poster_glass_circuit_1798057772916.jpg',
  posterCobaltDrift: '/src/assets/images/poster_cobalt_drift_1798057772154.jpg',
};

function wrapDbError(context: string, error: unknown): never {
  console.error(`Database error (${context}):`, error);
  throw new Error('Database operation failed. Please try again later.', { cause: error });
}

export async function getOrCreateUser(input: {
  uid: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}) {
  try {
    const normalizedEmail = input.email.trim().toLowerCase();
    const expectedRole: UserRole = isAllowlistedAdminEmail(normalizedEmail) ? 'admin' : 'user';

    const existing = await db.select().from(users).where(eq(users.uid, input.uid)).limit(1);
    if (existing[0]) {
      const updates: {
        email: string;
        displayName: string;
        avatarUrl: string | null;
        role?: UserRole;
        updatedAt: Date;
      } = {
        email: normalizedEmail,
        displayName: existing[0].displayName || input.displayName,
        avatarUrl: input.avatarUrl ?? existing[0].avatarUrl,
        updatedAt: new Date(),
      };
      if (existing[0].role !== expectedRole) {
        updates.role = expectedRole;
      }
      const [updated] = await db
        .update(users)
        .set(updates)
        .where(eq(users.id, existing[0].id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(users)
      .values({
        uid: input.uid,
        email: normalizedEmail,
        displayName: input.displayName,
        avatarUrl: input.avatarUrl,
        role: expectedRole,
        preferences: DEFAULT_PREFERENCES,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          avatarUrl: input.avatarUrl,
          role: expectedRole,
          updatedAt: new Date(),
        },
      })
      .returning();

    await seedStarterCatalogIfEmpty(created.id);
    return created;
  } catch (error) {
    wrapDbError('getOrCreateUser', error);
  }
}

export async function seedStarterCatalogIfEmpty(userId: string) {
  try {
    const existingCount = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(mediaItems)
      .where(eq(mediaItems.userId, userId));
    if ((existingCount[0]?.count ?? 0) > 0) return;

    const [localVault] = await db
      .insert(mediaServers)
      .values({
        userId,
        name: 'Personal Upload Vault',
        serverType: 'local_upload',
        baseUrl: 'https://local-vault.invalid',
        isActive: true,
        lastStatus: 'connected',
        lastSyncAt: new Date(),
        libraryCount: 5,
      })
      .returning();

    const [solstice] = await db
      .insert(mediaItems)
      .values({
        userId,
        serverId: localVault.id,
        mediaType: 'movie',
        title: 'Solstice Protocol',
        overview:
          'When an orbital relay stationed above a dying eclipse goes silent, a lone telemetry engineer descends to retrieve the last analog archive before solar alignment ends.',
        releaseYear: 2025,
        runtimeMinutes: 138,
        rating: '8.7',
        contentRating: 'PG-13',
        genres: ['Sci-Fi', 'Thriller'],
        language: 'English',
        posterUrl: SHOWCASE_ART.posterSolstice,
        backdropUrl: SHOWCASE_ART.heroSolstice,
        resolution: '4K HDR',
        videoCodec: 'HEVC',
        audioCodec: 'Atmos',
        containerFormat: 'mp4',
        fileSizeBytes: 0,
        isFeatured: true,
        metadataSource: 'manual',
      })
      .returning();

    const [harborFog] = await db
      .insert(mediaItems)
      .values({
        userId,
        serverId: localVault.id,
        mediaType: 'movie',
        title: 'Harbor of Salt & Fog',
        overview:
          'Across three sleepless nights in a northern port town, a retired marine surveyor uncovers a ledger of ships that never left dry dock.',
        releaseYear: 2024,
        runtimeMinutes: 114,
        rating: '8.1',
        contentRating: 'R',
        genres: ['Mystery', 'Noir'],
        language: 'English',
        posterUrl: SHOWCASE_ART.posterHarborFog,
        backdropUrl: SHOWCASE_ART.posterHarborFog,
        resolution: '4K',
        videoCodec: 'H.265',
        audioCodec: 'AAC 5.1',
        containerFormat: 'mkv',
        fileSizeBytes: 0,
        metadataSource: 'manual',
      })
      .returning();

    const [cobaltDrift] = await db
      .insert(mediaItems)
      .values({
        userId,
        serverId: localVault.id,
        mediaType: 'movie',
        title: 'Cobalt Drift',
        overview:
          'An intimate night-drive chronicle following European endurance mechanics restoring analog grand tourers through alpine passes.',
        releaseYear: 2025,
        runtimeMinutes: 96,
        rating: '8.4',
        contentRating: 'PG',
        genres: ['Documentary', 'Motorsport'],
        language: 'English',
        posterUrl: SHOWCASE_ART.posterCobaltDrift,
        backdropUrl: SHOWCASE_ART.posterCobaltDrift,
        resolution: '4K',
        videoCodec: 'H.264',
        audioCodec: 'AAC',
        containerFormat: 'mp4',
        fileSizeBytes: 0,
        metadataSource: 'manual',
      })
      .returning();

    const [alpineEcho] = await db
      .insert(mediaItems)
      .values({
        userId,
        serverId: localVault.id,
        mediaType: 'series',
        title: 'Alpine Echo',
        overview:
          'High above the treeline, four acoustic researchers spend a winter isolating low-frequency transmissions echoing beneath the glacier.',
        releaseYear: 2025,
        runtimeMinutes: 52,
        rating: '8.8',
        contentRating: 'TV-14',
        genres: ['Drama', 'Mystery'],
        language: 'English',
        posterUrl: SHOWCASE_ART.posterAlpineEcho,
        backdropUrl: SHOWCASE_ART.posterAlpineEcho,
        resolution: '4K HDR',
        videoCodec: 'HEVC',
        audioCodec: 'EAC3',
        containerFormat: 'mp4',
        fileSizeBytes: 0,
        metadataSource: 'manual',
      })
      .returning();

    const [glassCircuit] = await db
      .insert(mediaItems)
      .values({
        userId,
        serverId: localVault.id,
        mediaType: 'series',
        title: 'Glass Circuit',
        overview:
          'Inside a sunlit brutalist archive built to preserve human memory, an archivist discovers redacted corridors pointing outside the city.',
        releaseYear: 2024,
        runtimeMinutes: 48,
        rating: '8.5',
        contentRating: 'TV-MA',
        genres: ['Sci-Fi', 'Drama'],
        language: 'English',
        posterUrl: SHOWCASE_ART.posterGlassCircuit,
        backdropUrl: SHOWCASE_ART.posterGlassCircuit,
        resolution: '1080p',
        videoCodec: 'H.264',
        audioCodec: 'AAC',
        containerFormat: 'mp4',
        fileSizeBytes: 0,
        metadataSource: 'manual',
      })
      .returning();

    // Seed seasons & episodes for both series
    const [alpineS1] = await db
      .insert(seasons)
      .values({
        seriesId: alpineEcho.id,
        seasonNumber: 1,
        title: 'Season 1',
        overview: 'First winter recording cycle at Station Kestrel.',
        posterUrl: SHOWCASE_ART.posterAlpineEcho,
        releaseYear: 2025,
      })
      .returning();

    await db.insert(episodes).values([
      {
        seasonId: alpineS1.id,
        seriesId: alpineEcho.id,
        episodeNumber: 1,
        title: 'Blue Hour Arrival',
        overview: 'The crew calibrates the ridge array before the first storm seals the pass.',
        runtimeMinutes: 51,
        stillUrl: SHOWCASE_ART.posterAlpineEcho,
        resolution: '4K HDR',
        containerFormat: 'mp4',
        airDate: '2025-01-12',
      },
      {
        seasonId: alpineS1.id,
        seriesId: alpineEcho.id,
        episodeNumber: 2,
        title: 'Sub-Zero Carrier',
        overview: 'An unscheduled tone repeats every forty-two minutes from deep beneath the north shelf.',
        runtimeMinutes: 49,
        stillUrl: SHOWCASE_ART.posterAlpineEcho,
        resolution: '4K HDR',
        containerFormat: 'mp4',
        airDate: '2025-01-19',
      },
      {
        seasonId: alpineS1.id,
        seriesId: alpineEcho.id,
        episodeNumber: 3,
        title: 'Open Ridge',
        overview: 'A helicopter resupply reveals the previous expedition left one reel unlisted.',
        runtimeMinutes: 54,
        stillUrl: SHOWCASE_ART.posterAlpineEcho,
        resolution: '4K HDR',
        containerFormat: 'mp4',
        airDate: '2025-01-26',
      },
    ]);

    const [glassS1] = await db
      .insert(seasons)
      .values({
        seriesId: glassCircuit.id,
        seasonNumber: 1,
        title: 'Season 1',
        overview: 'The first audit inside Courtyard Four.',
        posterUrl: SHOWCASE_ART.posterGlassCircuit,
        releaseYear: 2024,
      })
      .returning();

    await db.insert(episodes).values([
      {
        seasonId: glassS1.id,
        seriesId: glassCircuit.id,
        episodeNumber: 1,
        title: 'The Reflective Pool',
        overview: 'Archivist Nara audits a corridor that does not appear on any blueprint.',
        runtimeMinutes: 47,
        stillUrl: SHOWCASE_ART.posterGlassCircuit,
        resolution: '1080p',
        containerFormat: 'mp4',
        airDate: '2024-10-04',
      },
      {
        seasonId: glassS1.id,
        seriesId: glassCircuit.id,
        episodeNumber: 2,
        title: 'Colonnade Nine',
        overview: 'Nightly light patterns align with a forgotten public broadcast schedule.',
        runtimeMinutes: 49,
        stillUrl: SHOWCASE_ART.posterGlassCircuit,
        resolution: '1080p',
        containerFormat: 'mp4',
        airDate: '2024-10-11',
      },
    ]);

    // Starter favorites & collection
    await db.insert(favorites).values([
      { userId, mediaItemId: solstice.id },
      { userId, mediaItemId: alpineEcho.id },
    ]);

    await db.insert(watchProgress).values([
      {
        userId,
        mediaItemId: solstice.id,
        positionSeconds: 2640,
        durationSeconds: 8280,
        percentComplete: '31.88',
        completed: false,
      },
      {
        userId,
        mediaItemId: harborFog.id,
        positionSeconds: 4120,
        durationSeconds: 6840,
        percentComplete: '60.23',
        completed: false,
      },
    ]);

    const [weekendCollection] = await db
      .insert(collections)
      .values({
        userId,
        name: 'Late Night Cinema',
        description: 'Atmospheric sci-fi, noir, and nocturnal documentaries curated for evening viewing.',
      })
      .returning();

    await db.insert(collectionItems).values([
      { collectionId: weekendCollection.id, mediaItemId: solstice.id, sortOrder: 0 },
      { collectionId: weekendCollection.id, mediaItemId: harborFog.id, sortOrder: 1 },
      { collectionId: weekendCollection.id, mediaItemId: cobaltDrift.id, sortOrder: 2 },
    ]);

    await seedAnimeKidsTemplatesIfNeeded(userId);
    await seedPodcastTemplatesIfNeeded(userId);
    await seedClipTemplatesIfNeeded(userId);
  } catch (error) {
    wrapDbError('seedStarterCatalogIfEmpty', error);
  }
}

export async function seedAnimeKidsTemplatesIfNeeded(userId: string) {
  try {
    const [userRow] = await db
      .select({ id: users.id, preferences: users.preferences })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!userRow || userRow.preferences?.seededAnimeKidsTemplates) return;

    const [vaultServer] = await db
      .select({ id: mediaServers.id })
      .from(mediaServers)
      .where(and(eq(mediaServers.userId, userId), eq(mediaServers.serverType, 'local_upload')))
      .limit(1);

    const existingRows = await db
      .select({ title: mediaItems.title })
      .from(mediaItems)
      .where(eq(mediaItems.userId, userId));
    const existingTitles = new Set(existingRows.map((r) => r.title.toLowerCase()));

    const missing = ANIME_KIDS_SHOWCASE_ITEMS.filter((t) => !existingTitles.has(t.title.toLowerCase()));
    if (missing.length > 0) {
      await db.insert(mediaItems).values(
        missing.map((t) => ({
          userId,
          serverId: vaultServer?.id ?? null,
          mediaType: t.mediaType,
          title: t.title,
          overview: t.overview,
          releaseYear: t.releaseYear,
          runtimeMinutes: t.runtimeMinutes,
          rating: t.rating,
          contentRating: t.contentRating,
          genres: t.genres,
          language: t.language,
          posterUrl: t.posterUrl,
          backdropUrl: t.backdropUrl,
          resolution: t.resolution,
          videoCodec: t.videoCodec,
          audioCodec: t.audioCodec,
          containerFormat: t.containerFormat,
          fileSizeBytes: 0,
          isFeatured: false,
          isPublic: false,
          metadataSource: 'manual' as const,
        })),
      );
    }

    await db
      .update(users)
      .set({
        preferences: {
          ...(userRow.preferences ?? DEFAULT_PREFERENCES),
          seededAnimeKidsTemplates: true,
        },
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  } catch (error) {
    console.error('Seed anime/kids templates failed:', error);
  }
}

export async function seedPodcastTemplatesIfNeeded(userId: string) {
  try {
    const [userRow] = await db
      .select({ id: users.id, preferences: users.preferences })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!userRow || userRow.preferences?.seededPodcastTemplates) return;

    const [vaultServer] = await db
      .select({ id: mediaServers.id })
      .from(mediaServers)
      .where(and(eq(mediaServers.userId, userId), eq(mediaServers.serverType, 'local_upload')))
      .limit(1);

    const existingRows = await db
      .select({ title: mediaItems.title })
      .from(mediaItems)
      .where(eq(mediaItems.userId, userId));
    const existingTitles = new Set(existingRows.map((r) => r.title.toLowerCase()));

    const missing = PODCAST_SHOWCASE_ITEMS.filter((t) => !existingTitles.has(t.title.toLowerCase()));
    for (const template of missing) {
      const [created] = await db
        .insert(mediaItems)
        .values({
          userId,
          serverId: vaultServer?.id ?? null,
          mediaType: template.mediaType,
          title: template.title,
          overview: template.overview,
          releaseYear: template.releaseYear,
          runtimeMinutes: template.runtimeMinutes,
          rating: template.rating,
          contentRating: template.contentRating,
          genres: template.genres,
          language: template.language,
          posterUrl: template.posterUrl,
          backdropUrl: template.backdropUrl,
          resolution: template.resolution,
          videoCodec: template.videoCodec,
          audioCodec: template.audioCodec,
          containerFormat: template.containerFormat,
          fileSizeBytes: 0,
          isFeatured: false,
          isPublic: false,
          metadataSource: 'manual' as const,
        })
        .returning();

      for (const s of template.seasons ?? []) {
        const [seasonRow] = await db
          .insert(seasons)
          .values({
            seriesId: created.id,
            seasonNumber: s.seasonNumber,
            title: s.title,
            overview: s.overview,
            posterUrl: s.posterUrl,
            releaseYear: s.releaseYear,
          })
          .returning();

        if (s.episodes.length > 0) {
          await db.insert(episodes).values(
            s.episodes.map((ep) => ({
              seasonId: seasonRow.id,
              seriesId: created.id,
              episodeNumber: ep.episodeNumber,
              title: ep.title,
              overview: ep.overview,
              runtimeMinutes: ep.runtimeMinutes,
              stillUrl: ep.stillUrl,
              resolution: ep.resolution,
              videoCodec: ep.videoCodec,
              containerFormat: ep.containerFormat,
              airDate: ep.airDate,
            })),
          );
        }
      }
    }

    await db
      .update(users)
      .set({
        preferences: {
          ...(userRow.preferences ?? DEFAULT_PREFERENCES),
          seededPodcastTemplates: true,
        },
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  } catch (error) {
    console.error('Seed podcast templates failed:', error);
  }
}

export async function seedClipTemplatesIfNeeded(userId: string) {
  try {
    const [userRow] = await db
      .select({ id: users.id, preferences: users.preferences })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!userRow || userRow.preferences?.seededClipTemplates) return;

    const [vaultServer] = await db
      .select({ id: mediaServers.id })
      .from(mediaServers)
      .where(and(eq(mediaServers.userId, userId), eq(mediaServers.serverType, 'local_upload')))
      .limit(1);

    const existingRows = await db
      .select({ title: mediaItems.title })
      .from(mediaItems)
      .where(eq(mediaItems.userId, userId));
    const existingTitles = new Set(existingRows.map((r) => r.title.toLowerCase()));

    const missing = CLIP_SHOWCASE_ITEMS.filter((t) => !existingTitles.has(t.title.toLowerCase()));
    if (missing.length > 0) {
      await db.insert(mediaItems).values(
        missing.map((t) => ({
          userId,
          serverId: vaultServer?.id ?? null,
          mediaType: t.mediaType,
          title: t.title,
          overview: t.overview,
          releaseYear: t.releaseYear,
          runtimeMinutes: t.runtimeMinutes,
          rating: t.rating,
          contentRating: t.contentRating,
          genres: t.genres,
          language: t.language,
          posterUrl: t.posterUrl,
          backdropUrl: t.backdropUrl,
          trailerUrl: t.trailerUrl,
          resolution: t.resolution,
          videoCodec: t.videoCodec,
          audioCodec: t.audioCodec,
          containerFormat: t.containerFormat,
          fileSizeBytes: t.fileSizeBytes ?? 0,
          storageKey: t.storageKey,
          isFeatured: false,
          isPublic: false,
          metadataSource: 'manual' as const,
        })),
      );
    }

    await db
      .update(users)
      .set({
        preferences: {
          ...(userRow.preferences ?? DEFAULT_PREFERENCES),
          seededClipTemplates: true,
        },
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  } catch (error) {
    console.error('Seed clip templates failed:', error);
  }
}

export async function getUserLibraryPayload(userId: string, isAdmin = false) {
  try {
    await seedAnimeKidsTemplatesIfNeeded(userId);
    await seedPodcastTemplatesIfNeeded(userId);
    await seedClipTemplatesIfNeeded(userId);
    const items = await db
      .select()
      .from(mediaItems)
      .where(or(eq(mediaItems.userId, userId), eq(mediaItems.isPublic, true)))
      .orderBy(desc(mediaItems.createdAt));

    const itemIdsList = items.map((i) => i.id);
    const ownerIdsList = [...new Set(items.map((i) => i.userId))];

    const [
      serverRows,
      favRows,
      progressRows,
      seasonRows,
      episodeRows,
      trackRows,
      collRows,
      collItemRows,
      uploadRows,
      ownerRows,
    ] = await Promise.all([
      db
        .select({
          id: mediaServers.id,
          name: mediaServers.name,
          serverType: mediaServers.serverType,
          baseUrl: mediaServers.baseUrl,
          encryptedCredentials: mediaServers.encryptedCredentials,
          isActive: mediaServers.isActive,
          lastStatus: mediaServers.lastStatus,
          lastError: mediaServers.lastError,
          lastSyncAt: mediaServers.lastSyncAt,
          libraryCount: mediaServers.libraryCount,
          createdAt: mediaServers.createdAt,
        })
        .from(mediaServers)
        .where(eq(mediaServers.userId, userId))
        .orderBy(desc(mediaServers.createdAt)),
      db.select().from(favorites).where(eq(favorites.userId, userId)),
      db
        .select()
        .from(watchProgress)
        .where(eq(watchProgress.userId, userId))
        .orderBy(desc(watchProgress.lastWatchedAt)),
      itemIdsList.length > 0
        ? db.select().from(seasons).where(inArray(seasons.seriesId, itemIdsList)).orderBy(seasons.seasonNumber)
        : Promise.resolve([]),
      itemIdsList.length > 0
        ? db.select().from(episodes).where(inArray(episodes.seriesId, itemIdsList)).orderBy(episodes.episodeNumber)
        : Promise.resolve([]),
      itemIdsList.length > 0
        ? db.select().from(mediaTracks).where(inArray(mediaTracks.mediaItemId, itemIdsList))
        : Promise.resolve([]),
      db
        .select()
        .from(collections)
        .where(eq(collections.userId, userId))
        .orderBy(desc(collections.createdAt)),
      db.select().from(collectionItems).orderBy(collectionItems.sortOrder),
      db
        .select()
        .from(uploadJobs)
        .where(eq(uploadJobs.userId, userId))
        .orderBy(desc(uploadJobs.createdAt))
        .limit(30),
      ownerIdsList.length > 0
        ? db
            .select({ id: users.id, displayName: users.displayName })
            .from(users)
            .where(inArray(users.id, ownerIdsList))
        : Promise.resolve([]),
    ]);

    const itemIds = new Set(itemIdsList);
    const favSet = new Set(favRows.map((f) => f.mediaItemId));
    const serverMap = new Map(serverRows.map((s) => [s.id, s]));
    const ownerNameMap = new Map(ownerRows.map((u) => [u.id, u.displayName]));

    const progressByItem = new Map<string, (typeof progressRows)[number]>();
    const progressByEp = new Map<string, (typeof progressRows)[number]>();
    for (const p of progressRows) {
      if (p.episodeId) {
        if (!progressByEp.has(p.episodeId)) progressByEp.set(p.episodeId, p);
      } else if (p.mediaItemId) {
        if (!progressByItem.has(p.mediaItemId)) progressByItem.set(p.mediaItemId, p);
      }
    }

    const mappedItems = items.map((item) => {
      const server = item.serverId ? serverMap.get(item.serverId) : undefined;
      const itemSeasons = seasonRows
        .filter((s) => s.seriesId === item.id)
        .map((s) => ({
          id: s.id,
          seriesId: s.seriesId,
          seasonNumber: s.seasonNumber,
          title: s.title,
          overview: s.overview,
          posterUrl: s.posterUrl,
          releaseYear: s.releaseYear,
          episodes: episodeRows
            .filter((e) => e.seasonId === s.id)
            .map((e) => {
              const epProg = progressByEp.get(e.id);
              return {
                id: e.id,
                seasonId: e.seasonId,
                seriesId: e.seriesId,
                episodeNumber: e.episodeNumber,
                title: e.title,
                overview: e.overview,
                runtimeMinutes: e.runtimeMinutes,
                stillUrl: e.stillUrl,
                resolution: e.resolution,
                videoCodec: e.videoCodec,
                containerFormat: e.containerFormat,
                fileSizeBytes: e.fileSizeBytes,
                storageKey: item.userId === userId || isAdmin ? e.storageKey : null,
                airDate: e.airDate,
                progress: epProg
                  ? {
                      id: epProg.id,
                      mediaItemId: epProg.mediaItemId,
                      episodeId: epProg.episodeId,
                      positionSeconds: epProg.positionSeconds,
                      durationSeconds: epProg.durationSeconds,
                      percentComplete: Number(epProg.percentComplete),
                      completed: epProg.completed,
                      lastWatchedAt: epProg.lastWatchedAt.toISOString(),
                    }
                  : null,
              };
            }),
        }));

      const prog = progressByItem.get(item.id);
      const itemTracks = trackRows.filter((t) => t.mediaItemId === item.id);

      const isOwner = item.userId === userId;
      return {
        id: item.id,
        userId: item.userId,
        serverId: isOwner ? item.serverId : null,
        serverName: isOwner ? server?.name ?? null : 'Shared Library',
        serverType: isOwner ? server?.serverType ?? null : null,
        externalId: isOwner ? item.externalId : null,
        mediaType: item.mediaType,
        title: item.title,
        originalTitle: item.originalTitle,
        overview: item.overview,
        releaseYear: item.releaseYear,
        runtimeMinutes: item.runtimeMinutes,
        rating: item.rating,
        contentRating: item.contentRating,
        genres: item.genres,
        language: item.language,
        posterUrl: item.posterUrl,
        backdropUrl: item.backdropUrl,
        trailerUrl: item.trailerUrl,
        resolution: item.resolution,
        videoCodec: item.videoCodec,
        audioCodec: item.audioCodec,
        containerFormat: item.containerFormat,
        fileSizeBytes: item.fileSizeBytes,
        storageKey: isOwner || isAdmin ? item.storageKey : null,
        isFeatured: item.isFeatured,
        isPublic: Boolean(item.isPublic),
        canEdit: isOwner || isAdmin,
        ownerName: isOwner ? 'You' : ownerNameMap.get(item.userId) ?? 'Community Member',
        metadataSource: item.metadataSource,
        isFavorite: favSet.has(item.id),
        hasPlayableSource: Boolean(item.storageKey && item.storageKey.trim().length > 0),
        progress: prog
          ? {
              id: prog.id,
              mediaItemId: prog.mediaItemId,
              episodeId: prog.episodeId,
              positionSeconds: prog.positionSeconds,
              durationSeconds: prog.durationSeconds,
              percentComplete: Number(prog.percentComplete),
              completed: prog.completed,
              lastWatchedAt: prog.lastWatchedAt.toISOString(),
            }
          : null,
        seasons: itemSeasons,
        tracks: itemTracks,
        createdAt: item.createdAt.toISOString(),
      };
    });

    const mappedServers = serverRows.map((s) => ({
      id: s.id,
      name: s.name,
      serverType: s.serverType,
      baseUrl: s.baseUrl,
      hasCredentials: Boolean(s.encryptedCredentials),
      isActive: s.isActive,
      lastStatus: s.lastStatus,
      lastError: s.lastError,
      lastSyncAt: s.lastSyncAt ? s.lastSyncAt.toISOString() : null,
      libraryCount: s.libraryCount,
      createdAt: s.createdAt.toISOString(),
    }));

    const mappedCollections = collRows.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      itemIds: collItemRows
        .filter((ci) => ci.collectionId === c.id && itemIds.has(ci.mediaItemId))
        .map((ci) => ci.mediaItemId),
      createdAt: c.createdAt.toISOString(),
    }));

    const mappedUploads = uploadRows.map((u) => ({
      id: u.id,
      mediaItemId: u.mediaItemId,
      filename: u.filename,
      containerFormat: u.containerFormat,
      mimeType: u.mimeType,
      fileSizeBytes: u.fileSizeBytes,
      bytesUploaded: u.bytesUploaded,
      status: u.status,
      errorMessage: u.errorMessage,
      createdAt: u.createdAt.toISOString(),
    }));

    return {
      items: mappedItems,
      servers: mappedServers,
      collections: mappedCollections,
      uploads: mappedUploads,
    };
  } catch (error) {
    wrapDbError('getUserLibraryPayload', error);
  }
}

export async function createMediaItemRecord(input: {
  userId: string;
  serverId?: string | null;
  externalId?: string | null;
  mediaType: MediaType;
  title: string;
  overview?: string;
  releaseYear?: number | null;
  runtimeMinutes?: number | null;
  rating?: string | null;
  contentRating?: string | null;
  genres?: string[];
  language?: string;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  resolution?: string | null;
  videoCodec?: string | null;
  audioCodec?: string | null;
  containerFormat?: string | null;
  fileSizeBytes?: number | null;
  storageKey?: string | null;
  isFeatured?: boolean;
  isPublic?: boolean;
  metadataSource?: MetadataSource;
}) {
  try {
    const [created] = await db
      .insert(mediaItems)
      .values({
        userId: input.userId,
        serverId: input.serverId ?? null,
        externalId: input.externalId ?? null,
        mediaType: input.mediaType,
        title: input.title,
        overview: input.overview ?? '',
        releaseYear: input.releaseYear ?? null,
        runtimeMinutes: input.runtimeMinutes ?? null,
        rating: input.rating ?? null,
        contentRating: input.contentRating ?? null,
        genres: input.genres ?? [],
        language: input.language ?? 'English',
        posterUrl: input.posterUrl ?? null,
        backdropUrl: input.backdropUrl ?? input.posterUrl ?? null,
        resolution: input.resolution ?? null,
        videoCodec: input.videoCodec ?? null,
        audioCodec: input.audioCodec ?? null,
        containerFormat: input.containerFormat ?? null,
        fileSizeBytes: input.fileSizeBytes ?? null,
        storageKey: input.storageKey ?? null,
        isFeatured: Boolean(input.isFeatured),
        isPublic: Boolean(input.isPublic),
        metadataSource: input.metadataSource ?? 'manual',
      })
      .returning();
    return created;
  } catch (error) {
    wrapDbError('createMediaItemRecord', error);
  }
}

export async function updateMediaItemRecord(
  userId: string,
  itemId: string,
  isAdmin: boolean,
  updates: Partial<{
    title: string;
    overview: string;
    mediaType: MediaType;
    releaseYear: number | null;
    runtimeMinutes: number | null;
    rating: string | null;
    contentRating: string | null;
    genres: string[];
    language: string;
    posterUrl: string | null;
    backdropUrl: string | null;
    resolution: string | null;
    videoCodec: string | null;
    containerFormat: string | null;
    storageKey: string | null;
    isFeatured: boolean;
    isPublic: boolean;
  }>,
) {
  try {
    const whereClause = isAdmin
      ? eq(mediaItems.id, itemId)
      : and(eq(mediaItems.id, itemId), eq(mediaItems.userId, userId));
    const [updated] = await db
      .update(mediaItems)
      .set({ ...updates, updatedAt: new Date() })
      .where(whereClause)
      .returning();
    return updated ?? null;
  } catch (error) {
    wrapDbError('updateMediaItemRecord', error);
  }
}

export async function deleteMediaItemRecord(userId: string, itemId: string, isAdmin: boolean) {
  try {
    const whereClause = isAdmin
      ? eq(mediaItems.id, itemId)
      : and(eq(mediaItems.id, itemId), eq(mediaItems.userId, userId));
    const [deleted] = await db.delete(mediaItems).where(whereClause).returning();
    return deleted ?? null;
  } catch (error) {
    wrapDbError('deleteMediaItemRecord', error);
  }
}

export async function getOwnedMediaItem(userId: string, itemId: string, isAdmin = false) {
  try {
    const whereClause = isAdmin
      ? eq(mediaItems.id, itemId)
      : and(eq(mediaItems.id, itemId), eq(mediaItems.userId, userId));
    const [row] = await db.select().from(mediaItems).where(whereClause).limit(1);
    return row ?? null;
  } catch (error) {
    wrapDbError('getOwnedMediaItem', error);
  }
}

export async function getOwnedEpisode(userId: string, episodeId: string, isAdmin = false) {
  try {
    const rows = await db
      .select({ episode: episodes, ownerId: mediaItems.userId })
      .from(episodes)
      .innerJoin(mediaItems, eq(episodes.seriesId, mediaItems.id))
      .where(eq(episodes.id, episodeId))
      .limit(1);
    const match = rows[0];
    if (!match) return null;
    if (!isAdmin && match.ownerId !== userId) return null;
    return match.episode;
  } catch (error) {
    wrapDbError('getOwnedEpisode', error);
  }
}

export async function getAccessibleMediaItem(userId: string, itemId: string, isAdmin = false) {
  try {
    const whereClause = isAdmin
      ? eq(mediaItems.id, itemId)
      : and(eq(mediaItems.id, itemId), or(eq(mediaItems.userId, userId), eq(mediaItems.isPublic, true)));
    const [row] = await db.select().from(mediaItems).where(whereClause).limit(1);
    return row ?? null;
  } catch (error) {
    wrapDbError('getAccessibleMediaItem', error);
  }
}

export async function getAccessibleEpisode(userId: string, episodeId: string, isAdmin = false) {
  try {
    const rows = await db
      .select({ episode: episodes, ownerId: mediaItems.userId, isPublic: mediaItems.isPublic })
      .from(episodes)
      .innerJoin(mediaItems, eq(episodes.seriesId, mediaItems.id))
      .where(eq(episodes.id, episodeId))
      .limit(1);
    const match = rows[0];
    if (!match) return null;
    if (!isAdmin && match.ownerId !== userId && !match.isPublic) return null;
    return match.episode;
  } catch (error) {
    wrapDbError('getAccessibleEpisode', error);
  }
}

export async function createSeasonAndEpisode(input: {
  userId: string;
  isAdmin?: boolean;
  seriesId: string;
  seasonNumber: number;
  seasonTitle?: string;
  episodeNumber: number;
  episodeTitle: string;
  overview?: string;
  runtimeMinutes?: number | null;
  stillUrl?: string | null;
  storageKey?: string | null;
  resolution?: string | null;
  containerFormat?: string | null;
  fileSizeBytes?: number | null;
}) {
  try {
    const series = await getOwnedMediaItem(input.userId, input.seriesId, Boolean(input.isAdmin));
    if (!series) return null;

    let [season] = await db
      .select()
      .from(seasons)
      .where(and(eq(seasons.seriesId, series.id), eq(seasons.seasonNumber, input.seasonNumber)))
      .limit(1);

    if (!season) {
      [season] = await db
        .insert(seasons)
        .values({
          seriesId: series.id,
          seasonNumber: input.seasonNumber,
          title: input.seasonTitle || `Season ${input.seasonNumber}`,
          posterUrl: series.posterUrl,
          releaseYear: series.releaseYear,
        })
        .returning();
    }

    const [episode] = await db
      .insert(episodes)
      .values({
        seasonId: season.id,
        seriesId: series.id,
        episodeNumber: input.episodeNumber,
        title: input.episodeTitle,
        overview: input.overview ?? '',
        runtimeMinutes: input.runtimeMinutes ?? null,
        stillUrl: input.stillUrl ?? series.backdropUrl ?? series.posterUrl,
        storageKey: input.storageKey ?? null,
        resolution: input.resolution ?? series.resolution,
        containerFormat: input.containerFormat ?? 'mp4',
        fileSizeBytes: input.fileSizeBytes ?? null,
      })
      .returning();

    return { season, episode };
  } catch (error) {
    wrapDbError('createSeasonAndEpisode', error);
  }
}

export async function deleteEpisodeRecord(userId: string, seriesId: string, episodeId: string, isAdmin = false) {
  try {
    const ep = await getOwnedEpisode(userId, episodeId, isAdmin);
    if (!ep || ep.seriesId !== seriesId) return null;
    const [deleted] = await db.delete(episodes).where(eq(episodes.id, episodeId)).returning();
    return deleted ?? null;
  } catch (error) {
    wrapDbError('deleteEpisodeRecord', error);
  }
}

export async function toggleFavoriteRecord(userId: string, mediaItemId: string): Promise<boolean> {
  try {
    const existing = await db
      .select()
      .from(favorites)
      .where(and(eq(favorites.userId, userId), eq(favorites.mediaItemId, mediaItemId)))
      .limit(1);

    if (existing[0]) {
      await db.delete(favorites).where(eq(favorites.id, existing[0].id));
      return false;
    }
    await db.insert(favorites).values({ userId, mediaItemId });
    return true;
  } catch (error) {
    wrapDbError('toggleFavoriteRecord', error);
  }
}

export async function upsertWatchProgress(input: {
  userId: string;
  mediaItemId: string | null;
  episodeId: string | null;
  positionSeconds: number;
  durationSeconds: number;
}) {
  try {
    const safeDuration = Math.max(1, Math.round(input.durationSeconds));
    const safePosition = Math.max(0, Math.min(safeDuration, Math.round(input.positionSeconds)));
    const percent = Math.min(100, Number(((safePosition / safeDuration) * 100).toFixed(2)));
    const completed = percent >= 92;

    const existing = input.episodeId
      ? await db
          .select()
          .from(watchProgress)
          .where(and(eq(watchProgress.userId, input.userId), eq(watchProgress.episodeId, input.episodeId)))
          .limit(1)
      : await db
          .select()
          .from(watchProgress)
          .where(
            and(
              eq(watchProgress.userId, input.userId),
              eq(watchProgress.mediaItemId, input.mediaItemId!),
              isNull(watchProgress.episodeId),
            ),
          )
          .limit(1);

    if (existing[0]) {
      const [updated] = await db
        .update(watchProgress)
        .set({
          positionSeconds: safePosition,
          durationSeconds: safeDuration,
          percentComplete: String(percent),
          completed,
          lastWatchedAt: new Date(),
        })
        .where(eq(watchProgress.id, existing[0].id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(watchProgress)
      .values({
        userId: input.userId,
        mediaItemId: input.mediaItemId,
        episodeId: input.episodeId,
        positionSeconds: safePosition,
        durationSeconds: safeDuration,
        percentComplete: String(percent),
        completed,
        lastWatchedAt: new Date(),
      })
      .returning();
    return created;
  } catch (error) {
    wrapDbError('upsertWatchProgress', error);
  }
}

export async function createCollectionRecord(userId: string, name: string, description: string) {
  try {
    const [created] = await db.insert(collections).values({ userId, name, description }).returning();
    return created;
  } catch (error) {
    wrapDbError('createCollectionRecord', error);
  }
}

export async function deleteCollectionRecord(userId: string, collectionId: string) {
  try {
    const [deleted] = await db
      .delete(collections)
      .where(and(eq(collections.id, collectionId), eq(collections.userId, userId)))
      .returning();
    return deleted ?? null;
  } catch (error) {
    wrapDbError('deleteCollectionRecord', error);
  }
}

export async function toggleCollectionItem(userId: string, collectionId: string, mediaItemId: string) {
  try {
    const [owned] = await db
      .select()
      .from(collections)
      .where(and(eq(collections.id, collectionId), eq(collections.userId, userId)))
      .limit(1);
    if (!owned) return null;

    const existing = await db
      .select()
      .from(collectionItems)
      .where(and(eq(collectionItems.collectionId, collectionId), eq(collectionItems.mediaItemId, mediaItemId)))
      .limit(1);

    if (existing[0]) {
      await db
        .delete(collectionItems)
        .where(and(eq(collectionItems.collectionId, collectionId), eq(collectionItems.mediaItemId, mediaItemId)));
      return { added: false };
    }
    await db.insert(collectionItems).values({ collectionId, mediaItemId, sortOrder: 0 });
    return { added: true };
  } catch (error) {
    wrapDbError('toggleCollectionItem', error);
  }
}

export async function createMediaServerRecord(input: {
  userId: string;
  name: string;
  serverType: ServerType;
  baseUrl: string;
  encryptedCredentials?: string | null;
  authIv?: string | null;
  authTag?: string | null;
  lastStatus?: ServerStatus;
  lastError?: string | null;
}) {
  try {
    const [created] = await db
      .insert(mediaServers)
      .values({
        userId: input.userId,
        name: input.name,
        serverType: input.serverType,
        baseUrl: input.baseUrl,
        encryptedCredentials: input.encryptedCredentials ?? null,
        authIv: input.authIv ?? null,
        authTag: input.authTag ?? null,
        lastStatus: input.lastStatus ?? 'untested',
        lastError: input.lastError ?? null,
      })
      .returning();
    return created;
  } catch (error) {
    wrapDbError('createMediaServerRecord', error);
  }
}

export async function getOwnedServerRecord(userId: string, serverId: string, isAdmin = false) {
  try {
    const whereClause = isAdmin
      ? eq(mediaServers.id, serverId)
      : and(eq(mediaServers.id, serverId), eq(mediaServers.userId, userId));
    const [row] = await db.select().from(mediaServers).where(whereClause).limit(1);
    return row ?? null;
  } catch (error) {
    wrapDbError('getOwnedServerRecord', error);
  }
}

export async function updateServerStatus(
  serverId: string,
  status: ServerStatus,
  lastError: string | null,
  libraryCount?: number,
) {
  try {
    const setValues: {
      lastStatus: ServerStatus;
      lastError: string | null;
      lastSyncAt: Date;
      updatedAt: Date;
      libraryCount?: number;
    } = {
      lastStatus: status,
      lastError,
      lastSyncAt: new Date(),
      updatedAt: new Date(),
    };
    if (typeof libraryCount === 'number') setValues.libraryCount = libraryCount;
    const [updated] = await db
      .update(mediaServers)
      .set(setValues)
      .where(eq(mediaServers.id, serverId))
      .returning();
    return updated ?? null;
  } catch (error) {
    wrapDbError('updateServerStatus', error);
  }
}

export async function deleteMediaServerRecord(userId: string, serverId: string) {
  try {
    const [deleted] = await db
      .delete(mediaServers)
      .where(and(eq(mediaServers.id, serverId), eq(mediaServers.userId, userId)))
      .returning();
    return deleted ?? null;
  } catch (error) {
    wrapDbError('deleteMediaServerRecord', error);
  }
}

export async function getExistingExternalIdsForServer(userId: string, serverId: string): Promise<Set<string>> {
  try {
    const rows = await db
      .select({ externalId: mediaItems.externalId })
      .from(mediaItems)
      .where(and(eq(mediaItems.userId, userId), eq(mediaItems.serverId, serverId)));
    const result = new Set<string>();
    for (const row of rows) {
      if (row.externalId) result.add(row.externalId);
    }
    return result;
  } catch (error) {
    wrapDbError('getExistingExternalIdsForServer', error);
  }
}

export async function countMediaItemsForServer(serverId: string): Promise<number> {
  try {
    const rows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(mediaItems)
      .where(eq(mediaItems.serverId, serverId));
    return rows[0]?.count ?? 0;
  } catch (error) {
    wrapDbError('countMediaItemsForServer', error);
  }
}

export async function listActiveYouTubeServers() {
  try {
    return await db
      .select()
      .from(mediaServers)
      .where(and(eq(mediaServers.serverType, 'youtube'), eq(mediaServers.isActive, true)));
  } catch (error) {
    wrapDbError('listActiveYouTubeServers', error);
  }
}

export async function createUploadJobRecord(input: {
  userId: string;
  mediaItemId?: string | null;
  filename: string;
  containerFormat: string;
  mimeType: string;
  fileSizeBytes: number;
  bytesUploaded: number;
  status: UploadStatus;
  errorMessage?: string | null;
}) {
  try {
    const [job] = await db
      .insert(uploadJobs)
      .values({
        userId: input.userId,
        mediaItemId: input.mediaItemId ?? null,
        filename: input.filename,
        containerFormat: input.containerFormat,
        mimeType: input.mimeType,
        fileSizeBytes: input.fileSizeBytes,
        bytesUploaded: input.bytesUploaded,
        status: input.status,
        errorMessage: input.errorMessage ?? null,
      })
      .returning();
    return job;
  } catch (error) {
    wrapDbError('createUploadJobRecord', error);
  }
}

export async function logStreamSession(input: {
  userId: string;
  mediaItemId?: string | null;
  episodeId?: string | null;
  serverId?: string | null;
  deviceLabel: string;
  playbackMode: PlaybackMode;
  bytesServed?: number;
}) {
  try {
    const [session] = await db
      .insert(streamSessions)
      .values({
        userId: input.userId,
        mediaItemId: input.mediaItemId ?? null,
        episodeId: input.episodeId ?? null,
        serverId: input.serverId ?? null,
        deviceLabel: input.deviceLabel,
        playbackMode: input.playbackMode,
        bytesServed: input.bytesServed ?? 0,
      })
      .returning();
    return session;
  } catch (error) {
    wrapDbError('logStreamSession', error);
  }
}

export async function logAudit(input: {
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  details?: Record<string, unknown>;
}) {
  try {
    await db.insert(auditLogs).values({
      actorUserId: input.actorUserId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId ?? null,
      details: input.details ?? {},
    });
  } catch (error) {
    console.error('Audit log insert failed:', error);
  }
}

export async function updateUserProfileRecord(
  userId: string,
  updates: { displayName?: string; preferences?: UserPreferences },
) {
  try {
    const setValues: { displayName?: string; preferences?: UserPreferences; updatedAt: Date } = {
      updatedAt: new Date(),
    };
    if (updates.displayName) setValues.displayName = updates.displayName;
    if (updates.preferences) {
      const [current] = await db
        .select({ preferences: users.preferences })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      setValues.preferences = {
        ...updates.preferences,
        seededAnimeKidsTemplates: current?.preferences?.seededAnimeKidsTemplates ?? true,
        seededPodcastTemplates: current?.preferences?.seededPodcastTemplates ?? true,
        seededClipTemplates: current?.preferences?.seededClipTemplates ?? true,
      };
    }
    const [updated] = await db.update(users).set(setValues).where(eq(users.id, userId)).returning();
    return updated ?? null;
  } catch (error) {
    wrapDbError('updateUserProfileRecord', error);
  }
}

export async function updateUserRoleByAdmin(targetUserId: string, role: UserRole) {
  try {
    const [updated] = await db
      .update(users)
      .set({ role, updatedAt: new Date() })
      .where(eq(users.id, targetUserId))
      .returning();
    return updated ?? null;
  } catch (error) {
    wrapDbError('updateUserRoleByAdmin', error);
  }
}

export async function getAdminOverview() {
  try {
    const [allUsers, allItems, allServers, allUploads, allSessions, allLogs] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      db.select().from(mediaItems).orderBy(desc(mediaItems.createdAt)),
      db.select().from(mediaServers).orderBy(desc(mediaServers.createdAt)),
      db.select().from(uploadJobs).orderBy(desc(uploadJobs.createdAt)).limit(50),
      db.select().from(streamSessions).orderBy(desc(streamSessions.startedAt)).limit(50),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(50),
    ]);

    const userEmailMap = new Map(allUsers.map((u) => [u.id, u.email]));
    const itemTitleMap = new Map(allItems.map((i) => [i.id, i.title]));
    const serverTypeMap = new Map(allServers.map((s) => [s.id, s.serverType]));

    const storageByTypeMap = new Map<string, { bytes: number; count: number }>();
    let totalStorageBytes = 0;

    for (const item of allItems) {
      const size = Number(item.fileSizeBytes ?? 0);
      totalStorageBytes += size;
      const typeKey = (item.serverId ? serverTypeMap.get(item.serverId) : null) ?? item.metadataSource ?? 'manual';
      const entry = storageByTypeMap.get(typeKey) ?? { bytes: 0, count: 0 };
      entry.bytes += size;
      entry.count += 1;
      storageByTypeMap.set(typeKey, entry);
    }

    return {
      totals: {
        users: allUsers.length,
        mediaItems: allItems.length,
        movies: allItems.filter((i) => i.mediaType === 'movie').length,
        series: allItems.filter((i) => i.mediaType === 'series').length,
        personalVideos: allItems.filter((i) => i.mediaType === 'personal').length,
        servers: allServers.length,
        connectedServers: allServers.filter((s) => s.lastStatus === 'connected').length,
        storageBytes: totalStorageBytes,
        streamSessions: allSessions.length,
        uploads: allUploads.length,
      },
      users: allUsers.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.displayName,
        role: u.role,
        mediaCount: allItems.filter((i) => i.userId === u.id).length,
        serverCount: allServers.filter((s) => s.userId === u.id).length,
        createdAt: u.createdAt.toISOString(),
      })),
      servers: allServers.map((s) => ({
        id: s.id,
        name: s.name,
        ownerEmail: userEmailMap.get(s.userId) ?? 'unknown',
        serverType: s.serverType,
        baseUrl: s.baseUrl,
        lastStatus: s.lastStatus,
        lastSyncAt: s.lastSyncAt ? s.lastSyncAt.toISOString() : null,
        libraryCount: s.libraryCount,
      })),
      uploads: allUploads.map((u) => ({
        id: u.id,
        filename: u.filename,
        ownerEmail: userEmailMap.get(u.userId) ?? 'unknown',
        containerFormat: u.containerFormat,
        fileSizeBytes: u.fileSizeBytes,
        status: u.status,
        createdAt: u.createdAt.toISOString(),
      })),
      recentStreams: allSessions.map((s) => ({
        id: s.id,
        userEmail: userEmailMap.get(s.userId) ?? 'unknown',
        mediaTitle: s.mediaItemId ? itemTitleMap.get(s.mediaItemId) ?? 'Deleted title' : 'Episode stream',
        deviceLabel: s.deviceLabel,
        playbackMode: s.playbackMode,
        startedAt: s.startedAt.toISOString(),
        bytesServed: s.bytesServed,
      })),
      storageByType: [...storageByTypeMap.entries()].map(([type, stats]) => ({
        type,
        bytes: stats.bytes,
        count: stats.count,
      })),
      auditLogs: allLogs.map((l) => ({
        id: l.id,
        actorEmail: l.actorUserId ? userEmailMap.get(l.actorUserId) ?? null : null,
        action: l.action,
        targetType: l.targetType,
        details: l.details,
        createdAt: l.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    wrapDbError('getAdminOverview', error);
  }
}

export async function upsertSubtitleTrackRecord(input: {
  mediaItemId: string;
  episodeId?: string | null;
  language: string;
  label: string;
  format: string;
  trackRef: string;
  isDefault?: boolean;
}) {
  try {
    const epCondition = input.episodeId
      ? eq(mediaTracks.episodeId, input.episodeId)
      : isNull(mediaTracks.episodeId);

    const existing = await db
      .select()
      .from(mediaTracks)
      .where(
        and(
          eq(mediaTracks.mediaItemId, input.mediaItemId),
          epCondition,
          eq(mediaTracks.trackType, 'subtitle'),
          eq(mediaTracks.language, input.language),
        ),
      );

    if (input.isDefault) {
      await db
        .update(mediaTracks)
        .set({ isDefault: false })
        .where(
          and(
            eq(mediaTracks.mediaItemId, input.mediaItemId),
            epCondition,
            eq(mediaTracks.trackType, 'subtitle'),
          ),
        );
    }

    const previousRef = existing[0]?.trackRef ?? null;

    if (existing[0]) {
      const [updated] = await db
        .update(mediaTracks)
        .set({
          label: input.label,
          format: input.format,
          trackRef: input.trackRef,
          isDefault: Boolean(input.isDefault),
        })
        .where(eq(mediaTracks.id, existing[0].id))
        .returning();
      return { track: updated!, previousRef };
    }

    const [created] = await db
      .insert(mediaTracks)
      .values({
        mediaItemId: input.mediaItemId,
        episodeId: input.episodeId ?? null,
        trackType: 'subtitle',
        language: input.language,
        label: input.label,
        format: input.format,
        trackRef: input.trackRef,
        isDefault: Boolean(input.isDefault),
      })
      .returning();
    return { track: created!, previousRef: null };
  } catch (error) {
    wrapDbError('upsertSubtitleTrackRecord', error);
  }
}

export async function deleteSubtitleTrackRecord(mediaItemId: string, trackId: string) {
  try {
    const [deleted] = await db
      .delete(mediaTracks)
      .where(
        and(
          eq(mediaTracks.id, trackId),
          eq(mediaTracks.mediaItemId, mediaItemId),
          eq(mediaTracks.trackType, 'subtitle'),
        ),
      )
      .returning();
    return deleted ?? null;
  } catch (error) {
    wrapDbError('deleteSubtitleTrackRecord', error);
  }
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

function buildUserHandle(displayName: string): string {
  const slug = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 26);
  return `@${slug || 'moguuser'}`;
}

async function hydrateMediaItemsForViewer(
  rawItems: Array<typeof mediaItems.$inferSelect>,
  viewerUserId?: string | null,
  isAdmin = false,
) {
  if (rawItems.length === 0) return [];
  const itemIdsList = rawItems.map((i) => i.id);
  const ownerIdsList = [...new Set(rawItems.map((i) => i.userId))];

  const [seasonRows, episodeRows, trackRows, ownerRows, favRows, progressRows] = await Promise.all([
    db.select().from(seasons).where(inArray(seasons.seriesId, itemIdsList)).orderBy(seasons.seasonNumber),
    db.select().from(episodes).where(inArray(episodes.seriesId, itemIdsList)).orderBy(episodes.episodeNumber),
    db.select().from(mediaTracks).where(inArray(mediaTracks.mediaItemId, itemIdsList)),
    db.select({ id: users.id, displayName: users.displayName }).from(users).where(inArray(users.id, ownerIdsList)),
    viewerUserId
      ? db.select().from(favorites).where(and(eq(favorites.userId, viewerUserId), inArray(favorites.mediaItemId, itemIdsList)))
      : Promise.resolve([]),
    viewerUserId
      ? db
          .select()
          .from(watchProgress)
          .where(eq(watchProgress.userId, viewerUserId))
          .orderBy(desc(watchProgress.lastWatchedAt))
      : Promise.resolve([]),
  ]);

  const ownerNameMap = new Map(ownerRows.map((u) => [u.id, u.displayName]));
  const favSet = new Set(favRows.map((f) => f.mediaItemId));
  const progressByItem = new Map<string, (typeof progressRows)[number]>();
  const progressByEp = new Map<string, (typeof progressRows)[number]>();
  for (const p of progressRows) {
    if (p.episodeId) {
      if (!progressByEp.has(p.episodeId)) progressByEp.set(p.episodeId, p);
    } else if (p.mediaItemId) {
      if (!progressByItem.has(p.mediaItemId)) progressByItem.set(p.mediaItemId, p);
    }
  }

  return rawItems.map((item) => {
    const isOwner = Boolean(viewerUserId && item.userId === viewerUserId);
    const prog = progressByItem.get(item.id);
    const itemSeasons = seasonRows
      .filter((s) => s.seriesId === item.id)
      .map((s) => ({
        id: s.id,
        seriesId: s.seriesId,
        seasonNumber: s.seasonNumber,
        title: s.title,
        overview: s.overview,
        posterUrl: s.posterUrl,
        releaseYear: s.releaseYear,
        episodes: episodeRows
          .filter((e) => e.seasonId === s.id)
          .map((e) => {
            const epProg = progressByEp.get(e.id);
            return {
              id: e.id,
              seasonId: e.seasonId,
              seriesId: e.seriesId,
              episodeNumber: e.episodeNumber,
              title: e.title,
              overview: e.overview,
              runtimeMinutes: e.runtimeMinutes,
              stillUrl: e.stillUrl,
              resolution: e.resolution,
              videoCodec: e.videoCodec,
              containerFormat: e.containerFormat,
              fileSizeBytes: e.fileSizeBytes,
              storageKey: isOwner || isAdmin ? e.storageKey : null,
              airDate: e.airDate,
              progress: epProg
                ? {
                    id: epProg.id,
                    mediaItemId: epProg.mediaItemId,
                    episodeId: epProg.episodeId,
                    positionSeconds: epProg.positionSeconds,
                    durationSeconds: epProg.durationSeconds,
                    percentComplete: Number(epProg.percentComplete),
                    completed: epProg.completed,
                    lastWatchedAt: epProg.lastWatchedAt.toISOString(),
                  }
                : null,
            };
          }),
      }));

    return {
      id: item.id,
      userId: item.userId,
      serverId: null,
      serverName: isOwner ? 'My Library' : 'Shared Library',
      serverType: null,
      externalId: null,
      mediaType: item.mediaType,
      title: item.title,
      originalTitle: item.originalTitle,
      overview: item.overview,
      releaseYear: item.releaseYear,
      runtimeMinutes: item.runtimeMinutes,
      rating: item.rating,
      contentRating: item.contentRating,
      genres: item.genres,
      language: item.language,
      posterUrl: item.posterUrl,
      backdropUrl: item.backdropUrl,
      trailerUrl: item.trailerUrl,
      resolution: item.resolution,
      videoCodec: item.videoCodec,
      audioCodec: item.audioCodec,
      containerFormat: item.containerFormat,
      fileSizeBytes: item.fileSizeBytes,
      storageKey: isOwner || isAdmin ? item.storageKey : null,
      isFeatured: item.isFeatured,
      isPublic: Boolean(item.isPublic),
      canEdit: isOwner || isAdmin,
      ownerName: isOwner ? 'You' : ownerNameMap.get(item.userId) ?? 'Community Member',
      metadataSource: item.metadataSource,
      isFavorite: favSet.has(item.id),
      hasPlayableSource: Boolean(item.storageKey && item.storageKey.trim().length > 0),
      progress: prog
        ? {
            id: prog.id,
            mediaItemId: prog.mediaItemId,
            episodeId: prog.episodeId,
            positionSeconds: prog.positionSeconds,
            durationSeconds: prog.durationSeconds,
            percentComplete: Number(prog.percentComplete),
            completed: prog.completed,
            lastWatchedAt: prog.lastWatchedAt.toISOString(),
          }
        : null,
      seasons: itemSeasons,
      tracks: trackRows.filter((t) => t.mediaItemId === item.id),
      createdAt: item.createdAt.toISOString(),
    };
  });
}

async function hydrateUserSummaries(
  targetUsers: Array<{ id: string; displayName: string; avatarUrl: string | null }>,
  viewerUserId?: string | null,
) {
  if (targetUsers.length === 0) return [];
  const userIds = targetUsers.map((u) => u.id);

  const [userPublicItems, followerRows, followingRows] = await Promise.all([
    db
      .select({
        userId: mediaItems.userId,
        mediaType: mediaItems.mediaType,
        posterUrl: mediaItems.posterUrl,
        backdropUrl: mediaItems.backdropUrl,
        isPublic: mediaItems.isPublic,
      })
      .from(mediaItems)
      .where(
        and(
          inArray(mediaItems.userId, userIds),
          viewerUserId
            ? or(eq(mediaItems.isPublic, true), eq(mediaItems.userId, viewerUserId))
            : eq(mediaItems.isPublic, true),
        ),
      )
      .orderBy(desc(mediaItems.createdAt)),
    db
      .select({ followerId: userFollows.followerId, followingId: userFollows.followingId })
      .from(userFollows)
      .where(inArray(userFollows.followingId, userIds)),
    db
      .select({ followerId: userFollows.followerId, followingId: userFollows.followingId })
      .from(userFollows)
      .where(inArray(userFollows.followerId, userIds)),
  ]);

  const followerCounts = new Map<string, number>();
  const viewerFollowingSet = new Set<string>();
  for (const row of followerRows) {
    followerCounts.set(row.followingId, (followerCounts.get(row.followingId) ?? 0) + 1);
    if (viewerUserId && row.followerId === viewerUserId) {
      viewerFollowingSet.add(row.followingId);
    }
  }

  const followingCounts = new Map<string, number>();
  for (const row of followingRows) {
    followingCounts.set(row.followerId, (followingCounts.get(row.followerId) ?? 0) + 1);
  }

  return targetUsers.map((u) => {
    const isSelf = Boolean(viewerUserId && u.id === viewerUserId);
    const visibleForUser = userPublicItems.filter(
      (i) => i.userId === u.id && (i.isPublic || isSelf),
    );
    const publicOnlyCount = userPublicItems.filter((i) => i.userId === u.id && i.isPublic).length;
    const previewPosters = visibleForUser
      .map((i) => i.posterUrl || i.backdropUrl)
      .filter((src): src is string => Boolean(src))
      .slice(0, 3);
    return {
      id: u.id,
      displayName: u.displayName,
      handle: buildUserHandle(u.displayName),
      avatarUrl: u.avatarUrl,
      publicCount: isSelf ? visibleForUser.length : publicOnlyCount,
      clipCount: visibleForUser.filter((i) => i.mediaType === 'clip').length,
      movieCount: visibleForUser.filter((i) => i.mediaType === 'movie').length,
      podcastCount: visibleForUser.filter((i) => i.mediaType === 'podcast').length,
      followerCount: followerCounts.get(u.id) ?? 0,
      followingCount: followingCounts.get(u.id) ?? 0,
      isFollowing: viewerFollowingSet.has(u.id),
      previewPosters,
      isSelf,
    };
  });
}

export async function searchUsersAndMedia(input: {
  query: string;
  viewerUserId?: string | null;
  isAdmin?: boolean;
  mediaType?: MediaType | 'all';
}) {
  try {
    const rawQ = input.query.trim();
    const cleanedUserQ = rawQ.replace(/^@+/, '').trim();
    const handleNeedle = cleanedUserQ.toLowerCase().replace(/[^a-z0-9]+/g, '');

    const userWhere = cleanedUserQ
      ? handleNeedle
        ? or(
            ilike(users.displayName, `%${escapeLikePattern(cleanedUserQ)}%`),
            ilike(
              sql`regexp_replace(lower(${users.displayName}), '[^a-z0-9]+', '', 'g')`,
              `%${escapeLikePattern(handleNeedle)}%`,
            ),
          )
        : ilike(users.displayName, `%${escapeLikePattern(cleanedUserQ)}%`)
      : undefined;

    const matchedUsers = await db
      .select({
        id: users.id,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(userWhere)
      .orderBy(desc(users.createdAt))
      .limit(24);

    const userIds = matchedUsers.map((u) => u.id);
    const hydratedSummaries = await hydrateUserSummaries(matchedUsers, input.viewerUserId);
    const userSummaries = [...hydratedSummaries].sort(
      (a, b) => b.followerCount + b.publicCount - (a.followerCount + a.publicCount),
    );

    const visibilityCond = input.viewerUserId
      ? or(eq(mediaItems.isPublic, true), eq(mediaItems.userId, input.viewerUserId))
      : eq(mediaItems.isPublic, true);

    const typeCond =
      input.mediaType && input.mediaType !== 'all'
        ? eq(mediaItems.mediaType, input.mediaType)
        : undefined;

    const textPattern = rawQ ? `%${escapeLikePattern(rawQ)}%` : null;
    const textCond = textPattern
      ? userIds.length > 0
        ? or(
            ilike(mediaItems.title, textPattern),
            ilike(mediaItems.overview, textPattern),
            ilike(sql`array_to_string(${mediaItems.genres}, ' ')`, textPattern),
            inArray(mediaItems.userId, userIds),
          )
        : or(
            ilike(mediaItems.title, textPattern),
            ilike(mediaItems.overview, textPattern),
            ilike(sql`array_to_string(${mediaItems.genres}, ' ')`, textPattern),
          )
      : undefined;

    const mediaFilters = [visibilityCond, typeCond, textCond].filter(
      (c): c is NonNullable<typeof c> => Boolean(c),
    );

    const matchedMedia = await db
      .select()
      .from(mediaItems)
      .where(and(...mediaFilters))
      .orderBy(desc(mediaItems.createdAt))
      .limit(40);

    const hydratedItems = await hydrateMediaItemsForViewer(
      matchedMedia,
      input.viewerUserId,
      Boolean(input.isAdmin),
    );

    return {
      users: userSummaries,
      items: hydratedItems,
    };
  } catch (error) {
    wrapDbError('searchUsersAndMedia', error);
  }
}

export async function getPublicUserProfile(input: {
  targetUserId: string;
  viewerUserId?: string | null;
  isAdmin?: boolean;
}) {
  try {
    const [target] = await db
      .select({
        id: users.id,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.id, input.targetUserId))
      .limit(1);

    if (!target) return null;

    const isSelf = Boolean(input.viewerUserId && target.id === input.viewerUserId);
    const [rawItems, summaries] = await Promise.all([
      db
        .select()
        .from(mediaItems)
        .where(
          isSelf
            ? eq(mediaItems.userId, target.id)
            : and(eq(mediaItems.userId, target.id), eq(mediaItems.isPublic, true)),
        )
        .orderBy(desc(mediaItems.createdAt)),
      hydrateUserSummaries([target], input.viewerUserId),
    ]);

    const hydrated = await hydrateMediaItemsForViewer(
      rawItems,
      input.viewerUserId,
      Boolean(input.isAdmin),
    );

    const baseSummary = summaries[0]!;
    return {
      user: {
        ...baseSummary,
        joinedAt: target.createdAt.toISOString(),
      },
      items: hydrated,
    };
  } catch (error) {
    wrapDbError('getPublicUserProfile', error);
  }
}

export async function toggleUserFollow(followerId: string, targetUserId: string) {
  try {
    if (followerId === targetUserId) {
      return { error: 'You cannot follow yourself.' as const };
    }
    const [targetUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1);
    if (!targetUser) {
      return { notFound: true as const };
    }

    const existing = await db
      .select()
      .from(userFollows)
      .where(
        and(eq(userFollows.followerId, followerId), eq(userFollows.followingId, targetUserId)),
      )
      .limit(1);

    let isFollowing: boolean;
    if (existing[0]) {
      await db.delete(userFollows).where(eq(userFollows.id, existing[0].id));
      isFollowing = false;
    } else {
      await db.insert(userFollows).values({ followerId, followingId: targetUserId });
      isFollowing = true;
    }

    const [followersOfTarget, followingOfTarget] = await Promise.all([
      db.select({ id: userFollows.id }).from(userFollows).where(eq(userFollows.followingId, targetUserId)),
      db.select({ id: userFollows.id }).from(userFollows).where(eq(userFollows.followerId, targetUserId)),
    ]);

    return {
      isFollowing,
      followerCount: followersOfTarget.length,
      followingCount: followingOfTarget.length,
    };
  } catch (error) {
    wrapDbError('toggleUserFollow', error);
  }
}

export async function getFollowList(input: {
  targetUserId: string;
  kind: 'followers' | 'following';
  viewerUserId?: string | null;
}) {
  try {
    const rows =
      input.kind === 'followers'
        ? await db
            .select({ userId: userFollows.followerId })
            .from(userFollows)
            .where(eq(userFollows.followingId, input.targetUserId))
            .orderBy(desc(userFollows.createdAt))
        : await db
            .select({ userId: userFollows.followingId })
            .from(userFollows)
            .where(eq(userFollows.followerId, input.targetUserId))
            .orderBy(desc(userFollows.createdAt));

    const ids = rows.map((r) => r.userId);
    if (ids.length === 0) return [];

    const userRows = await db
      .select({ id: users.id, displayName: users.displayName, avatarUrl: users.avatarUrl })
      .from(users)
      .where(inArray(users.id, ids));

    const summaries = await hydrateUserSummaries(userRows, input.viewerUserId);
    const byId = new Map(summaries.map((s) => [s.id, s]));
    return ids.map((id) => byId.get(id)).filter((s): s is NonNullable<typeof s> => Boolean(s));
  } catch (error) {
    wrapDbError('getFollowList', error);
  }
}

export async function listUserConversations(userId: string) {
  try {
    const allMsgs = await db
      .select()
      .from(directMessages)
      .where(or(eq(directMessages.senderId, userId), eq(directMessages.recipientId, userId)))
      .orderBy(desc(directMessages.createdAt))
      .limit(500);

    const partnerIds: string[] = [];
    const seenPartners = new Set<string>();
    const lastMsgByPartner = new Map<string, typeof directMessages.$inferSelect>();
    const unreadByPartner = new Map<string, number>();

    for (const msg of allMsgs) {
      const partnerId = msg.senderId === userId ? msg.recipientId : msg.senderId;
      if (!seenPartners.has(partnerId)) {
        seenPartners.add(partnerId);
        partnerIds.push(partnerId);
        lastMsgByPartner.set(partnerId, msg);
      }
      if (msg.recipientId === userId && !msg.readAt) {
        unreadByPartner.set(partnerId, (unreadByPartner.get(partnerId) ?? 0) + 1);
      }
    }

    if (partnerIds.length === 0) {
      return { threads: [], unreadTotal: 0 };
    }

    const partnerRows = await db
      .select({ id: users.id, displayName: users.displayName, avatarUrl: users.avatarUrl })
      .from(users)
      .where(inArray(users.id, partnerIds));

    const hydratedPartners = await hydrateUserSummaries(partnerRows, userId);
    const partnerMap = new Map(hydratedPartners.map((p) => [p.id, p]));

    let unreadTotal = 0;
    const threads = partnerIds
      .map((pid) => {
        const partner = partnerMap.get(pid);
        const last = lastMsgByPartner.get(pid);
        if (!partner || !last) return null;
        const unreadCount = unreadByPartner.get(pid) ?? 0;
        unreadTotal += unreadCount;
        return {
          partner,
          lastMessage: {
            id: last.id,
            senderId: last.senderId,
            recipientId: last.recipientId,
            body: last.body,
            readAt: last.readAt ? last.readAt.toISOString() : null,
            createdAt: last.createdAt.toISOString(),
          },
          unreadCount,
        };
      })
      .filter((t): t is NonNullable<typeof t> => Boolean(t));

    return { threads, unreadTotal };
  } catch (error) {
    wrapDbError('listUserConversations', error);
  }
}

export async function getConversationMessages(userId: string, partnerId: string) {
  try {
    const [partnerRow] = await db
      .select({ id: users.id, displayName: users.displayName, avatarUrl: users.avatarUrl })
      .from(users)
      .where(eq(users.id, partnerId))
      .limit(1);

    if (!partnerRow) return null;

    await db
      .update(directMessages)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(directMessages.senderId, partnerId),
          eq(directMessages.recipientId, userId),
          isNull(directMessages.readAt),
        ),
      );

    const [msgs, summaries] = await Promise.all([
      db
        .select()
        .from(directMessages)
        .where(
          or(
            and(eq(directMessages.senderId, userId), eq(directMessages.recipientId, partnerId)),
            and(eq(directMessages.senderId, partnerId), eq(directMessages.recipientId, userId)),
          ),
        )
        .orderBy(asc(directMessages.createdAt))
        .limit(200),
      hydrateUserSummaries([partnerRow], userId),
    ]);

    return {
      partner: summaries[0]!,
      messages: msgs.map((m) => ({
        id: m.id,
        senderId: m.senderId,
        recipientId: m.recipientId,
        body: m.body,
        readAt: m.readAt ? m.readAt.toISOString() : null,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    wrapDbError('getConversationMessages', error);
  }
}

export async function markConversationRead(userId: string, partnerId: string) {
  try {
    await db
      .update(directMessages)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(directMessages.senderId, partnerId),
          eq(directMessages.recipientId, userId),
          isNull(directMessages.readAt),
        ),
      );
  } catch (error) {
    wrapDbError('markConversationRead', error);
  }
}

export async function sendDirectMessage(senderId: string, recipientId: string, body: string) {
  try {
    if (senderId === recipientId) {
      return { error: 'You cannot send a private message to yourself.' as const };
    }
    const [recipient] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, recipientId))
      .limit(1);
    if (!recipient) {
      return { notFound: true as const };
    }

    const [created] = await db
      .insert(directMessages)
      .values({
        senderId,
        recipientId,
        body,
      })
      .returning();

    return {
      message: {
        id: created.id,
        senderId: created.senderId,
        recipientId: created.recipientId,
        body: created.body,
        readAt: created.readAt ? created.readAt.toISOString() : null,
        createdAt: created.createdAt.toISOString(),
      },
    };
  } catch (error) {
    wrapDbError('sendDirectMessage', error);
  }
}

