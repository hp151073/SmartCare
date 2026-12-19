import { SpecialtyCategory, VadodaraClinicPlace } from '../types';
import { VADODARA_CENTER } from '../data/vadodara';

export type NearbyFacilityFilter = 'all' | 'hospital' | 'clinic';

const clinicsCache = new Map<SpecialtyCategory, VadodaraClinicPlace[]>();
const inFlightSearches = new Map<SpecialtyCategory, Promise<VadodaraClinicPlace[]>>();

const nearbyCache = new Map<string, VadodaraClinicPlace[]>();
const inFlightNearbySearches = new Map<string, Promise<VadodaraClinicPlace[]>>();

export function isMapsQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('429') ||
    msg.includes('Quota')
  );
}

export function computeStraightLineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
}

export function formatDistanceLabel(meters: number): string {
  if (meters < 1000) {
    return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

export async function fetchVadodaraClinicsForSpecialty(
  placesLib: google.maps.PlacesLibrary,
  specialty: SpecialtyCategory,
  forceRefresh = false
): Promise<VadodaraClinicPlace[]> {
  if (!forceRefresh) {
    const cached = clinicsCache.get(specialty);
    if (cached && cached.length > 0) {
      return cached;
    }
    const pending = inFlightSearches.get(specialty);
    if (pending) {
      return pending;
    }
  }

  const queryText =
    specialty === 'Ayurvedic Physician'
      ? 'Ayurvedic hospital clinic in Vadodara, Gujarat'
      : `${specialty} hospital clinic in Vadodara, Gujarat`;

  const request: google.maps.places.SearchByTextRequest = {
    textQuery: queryText,
    fields: [
      'id',
      'displayName',
      'formattedAddress',
      'location',
      'rating',
      'userRatingCount',
      'nationalPhoneNumber',
      'googleMapsURI',
    ],
    locationBias: {
      center: VADODARA_CENTER,
      radius: 15000,
    },
    maxResultCount: 10,
  };

  const promise = placesLib.Place.searchByText(request)
    .then(({ places }) => {
      const mapped: VadodaraClinicPlace[] = (places || [])
        .filter((p) => p.location)
        .map((p) => ({
          id: p.id || `${p.displayName}-${Math.random()}`,
          name: p.displayName || 'Vadodara Clinic',
          address: p.formattedAddress || 'Vadodara, Gujarat',
          location: {
            lat: p.location!.lat(),
            lng: p.location!.lng(),
          },
          rating: p.rating ?? undefined,
          userRatingCount: p.userRatingCount ?? undefined,
          phoneNumber: p.nationalPhoneNumber ?? undefined,
          googleMapsUri: p.googleMapsURI ?? undefined,
        }));

      clinicsCache.set(specialty, mapped);
      return mapped;
    })
    .catch((err: unknown) => {
      if (isMapsQuotaError(err)) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      throw err;
    })
    .finally(() => {
      inFlightSearches.delete(specialty);
    });

  inFlightSearches.set(specialty, promise);
  return promise;
}

export async function fetchNearestHospitalsAndClinics(
  placesLib: google.maps.PlacesLibrary,
  center: { lat: number; lng: number },
  radiusMeters: number,
  filter: NearbyFacilityFilter = 'all',
  forceRefresh = false
): Promise<VadodaraClinicPlace[]> {
  const clampedRadius = Math.min(Math.max(500, Math.round(radiusMeters)), 50000);
  const cacheKey = `${center.lat.toFixed(4)},${center.lng.toFixed(4)}:${clampedRadius}:${filter}`;

  if (!forceRefresh) {
    const cached = nearbyCache.get(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }
    const pending = inFlightNearbySearches.get(cacheKey);
    if (pending) {
      return pending;
    }
  }

  const includedTypes =
    filter === 'hospital'
      ? ['hospital']
      : filter === 'clinic'
      ? ['doctor', 'medical_clinic']
      : ['hospital', 'medical_clinic', 'doctor'];

  const request: google.maps.places.SearchNearbyRequest = {
    fields: [
      'id',
      'displayName',
      'formattedAddress',
      'location',
      'rating',
      'userRatingCount',
      'nationalPhoneNumber',
      'googleMapsURI',
      'primaryTypeDisplayName',
    ],
    locationRestriction: {
      center,
      radius: clampedRadius,
    },
    includedTypes,
    maxResultCount: 15,
    rankPreference: placesLib.SearchNearbyRankPreference.DISTANCE,
  };

  const promise = placesLib.Place.searchNearby(request)
    .then(({ places }) => {
      const mapped: VadodaraClinicPlace[] = (places || [])
        .filter((p) => p.location)
        .map((p) => {
          const coords = {
            lat: p.location!.lat(),
            lng: p.location!.lng(),
          };
          return {
            id: p.id || `${p.displayName}-${coords.lat}-${coords.lng}`,
            name: p.displayName || 'Nearby Medical Facility',
            address: p.formattedAddress || 'Nearby location',
            location: coords,
            rating: p.rating ?? undefined,
            userRatingCount: p.userRatingCount ?? undefined,
            phoneNumber: p.nationalPhoneNumber ?? undefined,
            googleMapsUri: p.googleMapsURI ?? undefined,
            primaryTypeLabel: p.primaryTypeDisplayName ?? undefined,
            distanceMeters: computeStraightLineMeters(center, coords),
          };
        })
        .sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0));

      nearbyCache.set(cacheKey, mapped);
      return mapped;
    })
    .catch((err: unknown) => {
      if (isMapsQuotaError(err)) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      throw err;
    })
    .finally(() => {
      inFlightNearbySearches.delete(cacheKey);
    });

  inFlightNearbySearches.set(cacheKey, promise);
  return promise;
}

