type AddressComponent = {
    long_name: string;
    short_name: string;
    types: string[];
};

type GeocodingResult = {
    address_components: AddressComponent[];
    formatted_address: string;
};

type GeocodingResponse = {
    results: GeocodingResult[];
    status: string;
};

const failureCodes = new Set([
    'OVER_DAILY_LIMIT',
    'OVER_QUERY_LIMIT',
    'REQUEST_DENIED',
    'INVALID_REQUEST',
    'UNKNOWN_ERROR',
]);

export class GeocodingError extends Error {
    readonly code: string;

    constructor(
        readonly httpStatus: number,
        status?: string,
    ) {
        super('Reverse geocoding failed');
        this.code = status && failureCodes.has(status) ? status : 'INVALID_RESPONSE';
    }
}

export type SpotLocation = {
    streetNumber: string | null;
    streetName: string | null;
    city: string | null;
    country: string | null;
};

function findComponent(components: AddressComponent[], type: string): string | null {
    const match = components.find((c) => c.types.includes(type));
    return match?.long_name ?? null;
}

/**
 * Reverse-geocode a lat/lng pair into a street address using the Google Maps Geocoding API.
 * Returns null if no results are found.
 */
export async function reverseGeocode(
    latitude: number,
    longitude: number,
    apiKey: string,
): Promise<SpotLocation | null> {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latitude},${longitude}&key=${apiKey}&language=en`;
    const response = await fetch(url);
    const data = (await response.json().catch(() => null)) as GeocodingResponse | null;
    if (response.ok && data?.status === 'ZERO_RESULTS') {
        return null;
    }

    const components = data?.results?.[0]?.address_components;
    if (!response.ok || data?.status !== 'OK' || !Array.isArray(components)) {
        throw new GeocodingError(response.status, data?.status);
    }

    return {
        streetNumber: findComponent(components, 'street_number'),
        streetName: findComponent(components, 'route'),
        city: findComponent(components, 'locality') ?? findComponent(components, 'administrative_area_level_1'),
        country: findComponent(components, 'country'),
    };
}
