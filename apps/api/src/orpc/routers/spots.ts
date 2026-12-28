import { ORPCError } from '@orpc/server';

import { Prisma, type ClipProvider, type SpotType, type SpotStatus, type Obstacle } from '@krak/prisma';
import { type SpotGeoJSON, Status, Types } from '@krak/types';

import { env } from '../../env';
import { reverseGeocode } from '../../helpers/geocoding';
import { addHashtagIfNeeded } from '../../helpers/hashtags';
import { getSpotBoundsWhere } from '../../helpers/map-bounds';
import { spotIndex } from '../../helpers/meilisearch';
import { buildStat } from '../../helpers/stats';
import { getVideoInformation } from '../../helpers/videos';
import { errorFields } from '../../lib/logging';
import { traceIndexWrite } from '../../lib/tracing';
import { os, authed, loadProfile, loadSpot, verified } from '../base';
import { type SpotWithAddedBy, formatPrismaSpot, formatPrismaMedia, formatPrismaClip, formatStat } from '../formatters';

export { listInBounds } from './spots.list-in-bounds';

// ============================================================================
// Shared Prisma include for addedBy with user relation
// ============================================================================

const addedByInclude = { addedBy: { include: { user: { select: { username: true } } } } } as const;

// ============================================================================
// GeoJSON helper
// ============================================================================

function spotsToGeoJSON(spots: SpotWithAddedBy[]): SpotGeoJSON[] {
    return spots.map((spot) => {
        const status = spot.status.toLowerCase() as Status;
        const type = spot.type.toLowerCase() as Types;
        return {
            type: 'Feature',
            geometry: {
                type: 'Point',
                coordinates: [spot.longitude, spot.latitude],
            },
            properties: {
                id: spot.id,
                name: spot.name,
                type: status === Status.Active ? type : status,
                indoor: spot.indoor,
                tags: spot.tags,
                mediasStat: formatStat(spot.mediasStat),
            },
        } satisfies SpotGeoJSON;
    });
}

// ============================================================================
// Procedure implementations
// ============================================================================

export const createSpot = os.spots.create
    .use(authed)
    .use(verified)
    .use(loadProfile)
    .handler(async ({ context, input }) => {
        const { profile } = context;

        // Reverse-geocode coordinates into a street address
        let location: {
            streetNumber: string | null;
            streetName: string | null;
            city: string | null;
            country: string | null;
        } = {
            streetNumber: null,
            streetName: null,
            city: null,
            country: null,
        };

        try {
            const geocoded = await reverseGeocode(input.latitude, input.longitude, env.GOOGLE_KEY);
            if (geocoded) {
                location = geocoded;
            } else {
                context.log.warn({ 'error.code': 'ZERO_RESULTS' }, 'Reverse geocoding returned no address');
            }
        } catch (error) {
            context.log.error(errorFields(error), 'Reverse geocoding failed');
        }

        // Map lowercase obstacle values to Prisma UPPERCASE enum
        const obstacles = (input.obstacles ?? []).map((o) => o.toUpperCase() as Obstacle);

        // Create spot + auto-follow in a single transaction
        const spot = await context.prisma.$transaction(async (tx) => {
            const created = await tx.spot.create({
                data: {
                    name: input.name,
                    latitude: input.latitude,
                    longitude: input.longitude,
                    type: input.type.toUpperCase() as SpotType,
                    status: input.status ? (input.status.toUpperCase() as SpotStatus) : 'ACTIVE',
                    indoor: input.indoor,
                    description: input.description,
                    phone: input.phone,
                    website: input.website,
                    instagram: input.instagram,
                    snapchat: input.snapchat,
                    facebook: input.facebook,
                    tags: input.tags ?? [],
                    obstacles,
                    streetName: location.streetName,
                    streetNumber: location.streetNumber,
                    city: location.city,
                    country: location.country,
                    addedById: profile.id,
                },
                include: addedByInclude,
            });

            // Auto-follow: creator follows the new spot
            await tx.profileSpotFollow.create({
                data: {
                    profileId: profile.id,
                    spotId: created.id,
                },
            });

            return created;
        });

        context.log.info(
            { 'event.name': 'spot.created', 'spot.id': spot.id, 'profile.id': spot.addedById },
            'Spot created',
        );

        // Index the new spot in Meilisearch (fire-and-forget, don't block the response)
        traceIndexWrite('spots.add', () =>
            spotIndex.addDocuments(
                [
                    {
                        objectID: spot.id,
                        name: spot.name,
                        coverURL: spot.coverURL ?? '',
                        type: spot.type.toLowerCase(),
                        status: spot.status.toLowerCase(),
                        indoor: spot.indoor,
                        tags: spot.tags,
                        obstacles: spot.obstacles,
                        facebook: spot.facebook ?? undefined,
                        instagram: spot.instagram ?? undefined,
                        snapchat: spot.snapchat ?? undefined,
                        website: spot.website ?? undefined,
                        location: {
                            streetName: spot.streetName ?? '',
                            streetNumber: spot.streetNumber ?? '',
                            city: spot.city ?? '',
                            country: spot.country ?? '',
                        },
                        _geo: {
                            lat: spot.latitude,
                            lng: spot.longitude,
                        },
                    },
                ],
                { primaryKey: 'objectID' },
            ),
        ).catch((err) => {
            context.log.error(errorFields(err), 'Failed to index spot in Meilisearch');
        });

        return formatPrismaSpot(spot);
    });

export const getSpot = os.spots.getSpot.handler(async ({ context, input }) => {
    const spot = await context.prisma.spot.findUnique({
        where: { id: input.id },
        include: addedByInclude,
    });

    if (!spot) {
        throw new ORPCError('NOT_FOUND', { message: 'Spot not found' });
    }

    return formatPrismaSpot(spot);
});

export const getSpotOverview = os.spots.getSpotOverview.handler(async ({ context, input }) => {
    const now = new Date();

    const spot = await context.prisma.spot.findUnique({
        where: { id: input.id },
        include: addedByInclude,
    });

    if (!spot) {
        throw new ORPCError('NOT_FOUND', { message: 'Spot not found' });
    }

    const [mediaThumbnail, medias, clips] = await Promise.all([
        context.prisma.media.findFirst({
            where: {
                spotId: input.id,
                createdAt: { lt: now },
                OR: [{ image: { not: Prisma.AnyNull } }, { video: { not: Prisma.AnyNull } }],
                AND: [{ OR: [{ releaseDate: null }, { releaseDate: { lt: now } }] }],
            },
            orderBy: [{ type: 'asc' }, { createdAt: 'desc' }],
            include: {
                addedBy: { include: { user: { select: { username: true } } } },
                spot: { include: addedByInclude },
            },
        }),
        context.prisma.media.findMany({
            where: {
                spotId: input.id,
                createdAt: { lt: now },
                OR: [{ image: { not: Prisma.AnyNull } }, { video: { not: Prisma.AnyNull } }],
                AND: [{ OR: [{ releaseDate: null }, { releaseDate: { lt: now } }] }],
            },
            orderBy: { createdAt: 'desc' },
            take: 5,
            include: {
                addedBy: { include: { user: { select: { username: true } } } },
                spot: { include: addedByInclude },
            },
        }),
        context.prisma.clip.findMany({
            where: { spotId: input.id, createdAt: { lt: now } },
            orderBy: { createdAt: 'desc' },
            take: 5,
            include: addedByInclude,
        }),
    ]);

    return {
        spot: formatPrismaSpot(spot),
        mediaThumbnail: mediaThumbnail ? formatPrismaMedia(mediaThumbnail) : null,
        medias: medias.map(formatPrismaMedia),
        clips: clips.map(formatPrismaClip),
    };
});

export const getSpotsGeoJSON = os.spots.getSpotsGeoJSON.handler(async ({ context, input }) => {
    const spots = await context.prisma.spot.findMany({
        where: getSpotBoundsWhere(input),
        include: addedByInclude,
    });

    return spotsToGeoJSON(spots);
});

export const listByTags = os.spots.listByTags.handler(async ({ context, input }) => {
    const spots = await context.prisma.spot.findMany({
        where: {
            OR: [
                { tags: { hasSome: input.tags } },
                { medias: { some: { hashtags: { hasSome: input.tags.map(addHashtagIfNeeded) } } } },
            ],
        },
        include: addedByInclude,
        take: input.limit,
    });

    return spots.map(formatPrismaSpot).toSorted((a, b) => (b.mediasStat?.all ?? 0) - (a.mediasStat?.all ?? 0));
});

export const getVideoInfo = os.spots.getVideoInformation.handler(async ({ input }) => {
    const info = await getVideoInformation(input.url);
    return {
        title: info.title,
        description: info.description,
        thumbnailURL: info.thumbnailURL,
        provider: info.provider,
    };
});

export const reverseGeocodeSpot = os.spots.reverseGeocode.handler(async ({ input }) => {
    const result = await reverseGeocode(input.latitude, input.longitude, env.GOOGLE_KEY);
    return result ?? { streetNumber: null, streetName: null, city: null, country: null };
});

export const addClipToSpot = os.spots.addClipToSpot
    .use(authed)
    .use(verified)
    .use(loadProfile)
    .use(loadSpot)
    .handler(async ({ context, input }) => {
        const { profile, spot } = context;

        // Fetch video metadata from YouTube/Vimeo (outside transaction — external call)
        const videoInfo = await getVideoInformation(input.videoURL);

        // Create the clip and recompute clipsStat atomically
        const clip = await context.prisma.$transaction(async (tx) => {
            const created = await tx.clip.create({
                data: {
                    title: videoInfo.title,
                    description: videoInfo.description,
                    provider: videoInfo.provider.toUpperCase() as ClipProvider,
                    videoURL: input.videoURL,
                    thumbnailURL: videoInfo.thumbnailURL,
                    spotId: spot.id,
                    addedById: profile.id,
                },
                include: addedByInclude,
            });

            // Recompute clipsStat on the spot (same approach as carrelage)
            const allClips = await tx.clip.findMany({
                where: { spotId: spot.id },
                orderBy: { createdAt: 'desc' },
                select: { createdAt: true },
            });

            await tx.spot.update({
                where: { id: spot.id },
                data: { clipsStat: buildStat(allClips) },
            });

            return created;
        });

        context.log.info(
            { 'event.name': 'clip.created', 'clip.id': clip.id, 'spot.id': clip.spotId, 'profile.id': clip.addedById },
            'Clip created',
        );
        return formatPrismaClip(clip);
    });
