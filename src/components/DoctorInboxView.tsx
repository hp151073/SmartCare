import React, { useState, useEffect, useCallback } from 'react';
import {
  Stethoscope,
  AlertTriangle,
  CheckCircle2,
  FileText,
  Pill,
  Plus,
  HeartPulse,
  LogOut,
  RefreshCw,
  Loader2,
  Save,
} from 'lucide-react';
import { Appointment, DoctorSession, ExtractedMedication } from '../types';

interface DoctorInboxViewProps {
  doctorSession: DoctorSession;
  onAddMedicationFromDoctor: (med: ExtractedMedication) => void;
  onGoToBooking: () => void;
  onSignOut: () => void;
  onSessionExpired: () => void;
}

export const DoctorInboxView: React.FC<DoctorInboxViewProps> = ({
  doctorSession,
  onAddMedicationFromDoctor,
  onGoToBooking,
  onSignOut,
  onSessionExpired,
}) => {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string>('');
  const [notesDraft, setNotesDraft] = useState<string>('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [notesSavedNotice, setNotesSavedNotice] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [rxName, setRxName] = useState('');
  const [rxDosage, setRxDosage] = useState('');
  const [rxFreq, setRxFreq] = useState('Twice daily (08:00, 20:00)');
  const [rxAddedNotice, setRxAddedNotice] = useState(false);

  const fetchScopedAppointments = useCallback(async () => {
    setLoading(true);
    setAuthNotice(null);
    try {
      const res = await fetch('/api/doctor/appointments', {
        headers: {
          Authorization: `Bearer ${doctorSession.token}`,
        },
      });
      if (res.status === 401 || res.status === 403) {
        onSessionExpired();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        appointments?: Appointment[];
        error?: string;
      };
      if (!res.ok) {
        setAuthNotice(data.error || 'Could not load your patient queue.');
        return;
      }
      const list = Array.isArray(data.appointments) ? data.appointments : [];
      setAppointments(list);
      setSelectedId((prev) =>
        prev && list.some((a) => a.id === prev) ? prev : list[0]?.id || ''
      );
    } catch {
      setAuthNotice('Unable to reach server for patient queue.');
    } finally {
      setLoading(false);
    }
  }, [doctorSession.token, onSessionExpired]);

  useEffect(() => {
    void fetchScopedAppointments();
  }, [fetchScopedAppointments]);

  const selectedAppointment =
    appointments.find((a) => a.id === selectedId) || appointments[0] || null;

  useEffect(() => {
    setNotesDraft(selectedAppointment?.doctorNotes || '');
  }, [selectedAppointment?.id, selectedAppointment?.doctorNotes]);

  const handleStatusChange = async (status: Appointment['status']) => {
    if (!selectedAppointment) return;
    setAuthNotice(null);
    setSavingStatus(true);
    try {
      const res = await fetch(`/api/doctor/appointments/${encodeURIComponent(selectedAppointment.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${doctorSession.token}`,
        },
        body: JSON.stringify({ status }),
      });
      if (res.status === 401 || res.status === 403) {
        onSessionExpired();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        appointment?: Appointment;
        error?: string;
      };
      if (!res.ok || !data.appointment) {
        setAuthNotice(data.error || 'Could not record status update.');
        return;
      }
      setAppointments((prev) =>
        prev.map((a) => (a.id === data.appointment!.id ? data.appointment! : a))
      );
    } catch {
      setAuthNotice('Unable to verify doctor session with server.');
    } finally {
      setSavingStatus(false);
    }
  };

  const handleSaveNotes = async () => {
    if (!selectedAppointment) return;
    setAuthNotice(null);
    setSavingNotes(true);
    try {
      const res = await fetch(`/api/doctor/appointments/${encodeURIComponent(selectedAppointment.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${doctorSession.token}`,
        },
        body: JSON.stringify({ doctorNotes: notesDraft }),
      });
      if (res.status === 401 || res.status === 403) {
        onSessionExpired();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        appointment?: Appointment;
        error?: string;
      };
      if (!res.ok || !data.appointment) {
        setAuthNotice(data.error || 'Could not save consultation notes.');
        return;
      }
      setAppointments((prev) =>
        prev.map((a) => (a.id === data.appointment!.id ? data.appointment! : a))
      );
      setNotesSavedNotice(true);
      setTimeout(() => setNotesSavedNotice(false), 2500);
    } catch {
      setAuthNotice('Unable to save consultation notes right now.');
    } finally {
      setSavingNotes(false);
    }
  };

  const handlePrescribe = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rxName.trim() || !rxDosage.trim()) return;
    onAddMedicationFromDoctor({
      name: rxName.trim(),
      dosage: rxDosage.trim(),
      frequency: rxFreq.trim(),
      timingNote: 'After Meal',
    });
    setRxName('');
    setRxDosage('');
    setRxAddedNotice(true);
    setTimeout(() => setRxAddedNotice(false), 3000);
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-teal-800">
            Doctor ID:{' '}
            <span className="font-mono font-semibold">{doctorSession.doctor.doctorId}</span> ·{' '}
            {doctorSession.doctor.name} · {doctorSession.doctor.specialty} ·{' '}
            <span className="font-mono">{doctorSession.doctor.registrationId}</span>
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance mt-1">
            Doctor Case Inbox &amp; Pre-Visit Summaries
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Private queue for {doctorSession.doctor.clinicName}. Only patients booked under Doctor ID{' '}
            <span className="font-mono font-semibold text-slate-800">
              {doctorSession.doctor.doctorId}
            </span>{' '}
            are visible here.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => void fetchScopedAppointments()}
            disabled={loading}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:border-slate-300 hover:text-slate-900 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Queue</span>
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:border-slate-300 hover:text-slate-900 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {authNotice && (
        <div
          role="alert"
          className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 text-xs text-amber-900"
        >
          {authNotice}
        </div>
      )}

      {loading && appointments.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <Loader2 className="w-6 h-6 animate-spin text-teal-700 mx-auto" />
          <p className="text-xs text-slate-600">
            Loading patients for Doctor ID {doctorSession.doctor.doctorId}...
          </p>
        </div>
      ) : appointments.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <Stethoscope className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-base font-semibold text-slate-900">
            No patients booked under {doctorSession.doctor.doctorId} yet
          </p>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Only appointments where the patient selected{' '}
            <span className="font-mono font-semibold text-slate-700">
              {doctorSession.doctor.doctorId}
            </span>{' '}
            in Book &amp; Map appear in this private inbox.
          </p>
          <button
            type="button"
            onClick={onGoToBooking}
            className="mt-2 px-4 py-2 text-sm font-medium bg-teal-700 text-white rounded-lg hover:bg-teal-800"
          >
            Go to Book &amp; Map
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 4 Columns: Incoming Patient Queue */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                My Patient Queue ({appointments.length})
              </h2>
              <span className="text-xs font-mono text-slate-500">
                {doctorSession.doctor.doctorId}
              </span>
            </div>
            <div className="divide-y divide-slate-100">
              {appointments.map((apt) => {
                const isSel = selectedAppointment?.id === apt.id;
                const urgency = apt.clinicalSummary.urgencyLevel;
                return (
                  <button
                    key={apt.id}
                    type="button"
                    onClick={() => setSelectedId(apt.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors space-y-1 ${
                      isSel ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {apt.patient.name}
                      </span>
                      <span
                        className={`text-xs font-semibold ${
                          urgency === 'Urgent'
                            ? 'text-red-700'
                            : urgency === 'Priority'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {urgency}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 truncate">
                      {apt.specialty} · {apt.clinic.name}
                    </p>
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
                      <span>
                        {apt.appointmentDate} · {apt.timeSlot}
                      </span>
                      <span>{apt.status}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right 8 Columns: Structured Physician Case View */}
          {selectedAppointment && (
            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              {/* Patient Header */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <p className="text-xs text-slate-500 font-mono">
                    ABHA: {selectedAppointment.patient.abhaId || 'Not linked'} · Intake Language: {selectedAppointment.clinicalSummary.language}
                  </p>
                  <h2 className="text-xl font-bold text-slate-900 mt-1">
                    {selectedAppointment.patient.name} ({selectedAppointment.patient.age}y, {selectedAppointment.patient.gender})
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {selectedAppointment.specialty} at{' '}
                    <span className="font-semibold text-slate-800">
                      {selectedAppointment.clinic.name}
                    </span>{' '}
                    · {selectedAppointment.appointmentDate} at{' '}
                    <span className="font-mono">
                      {selectedAppointment.timeSlot}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={savingStatus}
                    onClick={() => void handleStatusChange('Summary Reviewed')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors disabled:opacity-50 ${
                      selectedAppointment.status === 'Summary Reviewed'
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-teal-700'
                    }`}
                  >
                    Mark Reviewed
                  </button>
                  <button
                    type="button"
                    disabled={savingStatus}
                    onClick={() => void handleStatusChange('Completed')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors disabled:opacity-50 ${
                      selectedAppointment.status === 'Completed'
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-700'
                    }`}
                  >
                    Complete Visit
                  </button>
                </div>
              </div>

              {/* Red Flag Warning */}
              {selectedAppointment.clinicalSummary.redFlagAlert.flagged && (
                <div className="bg-red-50 border border-red-300 rounded-lg p-3.5 flex items-start gap-2.5 text-xs text-red-900">
                  <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Red-Flag Symptom Alert</p>
                    <p className="mt-0.5">
                      {selectedAppointment.clinicalSummary.redFlagAlert.reason}
                    </p>
                  </div>
                </div>
              )}

              {/* Standard Clinical Format Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-sm">
                <div className="md:col-span-2">
                  <h3 className="text-xs font-semibold text-slate-500">
                    Chief Complaint
                  </h3>
                  <p className="text-slate-900 font-medium mt-1">
                    {selectedAppointment.clinicalSummary.chiefComplaint}
                  </p>
                </div>

                <div className="md:col-span-2">
                  <h3 className="text-xs font-semibold text-slate-500">
                    History of Present Illness (HPI / SOCRATES)
                  </h3>
                  <p className="text-slate-800 mt-1 leading-relaxed">
                    {selectedAppointment.clinicalSummary.hpi}
                  </p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500">
                    Past Medical & Surgical History
                  </h3>
                  <p className="text-slate-800 mt-1">
                    {selectedAppointment.clinicalSummary.pastMedicalSurgicalHistory}
                  </p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500">
                    Drug & Allergy History
                  </h3>
                  <p className="text-slate-800 mt-1">
                    {selectedAppointment.clinicalSummary.drugAndAllergyHistory}
                  </p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500">
                    Family & Personal History
                  </h3>
                  <p className="text-slate-800 mt-1">
                    {selectedAppointment.clinicalSummary.familyAndPersonalHistory}
                  </p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500">
                    Review of Systems (ROS)
                  </h3>
                  <p className="text-slate-800 mt-1">
                    {selectedAppointment.clinicalSummary.reviewOfSystems}
                  </p>
                </div>

                {selectedAppointment.clinicalSummary.mode === 'ayush' && (
                  <div className="md:col-span-2 pt-3 border-t border-slate-100">
                    <h3 className="text-xs font-semibold text-slate-500">
                      AYUSH / Dashavidha Pariksha Assessment
                    </h3>
                    <p className="text-slate-800 mt-1">
                      {selectedAppointment.clinicalSummary.ayushAssessment}
                    </p>
                  </div>
                )}
              </div>

              {/* Vitals Snapshot */}
              {selectedAppointment.vitalsSnapshot.length > 0 && (
                <div className="pt-4 border-t border-slate-200 space-y-2">
                  <h3 className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5">
                    <HeartPulse className="w-4 h-4 text-teal-700" />
                    <span>Recent Patient Vitals Snapshot</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {selectedAppointment.vitalsSnapshot.map((v) => (
                      <div
                        key={v.id}
                        className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs font-mono tabular-nums"
                      >
                        <p className="text-slate-500">
                          {new Date(v.recordedAt).toLocaleDateString()}
                        </p>
                        <p className="text-slate-900 font-semibold mt-0.5">
                          BP {v.systolic}/{v.diastolic} mmHg · HR {v.heartRate} BPM
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Digitized Prior Documents */}
              {selectedAppointment.digitizedDocs.length > 0 && (
                <div className="pt-4 border-t border-slate-200 space-y-2">
                  <h3 className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-teal-700" />
                    <span>Digitized Prior Investigations & Prescriptions</span>
                  </h3>
                  {selectedAppointment.digitizedDocs.map((doc) => (
                    <div
                      key={doc.id}
                      className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1"
                    >
                      <p className="font-semibold text-slate-900">
                        {doc.fileName} ({doc.documentType} · {doc.documentDate})
                      </p>
                      <p className="text-slate-700">{doc.summary}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Physician Consultation Notes & Quick Prescribe to Patient Reminders */}
              <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Physician Assessment & Notes
                  </label>
                  <textarea
                    rows={4}
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Enter examination findings, diagnosis, or follow-up instructions..."
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={savingNotes}
                      onClick={() => void handleSaveNotes()}
                      className="px-3 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-lg hover:bg-teal-800 disabled:opacity-50 inline-flex items-center gap-1.5"
                    >
                      {savingNotes ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>Save Notes</span>
                    </button>
                    {notesSavedNotice && (
                      <span className="text-xs text-emerald-700 font-medium inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Saved</span>
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-700 mb-1.5 inline-flex items-center gap-1.5">
                    <Pill className="w-3.5 h-3.5 text-teal-700" />
                    <span>Prescribe & Push to Patient Medication Reminders</span>
                  </h3>
                  <form onSubmit={handlePrescribe} className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        value={rxName}
                        onChange={(e) => setRxName(e.target.value)}
                        placeholder="Medicine name"
                        className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                      />
                      <input
                        type="text"
                        required
                        value={rxDosage}
                        onChange={(e) => setRxDosage(e.target.value)}
                        placeholder="Dosage (e.g. 500mg)"
                        className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                      />
                    </div>
                    <input
                      type="text"
                      value={rxFreq}
                      onChange={(e) => setRxFreq(e.target.value)}
                      placeholder="Schedule (e.g. 08:00, 20:00)"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="submit"
                        className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add to Patient Reminders</span>
                      </button>
                      {rxAddedNotice && (
                        <span className="text-xs text-emerald-700 font-medium inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Synced</span>
                        </span>
                      )}
                    </div>
                  </form>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
