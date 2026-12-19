import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  LockKeyhole,
  Eye,
  EyeOff,
  ArrowRight,
  CheckCircle2,
  XCircle,
  Loader2,
  LogOut,
  RefreshCw,
  UserCheck,
} from 'lucide-react';
import { ApprovedDoctor, OwnerSession } from '../types';

interface OwnerDoctorRecord extends ApprovedDoctor {
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  patientCount: number;
}

interface OwnerAuthStatus {
  configuredViaEnv: boolean;
  isClaimed: boolean;
  claimedOwnerName: string | null;
}

interface OwnerPortalViewProps {
  ownerSession: OwnerSession | null;
  onAuthenticated: (session: OwnerSession) => void;
  onSignOut: () => void;
  onDoctorsUpdated?: () => void;
}

export const OwnerPortalView: React.FC<OwnerPortalViewProps> = ({
  ownerSession,
  onAuthenticated,
  onSignOut,
  onDoctorsUpdated,
}) => {
  const [statusLoading, setStatusLoading] = useState(!ownerSession);
  const [authStatus, setAuthStatus] = useState<OwnerAuthStatus | null>(null);

  const [ownerName, setOwnerName] = useState('Website Owner');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Authenticated console state
  const [doctors, setDoctors] = useState<OwnerDoctorRecord[]>([]);
  const [totalAppointments, setTotalAppointments] = useState(0);
  const [loadingDoctors, setLoadingDoctors] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');

  useEffect(() => {
    if (ownerSession) {
      setStatusLoading(false);
      return;
    }
    let active = true;
    const loadStatus = async () => {
      try {
        const res = await fetch('/api/owner/auth/status');
        if (!res.ok) throw new Error('Unable to check owner portal status.');
        const data = (await res.json()) as OwnerAuthStatus;
        if (!active) return;
        setAuthStatus(data);
        if (data.claimedOwnerName) {
          setOwnerName(data.claimedOwnerName);
        }
      } catch (err) {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach owner portal.');
      } finally {
        if (active) setStatusLoading(false);
      }
    };
    void loadStatus();
    return () => {
      active = false;
    };
  }, [ownerSession]);

  const fetchOwnerDoctors = useCallback(async () => {
    if (!ownerSession) return;
    setLoadingDoctors(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/owner/doctors', {
        headers: { Authorization: `Bearer ${ownerSession.token}` },
      });
      if (res.status === 401) {
        onSignOut();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load doctor registrations.');
      }
      setDoctors(data.doctors || []);
      setTotalAppointments(Number(data.totalAppointments || 0));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load doctor list.');
    } finally {
      setLoadingDoctors(false);
    }
  }, [ownerSession, onSignOut]);

  useEffect(() => {
    if (ownerSession) {
      void fetchOwnerDoctors();
    }
  }, [ownerSession, fetchOwnerDoctors]);

  const isFirstRunOwnerSetup =
    authStatus !== null && !authStatus.configuredViaEnv && !authStatus.isClaimed;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (isFirstRunOwnerSetup) {
      if (!ownerName.trim() || ownerName.trim().length < 2) {
        setErrorMsg('Please enter the website owner name.');
        return;
      }
      if (passcode.length < 8) {
        setErrorMsg('Create an owner passcode with at least 8 characters.');
        return;
      }
      if (passcode !== confirmPasscode) {
        setErrorMsg('Passcodes do not match.');
        return;
      }
    } else if (!passcode) {
      setErrorMsg('Please enter the Website Owner passcode.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isFirstRunOwnerSetup
        ? '/api/owner/auth/claim'
        : '/api/owner/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerName: ownerName.trim(),
          ownerEmail: ownerEmail.trim(),
          passcode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Owner authentication failed.');
      }
      if (!data.token || !data.owner) {
        throw new Error('Server did not return a valid owner session.');
      }
      setPasscode('');
      setConfirmPasscode('');
      onAuthenticated({
        token: String(data.token),
        owner: {
          name: String(data.owner.name),
          email: String(data.owner.email),
        },
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to authenticate.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (doctorId: string, action: 'approve' | 'reject') => {
    if (!ownerSession) return;
    setActionBusyId(doctorId);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/owner/doctors/${encodeURIComponent(doctorId)}/${action}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerSession.token}` },
        }
      );
      if (res.status === 401) {
        onSignOut();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Could not ${action} doctor.`);
      }
      await fetchOwnerDoctors();
      onDoctorsUpdated?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setActionBusyId(null);
    }
  };

  if (!ownerSession) {
    return (
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="border-b border-slate-200 pb-5">
          <p className="text-xs font-medium text-teal-800">
            Restricted Website Administration · Doctor Verification &amp; Access Control
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance mt-1">
            Website Owner Portal
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Only the website owner can access this console to approve newly registered doctors or revoke active Doctor IDs.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="p-2.5 rounded-lg bg-slate-100 text-slate-900 w-fit">
                <UserCheck className="w-5 h-5" />
              </div>
              <h2 className="text-lg font-semibold text-slate-900">
                Owner-Only Doctor Approval Governance
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Every physician who registers in the Doctor Portal receives a pending Doctor ID. Doctors cannot sign in or appear in Vadodara patient booking lists until the Website Owner approves them here.
              </p>
              <div className="divide-y divide-slate-100 border-y border-slate-200 text-xs text-slate-600">
                <div className="py-3">
                  <p className="font-semibold text-slate-900">Strict Role Isolation</p>
                  <p className="mt-0.5">
                    Doctor credentials cannot access owner approval controls, and approved doctors can only view patients booked to their own Doctor ID.
                  </p>
                </div>
                <div className="py-3">
                  <p className="font-semibold text-slate-900">Instant Approval &amp; Revocation</p>
                  <p className="mt-0.5">
                    Approving enables immediate sign-in; revoking immediately terminates access for that Doctor ID.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
              <span>Owner passcode verified server-side; session token kept in memory only.</span>
            </div>
          </section>

          <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-center">
            {statusLoading ? (
              <div className="space-y-4 py-8" aria-busy="true">
                <div className="h-6 w-48 bg-slate-100 rounded animate-pulse" />
                <div className="h-10 w-full bg-slate-100 rounded-lg animate-pulse" />
                <div className="h-10 w-full bg-slate-100 rounded-lg animate-pulse" />
              </div>
            ) : (
              <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-4">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-800">
                    <LockKeyhole className="w-3.5 h-3.5" />
                    <span>
                      {isFirstRunOwnerSetup
                        ? 'First-Run Owner Setup'
                        : authStatus?.configuredViaEnv
                        ? 'Server Secret Configured'
                        : 'Claimed Owner Access'}
                    </span>
                  </span>
                  <h2 className="text-xl font-bold text-slate-900 mt-1">
                    {isFirstRunOwnerSetup
                      ? 'Set Up Website Owner Passcode'
                      : 'Website Owner Sign In'}
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    {isFirstRunOwnerSetup
                      ? 'Claim ownership of this deployment by setting your Website Owner passcode (or configure OWNER_PORTAL_PASSCODE in Settings > Secrets).'
                      : 'Enter the Website Owner passcode to review and approve doctor registrations.'}
                  </p>
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="bg-red-50 border border-red-200 text-red-900 rounded-lg px-3.5 py-2.5 text-xs font-medium"
                  >
                    {errorMsg}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label
                      htmlFor="owner-name"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Owner Name
                    </label>
                    <input
                      id="owner-name"
                      type="text"
                      required
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="Website Owner"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="owner-email"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Owner Email (Optional)
                    </label>
                    <input
                      id="owner-email"
                      type="email"
                      value={ownerEmail}
                      onChange={(e) => setOwnerEmail(e.target.value)}
                      placeholder="owner@clinic.in"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="owner-passcode"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    {isFirstRunOwnerSetup
                      ? 'Create Owner Passcode (min. 8 characters)'
                      : 'Owner Passcode'}
                  </label>
                  <div className="relative">
                    <input
                      id="owner-passcode"
                      type={showPasscode ? 'text' : 'password'}
                      required
                      minLength={isFirstRunOwnerSetup ? 8 : 1}
                      autoComplete={isFirstRunOwnerSetup ? 'new-password' : 'current-password'}
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder={
                        isFirstRunOwnerSetup
                          ? 'At least 8 characters'
                          : 'Enter owner passcode'
                      }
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

                {isFirstRunOwnerSetup && (
                  <div>
                    <label
                      htmlFor="owner-confirm"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Confirm Owner Passcode
                    </label>
                    <input
                      id="owner-confirm"
                      type={showPasscode ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={confirmPasscode}
                      onChange={(e) => setConfirmPasscode(e.target.value)}
                      placeholder="Re-enter owner passcode"
                      className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowRight className="w-4 h-4" />
                  )}
                  <span>
                    {submitting
                      ? 'Verifying...'
                      : isFirstRunOwnerSetup
                      ? 'Claim & Open Owner Portal'
                      : 'Sign In to Owner Portal'}
                  </span>
                </button>
              </form>
            )}
          </section>
        </div>
      </div>
    );
  }

  const pendingCount = doctors.filter((d) => d.status === 'pending').length;
  const approvedCount = doctors.filter((d) => d.status === 'approved').length;
  const rejectedCount = doctors.filter((d) => d.status === 'rejected').length;

  const filteredDoctors =
    filterTab === 'all' ? doctors : doctors.filter((d) => d.status === filterTab);

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-teal-800">
            Signed in as {ownerSession.owner.name} · {ownerSession.owner.email}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance mt-1">
            Website Owner Doctor Approvals
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Approve newly registered doctors before they can sign in to the Doctor Portal or receive patient appointments in Vadodara.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void fetchOwnerDoctors()}
            disabled={loadingDoctors}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:border-slate-300 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingDoctors ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:border-slate-300 hover:text-slate-900 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 text-red-900 rounded-xl px-4 py-3 text-xs font-medium"
        >
          {errorMsg}
        </div>
      )}

      {/* Summary Metrics Row (Clean Typographic Strip) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-2 sm:grid-cols-4 gap-6">
        <div>
          <p className="text-xs text-slate-500">Pending Approval</p>
          <p
            className={`text-2xl font-semibold font-mono tabular-nums mt-1 ${
              pendingCount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {pendingCount}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Approved Doctors</p>
          <p className="text-2xl font-semibold text-emerald-700 font-mono tabular-nums mt-1">
            {approvedCount}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Declined / Revoked</p>
          <p className="text-2xl font-semibold text-slate-700 font-mono tabular-nums mt-1">
            {rejectedCount}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Booked Cases</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {totalAppointments}
          </p>
        </div>
      </div>

      {/* Filter Bar & Doctor Registry Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Registered Doctors ({filteredDoctors.length})
          </h2>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'all', label: `All (${doctors.length})` },
                { id: 'pending', label: `Pending (${pendingCount})` },
                { id: 'approved', label: `Approved (${approvedCount})` },
                { id: 'rejected', label: `Declined (${rejectedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  filterTab === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filteredDoctors.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-800">
              No doctor registrations in this view
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              When a physician submits the New Doctor Sign Up form in the Doctor Portal, their Doctor ID will appear here for your approval.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredDoctors.map((doc) => {
              const busy = actionBusyId === doc.doctorId;
              return (
                <div
                  key={doc.doctorId}
                  className="px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-slate-900">
                        {doc.doctorId}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-sm font-semibold text-slate-900">
                        {doc.name}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span
                        className={`font-semibold capitalize ${
                          doc.status === 'approved'
                            ? 'text-emerald-700'
                            : doc.status === 'pending'
                            ? 'text-amber-700'
                            : 'text-red-700'
                        }`}
                      >
                        {doc.status === 'pending'
                          ? 'Pending Approval'
                          : doc.status === 'approved'
                          ? 'Approved'
                          : 'Declined / Revoked'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      {doc.specialty} · {doc.clinicName} · HPR/NMC:{' '}
                      <span className="font-mono">{doc.registrationId}</span> · Assigned Patients:{' '}
                      <span className="font-mono tabular-nums font-medium">
                        {doc.patientCount}
                      </span>
                    </p>
                    <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                      Registered {new Date(doc.createdAt).toLocaleString()}
                      {doc.reviewedAt
                        ? ` · Reviewed by ${doc.reviewedBy || 'Owner'} on ${new Date(
                            doc.reviewedAt
                          ).toLocaleString()}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {doc.status !== 'approved' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDecision(doc.doctorId, 'approve')}
                        className="px-3.5 py-2 text-xs font-medium bg-teal-700 text-white rounded-lg hover:bg-teal-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        <span>Approve Doctor</span>
                      </button>
                    )}

                    {doc.status !== 'rejected' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDecision(doc.doctorId, 'reject')}
                        className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-200 text-red-700 rounded-lg hover:border-red-300 hover:bg-red-50 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>
                          {doc.status === 'approved' ? 'Revoke Access' : 'Decline'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
