import { oc } from '@orpc/contract';
import { z } from 'zod';

import {
    listUsersInput,
    listUsersOutput,
    getUserByUsernameInput,
    getUserByUsernameOutput,
    createProfileInput,
    createProfileOutput,
    resendVerificationEmailInput,
    updateUserInput,
    updateUserOutput,
    adminOverviewOutput,
    adminListSpotsInput,
    adminListSpotsOutput,
    updateSpotGeneralInfoInput,
    updateSpotGeneralInfoOutput,
    updateSpotLocationInput,
    updateSpotLocationOutput,
    searchSpotAddressesInput,
    searchSpotAddressesOutput,
    resolveSpotAddressInput,
    resolveSpotAddressOutput,
    mergeSpotsInput,
    mergeSpotsOutput,
    deleteSpotInput,
    adminListMediaInput,
    adminListMediaOutput,
    adminUpdateMediaInput,
    adminUpdateMediaOutput,
    AdminMediaSchema,
    adminCreateMediaInput,
    adminDeleteMediaInput,
    adminListClipsInput,
    adminListClipsOutput,
    adminListMapsInput,
    adminListMapsOutput,
    createMapInput,
    updateMapInput,
    uploadMapImageInput,
    uploadMapImageOutput,
    adminListHashtagsInput,
    adminListHashtagsOutput,
    adminGetHashtagInput,
    adminGetHashtagOutput,
    deleteMapInput,
} from './schemas/admin';
import { CitySchema, createCityInput, deleteCityInput, updateCityInput } from './schemas/cities';
import { CountrySchema, countryIdInput, createCountryInput, updateCountryInput } from './schemas/countries';
import { MapSchema, MapListItemSchema, fetchMapInput } from './schemas/maps';
import { MediaSchema, ClipSchema, MediasAroundSchema } from './schemas/media';
import {
    getMediaByIdInput,
    listBySpotInput,
    getSpotMediasAroundInput,
    listMediaInput,
    getHashtagMediasAroundInput,
    listClipsBySpotInput,
    addClipToSpotInput,
    uploadToSpotInput,
} from './schemas/media';
import { ProfileMeSchema } from './schemas/profiles';
import {
    SpotSchema,
    SpotGeoJSONSchema,
    createSpotInput,
    getSpotInput,
    getSpotOverviewInput,
    getSpotsGeoJSONInput,
    listSpotsInBoundsInput,
    listByTagsInput,
    reverseGeocodeInput,
    ReverseGeocodeResultSchema,
    getVideoInformationInput,
    VideoInformationSchema,
} from './schemas/spots';

// ============================================================================
// SpotOverview output (composite — uses Spot + Media + Clip schemas)
// ============================================================================

const SpotOverviewSchema = z.object({
    spot: SpotSchema,
    mediaThumbnail: MediaSchema.nullable(),
    medias: z.array(MediaSchema),
    clips: z.array(ClipSchema),
});

const SpotWithCoverSchema = z.object({
    spot: SpotSchema,
    mediaThumbnail: MediaSchema.nullable(),
});

// ============================================================================
// Contract definition
// ============================================================================

export const contract = {
    spots: {
        create: oc.input(createSpotInput).output(SpotSchema),
        getSpot: oc.input(getSpotInput).output(SpotSchema),
        getSpotOverview: oc.input(getSpotOverviewInput).output(SpotOverviewSchema),
        getSpotsGeoJSON: oc.input(getSpotsGeoJSONInput).output(z.array(SpotGeoJSONSchema)),
        listInBounds: oc.input(listSpotsInBoundsInput).output(z.array(SpotWithCoverSchema)),
        listByTags: oc.input(listByTagsInput).output(z.array(SpotSchema)),
        addClipToSpot: oc.input(addClipToSpotInput).output(ClipSchema),
        reverseGeocode: oc.input(reverseGeocodeInput).output(ReverseGeocodeResultSchema),
        getVideoInformation: oc.input(getVideoInformationInput).output(VideoInformationSchema),
    },
    maps: {
        fetch: oc.input(fetchMapInput).output(MapSchema),
        list: oc.output(z.array(MapListItemSchema)),
    },
    cities: {
        list: oc.output(z.array(CitySchema)),
    },
    countries: {
        list: oc.output(z.array(CountrySchema)),
        fetch: oc.input(countryIdInput).output(CountrySchema),
    },
    media: {
        getById: oc.input(getMediaByIdInput).output(MediaSchema),
        listBySpot: oc.input(listBySpotInput).output(z.array(MediaSchema)),
        getSpotMediasAround: oc.input(getSpotMediasAroundInput).output(MediasAroundSchema),
        list: oc.input(listMediaInput).output(z.array(MediaSchema)),
        getHashtagMediasAround: oc.input(getHashtagMediasAroundInput).output(MediasAroundSchema),
        listClipsBySpot: oc.input(listClipsBySpotInput).output(z.array(ClipSchema)),
        uploadToSpot: oc.input(uploadToSpotInput).output(MediaSchema),
    },
    profiles: {
        me: oc.output(ProfileMeSchema),
    },
    admin: {
        overview: oc.output(adminOverviewOutput),
        users: {
            list: oc.input(listUsersInput).output(listUsersOutput),
            getByUsername: oc.input(getUserByUsernameInput).output(getUserByUsernameOutput),
            createProfile: oc.input(createProfileInput).output(createProfileOutput),
            update: oc.input(updateUserInput).output(updateUserOutput),
            resendVerificationEmail: oc.input(resendVerificationEmailInput),
        },
        spots: {
            list: oc.input(adminListSpotsInput).output(adminListSpotsOutput),
            updateGeneralInfo: oc.input(updateSpotGeneralInfoInput).output(updateSpotGeneralInfoOutput),
            updateLocation: oc.input(updateSpotLocationInput).output(updateSpotLocationOutput),
            searchAddresses: oc.input(searchSpotAddressesInput).output(searchSpotAddressesOutput),
            resolveAddress: oc.input(resolveSpotAddressInput).output(resolveSpotAddressOutput),
            merge: oc.input(mergeSpotsInput).output(mergeSpotsOutput),
            delete: oc.input(deleteSpotInput).output(z.object({ success: z.boolean() })),
        },
        media: {
            list: oc.input(adminListMediaInput).output(adminListMediaOutput),
            create: oc.input(adminCreateMediaInput).output(AdminMediaSchema),
            update: oc.input(adminUpdateMediaInput).output(adminUpdateMediaOutput),
            delete: oc.input(adminDeleteMediaInput).output(z.object({ success: z.boolean() })),
        },
        clips: {
            list: oc.input(adminListClipsInput).output(adminListClipsOutput),
        },
        maps: {
            list: oc.input(adminListMapsInput).output(adminListMapsOutput),
            create: oc.input(createMapInput).output(MapSchema),
            update: oc.input(updateMapInput).output(MapSchema),
            uploadImage: oc.input(uploadMapImageInput).output(uploadMapImageOutput),
            delete: oc.input(deleteMapInput).output(z.object({ success: z.boolean() })),
        },
        cities: {
            list: oc.output(z.array(CitySchema)),
            create: oc.input(createCityInput).output(CitySchema),
            update: oc.input(updateCityInput).output(CitySchema),
            delete: oc.input(deleteCityInput).output(z.object({ success: z.boolean() })),
        },
        countries: {
            list: oc.output(z.array(CountrySchema)),
            create: oc.input(createCountryInput).output(CountrySchema),
            update: oc.input(updateCountryInput).output(CountrySchema),
            delete: oc.input(countryIdInput).output(z.object({ success: z.boolean() })),
            uploadImage: oc.input(uploadMapImageInput).output(uploadMapImageOutput),
        },
        hashtags: {
            list: oc.input(adminListHashtagsInput).output(adminListHashtagsOutput),
            get: oc.input(adminGetHashtagInput).output(adminGetHashtagOutput),
        },
    },
};
