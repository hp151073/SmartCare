/// <reference types="google.maps" />
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Map as GoogleMap,
  AdvancedMarker,
  Pin,
  InfoWindow,
  useMap,
  useMapsLibrary,
  useApiLoadingStatus,
  APILoadingStatus,
} from '@vis.gl/react-google-maps';
import {
  Navigation,
  MapPin,
  Phone,
  Star,
  Calendar,
  Clock,
  CheckCircle2,
  Send,
  LocateFixed,
  Loader2,
  ExternalLink,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import {
  Appointment,
  ApprovedDoctor,
  ClinicalSummary,
  DigitizedDocument,
  PatientProfile,
  SpecialtyCategory,
  VadodaraClinicPlace,
  VitalEntry,
} from '../types';
import {
  OPD_TIME_SLOTS,
  SPECIALTY_CATEGORIES,
  VADODARA_CENTER,
  VADODARA_ORIGINS,
  doesDoctorMatchClinic,
} from '../data/vadodara';
import {
  fetchVadodaraClinicsForSpecialty,
  fetchNearestHospitalsAndClinics,
  computeStraightLineMeters,
  formatDistanceLabel,
  isMapsQuotaError,
  NearbyFacilityFilter,
} from '../utils/vadodaraClinics';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) || '';

interface VadodaraBookingMapViewProps {
  profile: PatientProfile;
  summary: ClinicalSummary | null;
  digitizedDocs: DigitizedDocument[];
  vitals: VitalEntry[];
  appointments: Appointment[];
  onBookAppointment: (appointment: Appointment) => void;
  onGoToIntake: () => void;
  onGoToDoctorInbox: () => void;
  onGoToOwnerPortal: () => void;
}

interface RouteStepInfo {
  instruction: string;
  distanceMeters: number;
}

interface RouteSummaryData {
  distanceMeters: number;
  durationMillis: number;
  steps: RouteStepInfo[];
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('429') ||
    msg.includes('Quota')
  );
}

function useAdvancedMarkerRef() {
  const [marker, setMarker] =
    useState<google.maps.marker.AdvancedMarkerElement | null>(null);
  const refCallback = useCallback(
    (m: google.maps.marker.AdvancedMarkerElement | null) => {
      setMarker(m);
    },
    []
  );
  return [refCallback, marker] as const;
}

const ClinicMarker: React.FC<{
  clinic: VadodaraClinicPlace;
  index: number;
  isNearestMode: boolean;
  distanceMeters?: number;
  isSelected: boolean;
  onSelect: (clinic: VadodaraClinicPlace) => void;
}> = ({ clinic, index, isNearestMode, distanceMeters, isSelected, onSelect }) => {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={clinic.location}
        title={clinic.name}
        onClick={() => onSelect(clinic)}
      >
        <Pin
          background={isSelected ? '#0f766e' : isNearestMode && index === 0 ? '#0369a1' : '#1e293b'}
          borderColor={isSelected ? '#134e4a' : isNearestMode && index === 0 ? '#0c4a6e' : '#0f172a'}
          glyphColor="#ffffff"
          glyphText={isNearestMode ? String(index + 1) : undefined}
          scale={isSelected ? 1.25 : 1}
        />
      </AdvancedMarker>
      {isSelected && marker && (
        <InfoWindow anchor={marker} maxWidth={270}>
          <div className="p-1 space-y-1">
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-semibold text-slate-900">{clinic.name}</p>
              {distanceMeters !== undefined && (
                <span className="text-[11px] font-mono font-semibold text-teal-800 shrink-0 tabular-nums">
                  {formatDistanceLabel(distanceMeters)}
                </span>
              )}
            </div>
            {clinic.primaryTypeLabel && (
              <p className="text-[11px] font-medium text-teal-700">{clinic.primaryTypeLabel}</p>
            )}
            <p className="text-[11px] text-slate-600">{clinic.address}</p>
            {clinic.rating !== undefined && (
              <p className="text-[11px] text-slate-700 font-mono">
                Rating: {clinic.rating.toFixed(1)} ({clinic.userRatingCount ?? 0})
              </p>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
};

const MapViewportSync: React.FC<{
  originLat: number;
  originLng: number;
  boundsKey: string;
  points: Array<{ lat: number; lng: number }>;
  enabled: boolean;
}> = ({ originLat, originLng, boundsKey, points, enabled }) => {
  const map = useMap();
  const coreLib = useMapsLibrary('core');
  const pointsRef = useRef(points);
  pointsRef.current = points;

  useEffect(() => {
    if (!enabled || !map || !coreLib || pointsRef.current.length === 0) return;
    const bounds = new coreLib.LatLngBounds();
    bounds.extend({ lat: originLat, lng: originLng });
    pointsRef.current.slice(0, 8).forEach((pt) => bounds.extend(pt));
    map.fitBounds(bounds, 56);
  }, [enabled, map, coreLib, originLat, originLng, boundsKey]);

  return null;
};

type ComputeRoutesPromise = ReturnType<
  typeof google.maps.routes.Route.computeRoutes
>;

const RouteOverlay: React.FC<{
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  travelMode: google.maps.TravelModeString;
  onRouteCalculated: (data: RouteSummaryData | null) => void;
  onRouteError: (msg: string | null) => void;
  onRouteLoading: (loading: boolean) => void;
  retryNonce: number;
}> = ({
  originLat,
  originLng,
  destLat,
  destLng,
  travelMode,
  onRouteCalculated,
  onRouteError,
  onRouteLoading,
  retryNonce,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: ComputeRoutesPromise;
  } | null>(null);

  const onRouteCalculatedRef = useRef(onRouteCalculated);
  const onRouteErrorRef = useRef(onRouteError);
  const onRouteLoadingRef = useRef(onRouteLoading);

  useEffect(() => {
    onRouteCalculatedRef.current = onRouteCalculated;
    onRouteErrorRef.current = onRouteError;
    onRouteLoadingRef.current = onRouteLoading;
  });

  useEffect(() => {
    if (!routesLib || !map || !destLat || !destLng) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      return;
    }

    const requestKey = `${originLat},${originLng}->${destLat},${destLng}:${travelMode}:${retryNonce}`;
    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    const reusesInFlight = inFlightRef.current?.key === requestKey;
    let activePromise: ComputeRoutesPromise;

    if (reusesInFlight && inFlightRef.current) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;

      const request: google.maps.routes.ComputeRoutesRequest = {
        origin: { lat: originLat, lng: originLng },
        destination: { lat: destLat, lng: destLng },
        travelMode,
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs'],
      };

      activePromise = routesLib.Route.computeRoutes(request);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    onRouteErrorRef.current(null);
    onRouteLoadingRef.current(true);

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        onRouteLoadingRef.current(false);

        if (!routes || routes.length === 0) {
          onRouteCalculatedRef.current(null);
          onRouteErrorRef.current('No route found between selected points.');
          return;
        }

        const primaryRoute = routes[0];
        const newPolylines = primaryRoute.createPolylines();
        newPolylines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: '#0f766e',
            strokeOpacity: 0.92,
            strokeWeight: 5,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport);
        }

        const legSteps =
          primaryRoute.legs?.[0]?.steps?.map((step) => ({
            instruction:
              step.instructions || 'Continue along route',
            distanceMeters: step.distanceMeters ?? 0,
          })) ?? [];

        onRouteCalculatedRef.current({
          distanceMeters: primaryRoute.distanceMeters ?? 0,
          durationMillis: primaryRoute.durationMillis ?? 0,
          steps: legSteps,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        onRouteLoadingRef.current(false);
        onRouteCalculatedRef.current(null);
        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onRouteErrorRef.current(
          err instanceof Error
            ? err.message
            : 'Unable to calculate route to this hospital.'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [
    routesLib,
    map,
    originLat,
    originLng,
    destLat,
    destLng,
    travelMode,
    retryNonce,
  ]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
};

const VadodaraMapsWorkspace: React.FC<VadodaraBookingMapViewProps> = ({
  profile,
  summary,
  digitizedDocs,
  vitals,
  appointments,
  onBookAppointment,
  onGoToIntake,
  onGoToDoctorInbox,
  onGoToOwnerPortal,
}) => {
  const apiStatus = useApiLoadingStatus();
  const placesLib = useMapsLibrary('places');

  const [searchMode, setSearchMode] = useState<'specialty' | 'nearest'>('specialty');
  const [nearbyFilter, setNearbyFilter] = useState<NearbyFacilityFilter>('all');
  const [nearbyRadiusMeters, setNearbyRadiusMeters] = useState<number>(5000);
  const [isLocatingGps, setIsLocatingGps] = useState<boolean>(false);

  const [selectedSpecialty, setSelectedSpecialty] = useState<SpecialtyCategory>(
    summary?.recommendedSpecialty || 'General Physician'
  );
  const [clinics, setClinics] = useState<VadodaraClinicPlace[]>([]);
  const [selectedClinic, setSelectedClinic] =
    useState<VadodaraClinicPlace | null>(null);
  const [isSearchingClinics, setIsSearchingClinics] = useState(false);
  const [placesError, setPlacesError] = useState<string | null>(null);
  const [searchRetryNonce, setSearchRetryNonce] = useState(0);

  const [selectedOriginId, setSelectedOriginId] = useState<string>(
    VADODARA_ORIGINS[0].id
  );
  const [customGpsOrigin, setCustomGpsOrigin] = useState<{
    lat: number;
    lng: number;
    label: string;
  } | null>(null);
  const [travelMode, setTravelMode] =
    useState<google.maps.TravelModeString>('DRIVING');
  const [routeData, setRouteData] = useState<RouteSummaryData | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeRetryNonce, setRouteRetryNonce] = useState(0);

  const [appointmentDate, setAppointmentDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().split('T')[0];
  });
  const [timeSlot, setTimeSlot] = useState<string>(OPD_TIME_SLOTS[1]);
  const [quickSymptomNote, setQuickSymptomNote] = useState<string>('');
  const [bookedConfirmation, setBookedConfirmation] =
    useState<Appointment | null>(null);

  const [approvedDoctors, setApprovedDoctors] = useState<ApprovedDoctor[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');
  const [loadingDoctors, setLoadingDoctors] = useState<boolean>(true);
  const [doctorsError, setDoctorsError] = useState<string | null>(null);
  const [isBookingSubmitting, setIsBookingSubmitting] = useState<boolean>(false);
  const [bookingError, setBookingError] = useState<string | null>(null);

  const fetchApprovedDoctors = useCallback(async () => {
    setLoadingDoctors(true);
    setDoctorsError(null);
    try {
      const res = await fetch('/api/doctors/approved');
      const data = (await res.json().catch(() => ({}))) as {
        doctors?: ApprovedDoctor[];
        error?: string;
      };
      if (!res.ok) {
        setDoctorsError(data.error || 'Could not load approved doctors.');
        return;
      }
      const list = Array.isArray(data.doctors) ? data.doctors : [];
      setApprovedDoctors(list);
    } catch {
      setDoctorsError('Unable to reach server to load approved doctors.');
    } finally {
      setLoadingDoctors(false);
    }
  }, []);

  useEffect(() => {
    void fetchApprovedDoctors();
  }, [fetchApprovedDoctors]);

  const clinicDoctors = selectedClinic
    ? approvedDoctors.filter((doc) =>
        doesDoctorMatchClinic(doc.clinicName, selectedClinic.name)
      )
    : [];

  useEffect(() => {
    if (!selectedClinic) {
      setSelectedDoctorId('');
      return;
    }
    const matching = approvedDoctors.filter((doc) =>
      doesDoctorMatchClinic(doc.clinicName, selectedClinic.name)
    );
    setSelectedDoctorId((prev) => {
      if (prev && matching.some((d) => d.doctorId === prev)) return prev;
      const specialtyMatch = matching.find((d) => d.specialty === selectedSpecialty);
      return (specialtyMatch || matching[0])?.doctorId || '';
    });
  }, [selectedClinic, approvedDoctors, selectedSpecialty]);

  const selectedDoctor =
    clinicDoctors.find((d) => d.doctorId === selectedDoctorId) ||
    clinicDoctors[0] ||
    null;

  const lastSearchKeyRef = useRef<string | null>(null);
  const searchInFlightRef = useRef<{
    key: string;
    promise: Promise<VadodaraClinicPlace[]>;
  } | null>(null);
  const userSelectedClinicRef = useRef<boolean>(false);
  const pendingClinicNameRef = useRef<string | null>(null);
  const approvedDoctorsRef = useRef<ApprovedDoctor[]>([]);
  approvedDoctorsRef.current = approvedDoctors;

  const activeOrigin = customGpsOrigin
    ? customGpsOrigin
    : VADODARA_ORIGINS.find((o) => o.id === selectedOriginId) ||
      VADODARA_ORIGINS[0];

  useEffect(() => {
    if (summary?.recommendedSpecialty) {
      setSelectedSpecialty(summary.recommendedSpecialty);
    }
  }, [summary?.recommendedSpecialty]);

  const originLat = activeOrigin.lat;
  const originLng = activeOrigin.lng;
  const originLatKey = originLat.toFixed(4);
  const originLngKey = originLng.toFixed(4);

  // Search hospitals & specialist clinics in Vadodara OR nearest medical facilities via Places API (New)
  useEffect(() => {
    if (!placesLib) return;

    const searchKey =
      searchMode === 'nearest'
        ? `nearest:${originLatKey},${originLngKey}:${nearbyRadiusMeters}:${nearbyFilter}:${searchRetryNonce}`
        : `specialty:${selectedSpecialty}:${searchRetryNonce}`;

    if (lastSearchKeyRef.current === searchKey) return;

    let cancelled = false;
    let activePromise: Promise<VadodaraClinicPlace[]>;

    if (searchInFlightRef.current?.key === searchKey) {
      activePromise = searchInFlightRef.current.promise;
    } else {
      lastSearchKeyRef.current = null;
      activePromise =
        searchMode === 'nearest'
          ? fetchNearestHospitalsAndClinics(
              placesLib,
              { lat: originLat, lng: originLng },
              nearbyRadiusMeters,
              nearbyFilter,
              searchRetryNonce > 0
            )
          : fetchVadodaraClinicsForSpecialty(
              placesLib,
              selectedSpecialty,
              searchRetryNonce > 0
            );
      searchInFlightRef.current = { key: searchKey, promise: activePromise };
    }

    setIsSearchingClinics(true);
    setPlacesError(null);

    activePromise
      .then((mapped) => {
        if (cancelled) return;
        if (searchInFlightRef.current?.key === searchKey) {
          searchInFlightRef.current = null;
        }
        lastSearchKeyRef.current = searchKey;
        setIsSearchingClinics(false);
        setClinics(mapped);

        if (searchMode === 'nearest') {
          userSelectedClinicRef.current = false;
          setSelectedClinic(mapped[0] || null);
          return;
        }

        const pendingName = pendingClinicNameRef.current;
        const pendingMatch = pendingName
          ? mapped.find((c) => doesDoctorMatchClinic(pendingName, c.name))
          : undefined;
        if (pendingMatch) {
          pendingClinicNameRef.current = null;
          setSelectedClinic(pendingMatch);
          return;
        }

        const withApprovedDoc = mapped.find((c) =>
          approvedDoctorsRef.current.some((d) =>
            doesDoctorMatchClinic(d.clinicName, c.name)
          )
        );
        userSelectedClinicRef.current = false;
        setSelectedClinic(withApprovedDoc || mapped[0] || null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (searchInFlightRef.current?.key === searchKey) {
          searchInFlightRef.current = null;
        }
        lastSearchKeyRef.current = searchKey;
        setIsSearchingClinics(false);
        if (isMapsQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        setPlacesError(
          err instanceof Error
            ? err.message
            : 'Unable to load hospitals and clinics from Google Maps.'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [
    placesLib,
    searchMode,
    selectedSpecialty,
    originLatKey,
    originLngKey,
    nearbyRadiusMeters,
    nearbyFilter,
    searchRetryNonce,
  ]);

  // If approved doctors finish loading after clinics and user hasn't clicked a clinic yet,
  // auto-select a clinic in the current list that actually has an approved doctor.
  useEffect(() => {
    if (searchMode !== 'specialty') return;
    if (clinics.length === 0 || approvedDoctors.length === 0) return;

    const pendingName = pendingClinicNameRef.current;
    if (pendingName) {
      const pendingMatch = clinics.find((c) =>
        doesDoctorMatchClinic(pendingName, c.name)
      );
      if (pendingMatch) {
        pendingClinicNameRef.current = null;
        setSelectedClinic(pendingMatch);
        return;
      }
    }

    if (userSelectedClinicRef.current) return;
    const currentHasDoctor =
      selectedClinic &&
      approvedDoctors.some((d) =>
        doesDoctorMatchClinic(d.clinicName, selectedClinic.name)
      );
    if (currentHasDoctor) return;

    const withApprovedDoc = clinics.find((c) =>
      approvedDoctors.some((d) => doesDoctorMatchClinic(d.clinicName, c.name))
    );
    if (withApprovedDoc) {
      setSelectedClinic(withApprovedDoc);
    }
  }, [searchMode, approvedDoctors, clinics, selectedClinic]);

  const handleUseMyGps = (switchToNearest = false) => {
    if (!navigator.geolocation) {
      setRouteError('Geolocation is not supported in this browser.');
      if (switchToNearest) setSearchMode('nearest');
      return;
    }
    setIsLocatingGps(true);
    setRouteError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocatingGps(false);
        setCustomGpsOrigin({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: 'My Current GPS Location',
        });
        if (switchToNearest) {
          setSearchMode('nearest');
        }
      },
      () => {
        setIsLocatingGps(false);
        setRouteError(
          'Location access denied. Showing nearest facilities from your selected Vadodara neighborhood instead.'
        );
        if (switchToNearest) {
          setSearchMode('nearest');
        }
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleConfirmBooking = async () => {
    if (!selectedClinic) return;
    if (!selectedDoctor) {
      setBookingError(
        'Please select an owner-approved consulting doctor before booking.'
      );
      return;
    }

    setBookingError(null);
    setIsBookingSubmitting(true);

    const effectiveSummary: ClinicalSummary = summary || {
      id: `sum-${Date.now()}`,
      createdAt: new Date().toISOString(),
      language: 'English',
      mode: 'allopathic',
      chiefComplaint:
        quickSymptomNote.trim() || `${selectedSpecialty} consultation requested`,
      hpi:
        quickSymptomNote.trim() ||
        'Patient booked specialist consultation directly from Vadodara directory.',
      pastMedicalSurgicalHistory: 'Not recorded',
      drugAndAllergyHistory: 'Not recorded',
      familyAndPersonalHistory: 'Not recorded',
      reviewOfSystems: 'Pending consultation',
      ayushAssessment: 'Not applicable',
      priorInvestigationsSummary: `${digitizedDocs.length} documents attached`,
      redFlagAlert: { flagged: false, reason: '' },
      recommendedSpecialty: selectedSpecialty,
      urgencyLevel: 'Routine',
      nativeLanguageSummary:
        quickSymptomNote.trim() || `${selectedSpecialty} consultation booked.`,
      extractedMedications: [],
    };

    const payload: Appointment = {
      id: `apt-${Date.now()}`,
      doctorId: selectedDoctor.doctorId,
      doctorName: selectedDoctor.name,
      createdAt: new Date().toISOString(),
      patient: profile,
      specialty: selectedSpecialty,
      clinic: selectedClinic,
      appointmentDate,
      timeSlot,
      status: 'Scheduled',
      summarySentToDoctor: true,
      clinicalSummary: effectiveSummary,
      digitizedDocs,
      vitalsSnapshot: vitals.slice(0, 3),
    };

    try {
      const res = await fetch('/api/appointments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        appointment?: Appointment;
        error?: string;
      };
      if (!res.ok || !data.appointment) {
        setBookingError(data.error || 'Could not dispatch booking to doctor.');
        return;
      }

      onBookAppointment(data.appointment);
      setBookedConfirmation(data.appointment);
    } catch {
      setBookingError('Network error while dispatching appointment to doctor.');
    } finally {
      setIsBookingSubmitting(false);
    }
  };

  if (
    apiStatus === APILoadingStatus.FAILED ||
    apiStatus === APILoadingStatus.AUTH_FAILURE
  ) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-sm text-amber-900">
        Unable to load Google Maps Platform services. Please check your Maps API key configuration.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Confirmation Banner after booking */}
      {bookedConfirmation && (
        <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-emerald-950">
                Appointment Confirmed & Clinical Summary Sent to {bookedConfirmation.doctorName}
              </p>
              <p className="text-xs text-emerald-900 mt-1">
                Doctor ID:{' '}
                <span className="font-mono font-semibold">
                  {bookedConfirmation.doctorId}
                </span>{' '}
                · {bookedConfirmation.specialty} at{' '}
                <span className="font-semibold">
                  {bookedConfirmation.clinic.name}
                </span>{' '}
                · {bookedConfirmation.appointmentDate} at{' '}
                <span className="font-mono">{bookedConfirmation.timeSlot}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onGoToDoctorInbox}
            className="px-4 py-2 text-xs font-medium bg-emerald-800 text-white rounded-lg hover:bg-emerald-900 whitespace-nowrap shrink-0"
          >
            Open Doctor Portal
          </button>
        </div>
      )}

      {/* Discovery & Specialty Filter Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            {/* Discovery Mode Switch */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setSearchMode('specialty')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  searchMode === 'specialty'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                By Specialty
              </button>
              <button
                type="button"
                onClick={() => setSearchMode('nearest')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                  searchMode === 'nearest'
                    ? 'bg-white text-teal-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <MapPin className="w-3.5 h-3.5 text-teal-700" />
                <span>Nearest Hospitals & Clinics</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => handleUseMyGps(true)}
              disabled={isLocatingGps}
              className="px-3 py-1.5 text-xs font-medium border border-teal-700/30 bg-teal-50 text-teal-900 rounded-lg hover:bg-teal-100 disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {isLocatingGps ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LocateFixed className="w-3.5 h-3.5" />
              )}
              <span>{isLocatingGps ? 'Locating...' : 'Find Nearest to Me (GPS)'}</span>
            </button>
          </div>

          <div className="text-xs text-slate-600 flex items-center gap-3">
            <span>
              Pre-Visit Summary:{' '}
              <strong className="text-slate-900">
                {summary ? 'Ready & Attached' : 'Not Generated Yet'}
              </strong>
            </span>
            {!summary && (
              <button
                type="button"
                onClick={onGoToIntake}
                className="text-teal-800 font-semibold underline whitespace-nowrap"
              >
                Run AI Case Intake
              </button>
            )}
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          {searchMode === 'specialty' ? (
            <div className="flex flex-wrap items-center gap-3">
              <label
                htmlFor="specialty-select"
                className="text-xs font-semibold text-slate-700 whitespace-nowrap"
              >
                Vadodara Specialist Type:
              </label>
              <select
                id="specialty-select"
                value={selectedSpecialty}
                onChange={(e) =>
                  setSelectedSpecialty(e.target.value as SpecialtyCategory)
                }
                className="px-3 py-2 text-sm font-medium border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-teal-700"
              >
                {SPECIALTY_CATEGORIES.map((spec) => (
                  <option key={spec} value={spec}>
                    {spec}
                  </option>
                ))}
              </select>
              {summary && (
                <span className="text-xs text-teal-800 font-medium">
                  Matched from AI Case Intake: {summary.recommendedSpecialty}
                </span>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                Nearest around: <strong className="text-slate-900">{activeOrigin.label}</strong>
              </span>

              <select
                aria-label="Facility type filter"
                value={nearbyFilter}
                onChange={(e) => setNearbyFilter(e.target.value as NearbyFacilityFilter)}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-teal-700"
              >
                <option value="all">All Hospitals & Clinics</option>
                <option value="hospital">Hospitals Only</option>
                <option value="clinic">Clinics & Doctors</option>
              </select>

              <select
                aria-label="Search radius"
                value={nearbyRadiusMeters}
                onChange={(e) => setNearbyRadiusMeters(Number(e.target.value))}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-teal-700"
              >
                <option value={2000}>Within 2 km</option>
                <option value={5000}>Within 5 km</option>
                <option value={10000}>Within 10 km</option>
                <option value={20000}>Within 20 km</option>
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Main Split: Left Clinic List + Booking Form, Right Google Map + Turn-by-Turn Directions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 5 Columns: Live Vadodara Clinics + Appointment Slot & Send Summary */}
        <div className="lg:col-span-5 space-y-5">
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {searchMode === 'nearest'
                    ? 'Nearest Hospitals & Clinics'
                    : 'Vadodara Hospitals & Clinics'}
                </h2>
                <p className="text-xs text-slate-500">
                  {searchMode === 'nearest'
                    ? `Sorted by distance from ${activeOrigin.label} (within ${(nearbyRadiusMeters / 1000).toFixed(0)} km)`
                    : `Live Google Maps directory for ${selectedSpecialty}`}
                </p>
              </div>
              {isSearchingClinics && (
                <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
              )}
            </div>

            {placesError ? (
              <div className="p-5 text-xs text-red-800 bg-red-50 space-y-2">
                <p>{placesError}</p>
                <button
                  type="button"
                  onClick={() => setSearchRetryNonce((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 font-semibold underline"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry Search</span>
                </button>
              </div>
            ) : clinics.length === 0 && !isSearchingClinics ? (
              <div className="p-5 text-xs text-slate-500">
                {searchMode === 'nearest'
                  ? 'No hospitals or clinics found within this radius. Try expanding the distance filter above.'
                  : 'No clinics returned for this category. Try another specialty.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
                {clinics.map((clinic, idx) => {
                  const isSel = selectedClinic?.id === clinic.id;
                  const distanceMeters =
                    clinic.distanceMeters ??
                    computeStraightLineMeters(activeOrigin, clinic.location);
                  const hospitalDocCount = approvedDoctors.filter((doc) =>
                    doesDoctorMatchClinic(doc.clinicName, clinic.name)
                  ).length;
                  return (
                    <button
                      key={clinic.id}
                      type="button"
                      onClick={() => {
                        userSelectedClinicRef.current = true;
                        setSelectedClinic(clinic);
                        setBookingError(null);
                      }}
                      className={`w-full text-left px-5 py-3.5 transition-colors flex flex-col gap-1 ${
                        isSel
                          ? 'bg-teal-50/70'
                          : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {searchMode === 'nearest' && (
                            <span className="font-mono text-xs text-teal-800 mr-1.5 tabular-nums">
                              #{idx + 1}
                            </span>
                          )}
                          {clinic.name}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] font-mono font-semibold text-teal-800 tabular-nums">
                            {formatDistanceLabel(distanceMeters)}
                          </span>
                          {clinic.rating !== undefined && (
                            <span className="inline-flex items-center gap-1 text-xs font-mono text-slate-700 tabular-nums">
                              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                              {clinic.rating.toFixed(1)}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-slate-600 flex items-start gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span>{clinic.address}</span>
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {clinic.primaryTypeLabel && (
                            <span className="text-[11px] text-slate-500">
                              {clinic.primaryTypeLabel}
                            </span>
                          )}
                          {clinic.phoneNumber && (
                            <p className="text-xs font-mono text-slate-500 flex items-center gap-1.5">
                              <Phone className="w-3 h-3 text-slate-400" />
                              <span>{clinic.phoneNumber}</span>
                            </p>
                          )}
                        </div>
                        {hospitalDocCount > 0 && (
                          <span className="text-[11px] font-medium text-teal-800">
                            {hospitalDocCount} approved{' '}
                            {hospitalDocCount === 1 ? 'doctor' : 'doctors'}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Booking Form & Direct Pre-Visit Summary Dispatch */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              Book Appointment & Send Summary
            </h2>

            {selectedClinic ? (
              <div className="text-xs text-slate-700 pb-3 border-b border-slate-100 space-y-1">
                <p className="font-semibold text-slate-900 text-sm">
                  {selectedClinic.name}
                </p>
                <p>{selectedClinic.address}</p>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Select a Vadodara hospital or clinic above to view its doctors and book.
              </p>
            )}

            {/* Approved Consulting Doctor Selection (Filtered to Selected Hospital/Clinic) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="booking-doctor-select"
                  className="block text-xs font-medium text-slate-600"
                >
                  {selectedClinic
                    ? `Doctors at ${selectedClinic.name}`
                    : 'Consulting Doctor'}
                </label>
                <button
                  type="button"
                  onClick={() => void fetchApprovedDoctors()}
                  className="text-[11px] font-medium text-teal-800 hover:underline inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Refresh List</span>
                </button>
              </div>

              {!selectedClinic ? (
                <div className="px-3 py-2.5 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg">
                  Select a hospital or clinic above to see doctors practicing at that location.
                </div>
              ) : loadingDoctors ? (
                <div className="px-3 py-2 text-xs text-slate-500 border border-slate-200 rounded-lg inline-flex items-center gap-2 w-full">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700" />
                  <span>Loading approved doctors...</span>
                </div>
              ) : doctorsError ? (
                <div className="px-3 py-2 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">
                  {doctorsError}
                </div>
              ) : approvedDoctors.length === 0 ? (
                <div className="p-3 text-xs bg-amber-50 border border-amber-200 rounded-lg text-amber-950 space-y-2">
                  <p>
                    No doctors are approved yet. Only doctors approved by the Website Owner can receive patient bookings.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 font-semibold">
                    <button
                      type="button"
                      onClick={onGoToDoctorInbox}
                      className="text-teal-800 underline"
                    >
                      Register Doctor ID
                    </button>
                    <button
                      type="button"
                      onClick={onGoToOwnerPortal}
                      className="text-teal-800 underline"
                    >
                      Approve in Owner Portal
                    </button>
                  </div>
                </div>
              ) : clinicDoctors.length === 0 ? (
                <div className="p-3 text-xs bg-amber-50 border border-amber-200 rounded-lg text-amber-950 space-y-2">
                  <p>
                    No approved doctors are listed for{' '}
                    <span className="font-semibold">{selectedClinic.name}</span>{' '}
                    yet.
                  </p>
                  <div className="space-y-1.5 pt-1 border-t border-amber-200/80">
                    <p className="text-[11px] font-medium text-amber-900">
                      Approved doctors currently available at:
                    </p>
                    <div className="flex flex-col gap-1">
                      {approvedDoctors.map((doc) => (
                        <button
                          key={doc.doctorId}
                          type="button"
                          onClick={() => {
                            pendingClinicNameRef.current = doc.clinicName;
                            userSelectedClinicRef.current = false;
                            setBookingError(null);
                            if (selectedSpecialty === doc.specialty) {
                              const matchInList = clinics.find((c) =>
                                doesDoctorMatchClinic(doc.clinicName, c.name)
                              );
                              if (matchInList) {
                                pendingClinicNameRef.current = null;
                                userSelectedClinicRef.current = true;
                                setSelectedClinic(matchInList);
                              }
                            } else {
                              setSelectedSpecialty(doc.specialty);
                            }
                          }}
                          className="text-left text-[11px] px-2.5 py-1.5 rounded-md bg-white border border-amber-200 hover:border-teal-700 hover:text-teal-900 transition-colors"
                        >
                          <span className="font-semibold">{doc.clinicName}</span> ·{' '}
                          <span>{doc.name}</span> ({doc.specialty})
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <select
                    id="booking-doctor-select"
                    value={selectedDoctor?.doctorId || ''}
                    onChange={(e) => setSelectedDoctorId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-teal-700"
                  >
                    {clinicDoctors.map((doc) => (
                      <option key={doc.doctorId} value={doc.doctorId}>
                        {doc.name} ({doc.doctorId}) · {doc.specialty}
                      </option>
                    ))}
                  </select>
                  {selectedDoctor && (
                    <p className="text-[11px] text-slate-500">
                      Showing {clinicDoctors.length}{' '}
                      {clinicDoctors.length === 1 ? 'doctor' : 'doctors'} at{' '}
                      {selectedClinic.name} · Private summary routes only to Doctor ID{' '}
                      <span className="font-mono font-semibold text-slate-800">
                        {selectedDoctor.doctorId}
                      </span>
                      .
                    </p>
                  )}
                </>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Visit Date
                </label>
                <div className="relative">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="date"
                    value={appointmentDate}
                    onChange={(e) => setAppointmentDate(e.target.value)}
                    className="w-full pl-8 pr-2.5 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  OPD Time Slot
                </label>
                <div className="relative">
                  <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    value={timeSlot}
                    onChange={(e) => setTimeSlot(e.target.value)}
                    className="w-full pl-8 pr-2.5 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-700"
                  >
                    {OPD_TIME_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {summary ? (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-xs">
                <p className="font-semibold text-slate-800">
                  Attached Case Summary ({summary.language})
                </p>
                <p className="text-slate-600">
                  Chief Complaint: {summary.chiefComplaint}
                </p>
                <p className="text-slate-500">
                  Includes structured HPI and {digitizedDocs.length} digitized{' '}
                  {digitizedDocs.length === 1 ? 'record' : 'records'}
                  {vitals.length > 0
                    ? `, plus latest BP ${vitals[0].systolic}/${vitals[0].diastolic} mmHg`
                    : ''}
                  .
                </p>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Brief Symptom Note for Doctor (or run AI Intake first)
                </label>
                <textarea
                  rows={2}
                  value={quickSymptomNote}
                  onChange={(e) => setQuickSymptomNote(e.target.value)}
                  placeholder="Describe symptoms briefly to attach to doctor..."
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                />
              </div>
            )}

            {bookingError && (
              <div
                role="alert"
                className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
              >
                {bookingError}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleConfirmBooking()}
              disabled={!selectedClinic || !selectedDoctor || isBookingSubmitting}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2"
            >
              {isBookingSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>
                {isBookingSubmitting
                  ? 'Sending Summary...'
                  : 'Book Appointment & Send Summary to Doctor'}
              </span>
            </button>

            {appointments.length > 0 && (
              <p className="text-xs text-slate-500 text-center">
                {appointments.length} appointment(s) booked in this session · Routed to selected Doctor ID
              </p>
            )}
          </section>
        </div>

        {/* Right 7 Columns: Interactive Vadodara Google Map & Live Turn-by-Turn Directions */}
        <div className="lg:col-span-7 space-y-4">
          {/* Origin & Travel Mode Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Navigation className="w-4 h-4 text-teal-700" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Directions in Vadodara
                </h2>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'DRIVING', label: 'Car' },
                    { id: 'BICYCLING', label: '2-Wheeler / Cycle' },
                    { id: 'TRANSIT', label: 'Bus / Transit' },
                    { id: 'WALKING', label: 'Walk' },
                  ] as const
                ).map((modeOption) => (
                  <button
                    key={modeOption.id}
                    type="button"
                    onClick={() => setTravelMode(modeOption.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      travelMode === modeOption.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {modeOption.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <div className="flex-1 flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600 whitespace-nowrap">
                  From:
                </label>
                <select
                  value={customGpsOrigin ? 'custom' : selectedOriginId}
                  onChange={(e) => {
                    setCustomGpsOrigin(null);
                    setSelectedOriginId(e.target.value);
                  }}
                  className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-900"
                >
                  {customGpsOrigin && (
                    <option value="custom">{customGpsOrigin.label}</option>
                  )}
                  {VADODARA_ORIGINS.map((orig) => (
                    <option key={orig.id} value={orig.id}>
                      {orig.label}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => handleUseMyGps(false)}
                disabled={isLocatingGps}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:border-teal-700 hover:text-teal-800 disabled:opacity-60 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {isLocatingGps ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <LocateFixed className="w-3.5 h-3.5" />
                )}
                <span>{isLocatingGps ? 'Locating...' : 'Use GPS Location'}</span>
              </button>
            </div>
          </div>

          {/* Interactive Google Map Container */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="h-[440px] w-full relative">
              <GoogleMap
                defaultCenter={VADODARA_CENTER}
                defaultZoom={12}
                mapId="DEMO_MAP_ID"
                gestureHandling="greedy"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                style={{ width: '100%', height: '100%' }}
              >
                {/* Fit map bounds around origin and nearest hospitals/clinics when discovering nearest */}
                <MapViewportSync
                  originLat={activeOrigin.lat}
                  originLng={activeOrigin.lng}
                  boundsKey={`${searchMode}:${originLatKey},${originLngKey}:${nearbyRadiusMeters}:${nearbyFilter}:${clinics.length}`}
                  points={clinics.map((c) => c.location)}
                  enabled={searchMode === 'nearest' && !userSelectedClinicRef.current}
                />

                {/* Patient Origin Pin */}
                <AdvancedMarker
                  position={{ lat: activeOrigin.lat, lng: activeOrigin.lng }}
                  title={`Start: ${activeOrigin.label}`}
                >
                  <Pin
                    background="#0284c7"
                    borderColor="#0369a1"
                    glyphColor="#ffffff"
                    glyphText="A"
                  />
                </AdvancedMarker>

                {/* Clinic Pins */}
                {clinics.map((c, idx) => (
                  <ClinicMarker
                    key={c.id}
                    clinic={c}
                    index={idx}
                    isNearestMode={searchMode === 'nearest'}
                    distanceMeters={
                      c.distanceMeters ??
                      computeStraightLineMeters(activeOrigin, c.location)
                    }
                    isSelected={selectedClinic?.id === c.id}
                    onSelect={(clinic) => {
                      userSelectedClinicRef.current = true;
                      setSelectedClinic(clinic);
                      setBookingError(null);
                    }}
                  />
                ))}

                {/* Live Route Calculation & Polyline Overlay */}
                {selectedClinic && (
                  <RouteOverlay
                    originLat={activeOrigin.lat}
                    originLng={activeOrigin.lng}
                    destLat={selectedClinic.location.lat}
                    destLng={selectedClinic.location.lng}
                    travelMode={travelMode}
                    onRouteCalculated={setRouteData}
                    onRouteError={setRouteError}
                    onRouteLoading={setRouteLoading}
                    retryNonce={routeRetryNonce}
                  />
                )}
              </GoogleMap>
            </div>

            {/* Route Summary & Turn-by-Turn Steps */}
            <div className="p-4 border-t border-slate-200 space-y-3">
              {routeLoading && (
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
                  <span>Calculating route in Vadodara...</span>
                </div>
              )}

              {routeError && (
                <div className="flex items-center justify-between gap-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  <span className="inline-flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    {routeError}
                  </span>
                  <button
                    type="button"
                    onClick={() => setRouteRetryNonce((n) => n + 1)}
                    className="font-semibold underline shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              {selectedClinic && routeData && !routeLoading && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-4">
                      <div>
                        <span className="block text-[11px] text-slate-500">
                          Distance
                        </span>
                        <span className="font-mono text-base font-semibold text-slate-900 tabular-nums">
                          {(routeData.distanceMeters / 1000).toFixed(1)} km
                        </span>
                      </div>
                      <div className="h-7 w-px bg-slate-200" />
                      <div>
                        <span className="block text-[11px] text-slate-500">
                          Estimated Time
                        </span>
                        <span className="font-mono text-base font-semibold text-teal-800 tabular-nums">
                          {Math.max(
                            1,
                            Math.round(routeData.durationMillis / 60000)
                          )}{' '}
                          mins
                        </span>
                      </div>
                    </div>

                    <a
                      href={
                        selectedClinic.googleMapsUri ||
                        `https://www.google.com/maps/dir/?api=1&origin=${activeOrigin.lat},${activeOrigin.lng}&destination=${selectedClinic.location.lat},${selectedClinic.location.lng}`
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 text-xs font-medium text-teal-800 border border-teal-700/30 rounded-lg hover:bg-teal-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <span>Open in Google Maps</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>

                  {routeData.steps.length > 0 && (
                    <div className="pt-2 border-t border-slate-100">
                      <p className="text-xs font-semibold text-slate-700 mb-2">
                        Turn-by-Turn Directions to {selectedClinic.name}
                      </p>
                      <ol className="space-y-1.5 max-h-40 overflow-y-auto text-xs text-slate-600 pr-2">
                        {routeData.steps.map((step, i) => (
                          <li
                            key={i}
                            className="flex items-start justify-between gap-3 py-1 border-b border-slate-50 last:border-b-0"
                          >
                            <span>
                              <span className="font-mono text-slate-400 mr-2 tabular-nums">
                                {i + 1}.
                              </span>
                              {step.instruction}
                            </span>
                            {step.distanceMeters > 0 && (
                              <span className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                                {step.distanceMeters >= 1000
                                  ? `${(step.distanceMeters / 1000).toFixed(1)} km`
                                  : `${step.distanceMeters} m`}
                              </span>
                            )}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const VadodaraBookingMapView: React.FC<VadodaraBookingMapViewProps> = (
  props
) => {
  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div className="border-b border-slate-200 pb-5">
        <p className="text-xs font-medium text-teal-800">
          Vadodara District · Specialist Discovery & Pre-Visit Routing
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance mt-1">
          Book Vadodara Specialist & View Directions
        </h1>
        <p className="text-sm text-slate-600 mt-1 max-w-2xl">
          Select a specialist hospital or clinic in Vadodara matched to your symptoms, attach your AI case summary directly for the doctor, and follow turn-by-turn directions.
        </p>
      </div>

      {!MAPS_API_KEY ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-sm text-amber-900">
          Google Maps API key (`VITE_GOOGLE_MAPS_API_KEY`) is not configured in this environment.
        </div>
      ) : (
        <VadodaraMapsWorkspace {...props} />
      )}
    </div>
  );
};
