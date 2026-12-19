import React, { useState, useEffect } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  ShieldCheck,
  Eye,
  EyeOff,
  LockKeyhole,
  ArrowRight,
  ArrowLeft,
  Loader2,
  Stethoscope,
  UserPlus,
  Clock,
  RefreshCw,
} from 'lucide-react';
import { DoctorSession, SpecialtyCategory, VadodaraClinicPlace } from '../types';
import { SPECIALTY_CATEGORIES } from '../data/vadodara';
import { fetchVadodaraClinicsForSpecialty } from '../utils/vadodaraClinics';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) || '';

interface BookMapClinicSelectProps {
  specialty: SpecialtyCategory;
  value: string;
  onChange: (clinicName: string) => void;
}

const BookMapClinicSelect: React.FC<BookMapClinicSelectProps> = ({
  specialty,
  value,
  onChange,
}) => {
  const placesLib = useMapsLibrary('places');
  const [clinics, setClinics] = useState<VadodaraClinicPlace[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState<number>(0);

  const valueRef = React.useRef(value);
  valueRef.current = value;

  useEffect(() => {
    if (!placesLib) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    fetchVadodaraClinicsForSpecialty(placesLib, specialty, retryNonce > 0)
      .then((list) => {
        if (cancelled) return;
        setClinics(list);
        if (!list.some((c) => c.name === valueRef.current)) {
          onChange(list[0]?.name || '');
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setClinics([]);
        onChange('');
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Unable to load hospitals & clinics from Book & Map.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [placesLib, specialty, retryNonce, onChange]);

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-1">
        <label
          htmlFor="doc-signup-clinic"
          className="block text-xs font-medium text-slate-700"
        >
          Vadodara Hospital / Clinic (From Book &amp; Map)
        </label>
        <button
          type="button"
          onClick={() => setRetryNonce((n) => n + 1)}
          disabled={loading}
          className="text-[11px] font-medium text-teal-800 hover:underline inline-flex items-center gap-1 disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <select
        id="doc-signup-clinic"
        required
        disabled={loading || clinics.length === 0}
        value={clinics.some((c) => c.name === value) ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-700 disabled:bg-slate-50 disabled:text-slate-500"
      >
        {loading ? (
          <option value="">Loading hospitals &amp; clinics from Book &amp; Map...</option>
        ) : clinics.length === 0 ? (
          <option value="">No Book &amp; Map hospitals loaded for {specialty}</option>
        ) : (
          clinics.map((clinic) => (
            <option key={clinic.id} value={clinic.name}>
              {clinic.name}
            </option>
          ))
        )}
      </select>

      {loadError ? (
        <p className="text-[11px] text-red-700 mt-1">{loadError}</p>
      ) : (
        <p className="text-[11px] text-slate-500 mt-1">
          Shows only the {clinics.length || 0} {specialty} hospitals &amp; clinics available on the Book &amp; Map page.
        </p>
      )}
    </div>
  );
};

interface DoctorLoginViewProps {
  onAuthenticated: (session: DoctorSession) => void;
  onBackToIntake: () => void;
  onOpenOwnerPortal: () => void;
}

export const DoctorLoginView: React.FC<DoctorLoginViewProps> = ({
  onAuthenticated,
  onBackToIntake,
  onOpenOwnerPortal,
}) => {
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');

  // Shared fields
  const [doctorId, setDoctorId] = useState('');
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);

  // Signup-only fields
  const [doctorName, setDoctorName] = useState('');
  const [registrationId, setRegistrationId] = useState('');
  const [specialty, setSpecialty] = useState<SpecialtyCategory>('General Physician');
  const [clinicName, setClinicName] = useState<string>('');
  const [confirmPasscode, setConfirmPasscode] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingNotice, setPendingNotice] = useState<{
    doctorId: string;
    name: string;
    message: string;
  } | null>(null);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setPendingNotice(null);

    if (!doctorId.trim() || !passcode) {
      setErrorMsg('Please enter both your Doctor ID and passcode.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/doctor/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          doctorId: doctorId.trim(),
          passcode,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (data.code === 'PENDING_APPROVAL') {
          setPendingNotice({
            doctorId: doctorId.trim().toUpperCase(),
            name: doctorId.trim().toUpperCase(),
            message: data.error,
          });
          return;
        }
        throw new Error(data.error || 'Unable to sign in.');
      }

      if (!data.token || !data.doctor) {
        throw new Error('Server did not return a valid session.');
      }

      setPasscode('');
      onAuthenticated({
        token: String(data.token),
        doctor: {
          doctorId: String(data.doctor.doctorId),
          name: String(data.doctor.name),
          registrationId: String(data.doctor.registrationId),
          specialty: data.doctor.specialty as SpecialtyCategory,
          clinicName: String(data.doctor.clinicName),
        },
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setPendingNotice(null);

    const normalizedId = doctorId.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(normalizedId)) {
      setErrorMsg(
        'Doctor ID must be 3–32 characters using letters, numbers, hyphens, or underscores (e.g. DR-MEERA-01).'
      );
      return;
    }
    if (!doctorName.trim() || doctorName.trim().length < 2) {
      setErrorMsg('Please enter your full name as the attending physician.');
      return;
    }
    const resolvedClinicName = clinicName.trim();
    if (!resolvedClinicName || resolvedClinicName.length < 2) {
      setErrorMsg('Please select a hospital or clinic from the Book & Map list.');
      return;
    }
    if (passcode.length < 4) {
      setErrorMsg('Create a passcode with at least 4 characters.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setErrorMsg('Passcodes do not match. Please re-enter to confirm.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/doctor/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          doctorId: normalizedId,
          doctorName: doctorName.trim(),
          registrationId: registrationId.trim(),
          specialty,
          clinicName: resolvedClinicName,
          passcode,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not submit doctor registration.');
      }

      setPasscode('');
      setConfirmPasscode('');
      setPendingNotice({
        doctorId: data.doctor?.doctorId || normalizedId,
        name: data.doctor?.name || doctorName.trim(),
        message:
          data.message ||
          `Registration submitted for ${normalizedId}. Sign in once approved by the Website Owner.`,
      });
      setDoctorId(data.doctor?.doctorId || normalizedId);
      setAuthMode('signin');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-teal-800">
            Vadodara OPD &amp; Specialist Network · Per-Doctor Case Isolation
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance mt-1">
            Open Doctor Portal
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Sign in with your unique approved Doctor ID to access only the patients booked under your profile, or register a new physician ID for Website Owner approval.
          </p>
        </div>

        <button
          type="button"
          onClick={onBackToIntake}
          className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:border-slate-300 hover:text-slate-900 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Return to Patient Intake</span>
        </button>
      </div>

      {/* 12-Column Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left 6 Columns: How Multi-Doctor Access Works */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between space-y-8">
          <div className="space-y-6">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-lg bg-teal-50 text-teal-800 shrink-0">
                <Stethoscope className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Dedicated Inbox Per Doctor ID
                </h2>
                <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                  Every specialist registers with their own Doctor ID and passcode. Patients select an approved doctor when booking, and each doctor sees strictly their own assigned patient queue.
                </p>
              </div>
            </div>

            <div className="divide-y divide-slate-100 border-y border-slate-200 text-sm">
              <div className="py-3.5">
                <p className="font-medium text-slate-900">
                  01. New Doctor Registration
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Create your personal Doctor ID (e.g. <span className="font-mono">DR-PATEL-01</span>), specialty, Vadodara clinic name, and passcode.
                </p>
              </div>
              <div className="py-3.5">
                <p className="font-medium text-slate-900">
                  02. Website Owner Approval
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  New physician accounts stay pending until reviewed and approved inside the restricted Website Owner Portal.
                </p>
              </div>
              <div className="py-3.5">
                <p className="font-medium text-slate-900">
                  03. Private Patient Case Queue
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Once approved, sign in anytime with your Doctor ID to review pre-visit summaries, prior labs, and push prescriptions exclusively for your patients.
                </p>
              </div>
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
            <span className="inline-flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
              <span>Owner-approved access · Server-enforced patient privacy</span>
            </span>
            <button
              type="button"
              onClick={onOpenOwnerPortal}
              className="text-xs font-medium text-teal-800 hover:text-teal-950 underline whitespace-nowrap"
            >
              Website Owner Approval Portal
            </button>
          </div>
        </section>

        {/* Right 6 Columns: Sign In / New Doctor Sign Up Form */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-center space-y-5">
          {/* Segmented Mode Control */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setErrorMsg(null);
                }}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                  authMode === 'signin'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LockKeyhole className="w-3.5 h-3.5" />
                <span>Doctor Sign In</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signup');
                  setErrorMsg(null);
                  setPendingNotice(null);
                }}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                  authMode === 'signup'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>New Doctor Sign Up</span>
              </button>
            </div>
          </div>

          {pendingNotice && (
            <div
              role="status"
              className="bg-amber-50 border border-amber-200 rounded-lg p-3.5 text-xs text-amber-950 space-y-2"
            >
              <div className="flex items-start gap-2">
                <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    Awaiting Website Owner Approval ({pendingNotice.doctorId})
                  </p>
                  <p className="text-amber-900">{pendingNotice.message}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenOwnerPortal}
                className="text-xs font-semibold text-amber-950 underline hover:text-amber-800"
              >
                Open Website Owner Portal to approve
              </button>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="bg-red-50 border border-red-200 text-red-900 rounded-lg px-3.5 py-2.5 text-xs font-medium"
            >
              {errorMsg}
            </div>
          )}

          {authMode === 'signin' ? (
            <form onSubmit={(e) => void handleSignIn(e)} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  Sign In with Doctor ID
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Available once your Doctor ID has been approved by the Website Owner.
                </p>
              </div>

              <div>
                <label
                  htmlFor="doc-signin-id"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Doctor ID
                </label>
                <input
                  id="doc-signin-id"
                  type="text"
                  required
                  value={doctorId}
                  onChange={(e) => setDoctorId(e.target.value)}
                  placeholder="e.g. DR-MEERA-01"
                  className="w-full px-3 py-2.5 text-sm font-mono uppercase border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label
                  htmlFor="doc-signin-passcode"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Passcode
                </label>
                <div className="relative">
                  <input
                    id="doc-signin-passcode"
                    type={showPasscode ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter your doctor passcode"
                    className="w-full pl-3 pr-10 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                  <button
                    type="button"
                    aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                    onClick={() => setShowPasscode((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                  >
                    {showPasscode ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowRight className="w-4 h-4" />
                )}
                <span>{submitting ? 'Signing In...' : 'Sign In to My Patients'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleSignUp(e)} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  Register New Doctor Account
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Choose your unique Doctor ID. Your account activates as soon as the Website Owner approves it.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="doc-signup-id"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Unique Doctor ID
                  </label>
                  <input
                    id="doc-signup-id"
                    type="text"
                    required
                    value={doctorId}
                    onChange={(e) => setDoctorId(e.target.value)}
                    placeholder="DR-MEERA-01"
                    className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>

                <div>
                  <label
                    htmlFor="doc-signup-name"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Physician Full Name
                  </label>
                  <input
                    id="doc-signup-name"
                    type="text"
                    required
                    value={doctorName}
                    onChange={(e) => setDoctorName(e.target.value)}
                    placeholder="Dr. Meera Desai"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="doc-signup-specialty"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Clinical Specialty
                  </label>
                  <select
                    id="doc-signup-specialty"
                    value={specialty}
                    onChange={(e) =>
                      setSpecialty(e.target.value as SpecialtyCategory)
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-700"
                  >
                    {SPECIALTY_CATEGORIES.map((spec) => (
                      <option key={spec} value={spec}>
                        {spec}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="doc-signup-reg"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    NMC / ABDM HPR ID (Optional)
                  </label>
                  <input
                    id="doc-signup-reg"
                    type="text"
                    value={registrationId}
                    onChange={(e) => setRegistrationId(e.target.value)}
                    placeholder="GJ-MED-20418"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>

              {MAPS_API_KEY ? (
                <BookMapClinicSelect
                  specialty={specialty}
                  value={clinicName}
                  onChange={setClinicName}
                />
              ) : (
                <div>
                  <label
                    htmlFor="doc-signup-clinic"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Vadodara Hospital / Clinic (From Book &amp; Map)
                  </label>
                  <select
                    id="doc-signup-clinic"
                    disabled
                    value=""
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-500"
                  >
                    <option value="">
                      Google Maps API key not configured for Book &amp; Map list
                    </option>
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="doc-signup-passcode"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Create Passcode (min. 4 chars)
                  </label>
                  <div className="relative">
                    <input
                      id="doc-signup-passcode"
                      type={showPasscode ? 'text' : 'password'}
                      required
                      minLength={4}
                      autoComplete="new-password"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="At least 4 characters"
                      className="w-full pl-3 pr-9 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                    />
                    <button
                      type="button"
                      aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                      onClick={() => setShowPasscode((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                    >
                      {showPasscode ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="doc-signup-confirm"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Confirm Passcode
                  </label>
                  <input
                    id="doc-signup-confirm"
                    type={showPasscode ? 'text' : 'password'}
                    required
                    minLength={4}
                    autoComplete="new-password"
                    value={confirmPasscode}
                    onChange={(e) => setConfirmPasscode(e.target.value)}
                    placeholder="Re-enter passcode"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <UserPlus className="w-4 h-4" />
                )}
                <span>
                  {submitting ? 'Submitting Registration...' : 'Submit for Owner Approval'}
                </span>
              </button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
};
