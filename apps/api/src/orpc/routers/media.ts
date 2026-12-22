import { ORPCError } from '@orpc/server';

import { Prisma } from '@krak/prisma';

import { extractHashtags, addHashtagIfNeeded } from '../../helpers/hashtags';
import { getSpotBoundsWhere } from '../../helpers/map-bounds';
import { processMediaFile } from '../../helpers/media-upload';
import { recomputeMediasStat } from '../../helpers/stats';
import { logMediaChange } from '../../lib/logging';
import { os, authed, loadProfile, loadSpot, verified } from '../base';
import { formatPrismaMedia, formatPrismaClip } from '../formatters';

// ============================================================================
// Shared Prisma include for media relations
// ============================================================================

const addedByInclude = { include: { user: { select: { username: true } } } } as const;

const mediaInclude = {
    addedBy: addedByInclude,
    spot: { include: { addedBy: addedByInclude } },
} as const;

const clipInclude = {
    addedBy: addedByInclude,
} as const;

// ============================================================================
// Procedure implementations
// ============================================================================

/** Get a single media by ID */
export const getById = os.media.getById.handler(async ({ context, input }) => {
    const media = await context.prisma.media.findUnique({
        where: { id: input.id },
        include: mediaInclude,
    });

    if (!media) {
        throw new ORPCError('NOT_FOUND', { message: 'Media not found' });
    }

    return formatPrismaMedia(media);
});

/** Cursor-paginated medias for a spot (used by infinite scroll) */
export const listBySpot = os.media.listBySpot.handler(async ({ context, input }) => {
    const medias = await context.prisma.media.findMany({
        where: {
            spotId: input.spotId,
            createdAt: { lt: input.cursor ?? new Date() },
            OR: [{ image: { not: Prisma.AnyNull } }, { video: { not: Prisma.AnyNull } }],
            AND: [
                { OR: [{ releaseDate: null }, { releaseDate: { lt: new Date() } }] },
                ...(input.hashtag ? [{ hashtags: { has: addHashtagIfNeeded(input.hashtag) } }] : []),
                ...(input.excludeHashtag
                    ? [{ NOT: { hashtags: { has: addHashtagIfNeeded(input.excludeHashtag) } } }]
                    : []),
            ],
        },
        orderBy: { createdAt: 'desc' },
        take: input.limit,
        include: mediaInclude,
    });

    return medias.map(formatPrismaMedia);
});

/** Get the previous and next media around a given media for a spot (carousel navigation) */
export const getSpotMediasAround = os.media.getSpotMediasAround.handler(async ({ context, input }) => {
    const hashtagFilter = [
        ...(input.hashtag ? [{ hashtags: { has: addHashtagIfNeeded(input.hashtag) } }] : []),
        ...(input.excludeHashtag ? [{ NOT: { hashtags: { has: addHashtagIfNeeded(input.excludeHashtag) } } }] : []),
    ];

    const [prevMedias, nextMedias] = await Promise.all([
        context.prisma.media.findMany({
            where: {
                spotId: input.spotId,
                createdAt: { gt: input.mediaCreatedAt },
                AND: hashtagFilter,
            },
            orderBy: { createdAt: 'asc' },
            take: 1,
            include: mediaInclude,
        }),
        context.prisma.media.findMany({
            where: {
                spotId: input.spotId,
                createdAt: { lt: input.mediaCreatedAt },
                AND: hashtagFilter,
            },
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: mediaInclude,
        }),
    ]);

    return {
        prevMedia: prevMedias.length > 0 ? formatPrismaMedia(prevMedias[0]!) : undefined,
        nextMedia: nextMedias.length > 0 ? formatPrismaMedia(nextMedias[0]!) : undefined,
    };
});

/** General media listing with optional hashtag filter (cursor-paginated) */
export const list = os.media.list.handler(async ({ context, input }) => {
    const cursorFilter = input.cursor
        ? input.cursorId
            ? {
                  OR: [{ createdAt: { lt: input.cursor } }, { createdAt: input.cursor, id: { lt: input.cursorId } }],
              }
            : { createdAt: { lt: input.cursor } }
        : { createdAt: { lt: new Date() } };

    const medias = await context.prisma.media.findMany({
        where: {
            OR: [{ image: { not: Prisma.AnyNull } }, { video: { not: Prisma.AnyNull } }],
            AND: [
                cursorFilter,
                { OR: [{ releaseDate: null }, { releaseDate: { lt: new Date() } }] },
                ...(input.hashtag ? [{ hashtags: { has: addHashtagIfNeeded(input.hashtag) } }] : []),
                ...(input.bounds ? [{ spot: { is: getSpotBoundsWhere(input.bounds) } }] : []),
            ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: input.limit,
        include: mediaInclude,
    });

    return medias.map(formatPrismaMedia);
});

/** Get the previous and next media around a given media for a hashtag (carousel navigation) */
export const getHashtagMediasAround = os.media.getHashtagMediasAround.handler(async ({ context, input }) => {
    const hashtag = addHashtagIfNeeded(input.hashtag);
    const [prevMedias, nextMedias] = await Promise.all([
        context.prisma.media.findMany({
            where: {
                hashtags: { has: hashtag },
                createdAt: { gt: input.mediaCreatedAt },
            },
            orderBy: { createdAt: 'asc' },
            take: 1,
            include: mediaInclude,
        }),
        context.prisma.media.findMany({
            where: {
                hashtags: { has: hashtag },
                createdAt: { lt: input.mediaCreatedAt },
            },
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: mediaInclude,
        }),
    ]);

    return {
        prevMedia: prevMedias.length > 0 ? formatPrismaMedia(prevMedias[0]!) : undefined,
        nextMedia: nextMedias.length > 0 ? formatPrismaMedia(nextMedias[0]!) : undefined,
    };
});

/** Cursor-paginated clips for a spot (used by infinite scroll) */
export const listClipsBySpot = os.media.listClipsBySpot.handler(async ({ context, input }) => {
    const clips = await context.prisma.clip.findMany({
        where: {
            spotId: input.spotId,
            createdAt: { lt: input.cursor ?? new Date() },
        },
        orderBy: { createdAt: 'desc' },
        take: input.limit,
        include: clipInclude,
    });

    return clips.map(formatPrismaClip);
});

// ============================================================================
// Helpers
// ============================================================================

// ============================================================================
// Mutations
// ============================================================================

/** Upload a media file to a spot (single-step: upload to Cloudinary + create DB record + recompute stats) */
export const uploadToSpot = os.media.uploadToSpot
    .use(authed)
    .use(verified)
    .use(loadProfile)
    .use(loadSpot)
    .handler(async ({ context, input }) => {
        const { profile, spot } = context;

        // 1. Process and upload the file
        const { mediaId, mediaType, imageField, videoField } = await processMediaFile(input.file).catch((err) => {
            throw new ORPCError('BAD_REQUEST', { message: err instanceof Error ? err.message : 'Upload failed' });
        });

        // 2. Extract hashtags from caption
        const hashtags = extractHashtags(input.caption);

        // 3. Create the media record and recompute stats atomically
        const media = await context.prisma.$transaction(async (tx) => {
            const created = await tx.media.create({
                data: {
                    ...(mediaId != null ? { id: mediaId } : {}),
                    type: mediaType,
                    caption: input.caption,
                    image: imageField,
                    video: videoField ?? undefined,
                    hashtags,
                    spotId: spot.id,
                    addedById: profile.id,
                },
                include: mediaInclude,
            });

            await recomputeMediasStat(tx, { spotId: spot.id, profileId: profile.id });

            return created;
        });

        logMediaChange(context.log, 'created', media);
        return formatPrismaMedia(media);
    });
