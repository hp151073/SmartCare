import { useState, useEffect, useRef, useCallback } from 'react';
import { BellRing, Check, X } from 'lucide-react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  AppTab,
  Appointment,
  ClinicalSummary,
  DigitizedDocument,
  DoctorSession,
  ExtractedMedication,
  IntakeMessage,
  IntakeMode,
  MedicationReminder,
  OwnerSession,
  PatientProfile,
} from './types';
import {
  loadAppointments,
  loadMedications,
  loadProfile,
  saveAppointments,
  saveMedications,
  saveProfile,
} from './utils/storage';
import { TopNav } from './components/TopNav';
import { SmartCareLogo } from './components/SmartCareLogo';
import { CaseIntakeView } from './components/CaseIntakeView';
import { VadodaraBookingMapView } from './components/VadodaraBookingMapView';
import {
  MedicationRemindersView,
  getDoseState,
  getTodayKey,
} from './components/MedicationRemindersView';
import { DoctorInboxView } from './components/DoctorInboxView';
import { DoctorLoginView } from './components/DoctorLoginView';
import { OwnerPortalView } from './components/OwnerPortalView';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) || '';

function extractScheduleTimes(frequencyStr: string): string[] {
  const explicitTimes = frequencyStr.match(/\b\d{1,2}:\d{2}\b/g);
  if (explicitTimes && explicitTimes.length > 0) {
    return explicitTimes.map((t) => {
      const [h, m] = t.split(':');
      return `${h.padStart(2, '0')}:${m}`;
    });
  }
  const lower = frequencyStr.toLowerCase();
  if (lower.includes('three') || lower.includes('thrice') || lower.includes('tds') || lower.includes('tid')) {
    return ['08:00', '14:00', '20:00'];
  }
  if (lower.includes('twice') || lower.includes('bd') || lower.includes('bid')) {
    return ['08:00', '20:00'];
  }
  if (lower.includes('night') || lower.includes('bedtime') || lower.includes('hs')) {
    return ['21:30'];
  }
  return ['08:30'];
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('intake');
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  const [profile, setProfile] = useState<PatientProfile>(() => loadProfile());
  const [mode, setMode] = useState<IntakeMode>('allopathic');
  const [messages, setMessages] = useState<IntakeMessage[]>([]);
  const [digitizedDocs, setDigitizedDocs] = useState<DigitizedDocument[]>([]);
  const [summary, setSummary] = useState<ClinicalSummary | null>(null);

  const [appointments, setAppointments] = useState<Appointment[]>(() =>
    loadAppointments()
  );
  const [medications, setMedications] = useState<MedicationReminder[]>(() =>
    loadMedications()
  );
  // Doctor and Owner session tokens are kept strictly in React memory (never persisted in localStorage)
  const [doctorSession, setDoctorSession] = useState<DoctorSession | null>(null);
  const [ownerSession, setOwnerSession] = useState<OwnerSession | null>(null);

  const [dismissedReminderKeys, setDismissedReminderKeys] = useState<
    Record<string, boolean>
  >({});
  const notifiedKeysRef = useRef<Record<string, boolean>>({});

  // Persist changes
  useEffect(() => {
    saveProfile(profile);
  }, [profile]);

  useEffect(() => {
    saveAppointments(appointments);
  }, [appointments]);

  useEffect(() => {
    saveMedications(medications);
  }, [medications]);

  // Listen for Google Maps Platform Demo Key quota events
  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () =>
      window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  const playReminderChime = useCallback(() => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      [523.25, 659.25].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.18);
        gain.gain.setValueAtTime(0.08, now + idx * 0.18);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.18 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.18);
        osc.stop(now + idx * 0.18 + 0.36);
      });
    } catch {
      // Ignore audio context autoplay restrictions
    }
  }, []);

  // Compute due doses right now
  const todayKey = getTodayKey();
  const dueDoses = medications
    .filter((m) => m.active)
    .flatMap((med) =>
      med.times.map((timeStr) => {
        const logKey = `${todayKey}_${timeStr}`;
        const state = getDoseState(timeStr, med.doseLogs[logKey]);
        return { med, timeStr, logKey, state };
      })
    )
    .filter((item) => item.state === 'Due Now');

  const activeAlertDose = dueDoses.find(
    (d) => !dismissedReminderKeys[`${d.med.id}_${d.logKey}`]
  );

  // Trigger browser notification + chime once per due dose when active
  useEffect(() => {
    if (!activeAlertDose) return;
    const uniqueKey = `${activeAlertDose.med.id}_${activeAlertDose.logKey}`;
    if (notifiedKeysRef.current[uniqueKey]) return;
    notifiedKeysRef.current[uniqueKey] = true;

    playReminderChime();

    if (
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      new Notification(
        `Medication Due: ${activeAlertDose.med.name} (${activeAlertDose.med.dosage})`,
        {
          body: `Scheduled at ${activeAlertDose.timeStr} · ${activeAlertDose.med.mealTiming}`,
        }
      );
    }
  }, [activeAlertDose, playReminderChime]);

  const handleMarkDueTaken = (medId: string, logKey: string) => {
    setMedications((prev) =>
      prev.map((m) =>
        m.id === medId
          ? { ...m, doseLogs: { ...m.doseLogs, [logKey]: 'taken' } }
          : m
      )
    );
  };

  const handleAddMedications = (extracted: ExtractedMedication[]) => {
    setMedications((prev) => {
      const existingNames = new Set(prev.map((m) => m.name.toLowerCase()));
      const additions: MedicationReminder[] = extracted
        .filter((em) => em.name && !existingNames.has(em.name.toLowerCase()))
        .map((em, i) => ({
          id: `med-${Date.now()}-${i}`,
          name: em.name,
          dosage: em.dosage || 'As prescribed',
          times: extractScheduleTimes(em.frequency || ''),
          mealTiming: em.timingNote.toLowerCase().includes('before')
            ? 'Before Meal'
            : 'After Meal',
          notes: `${em.frequency} ${em.timingNote}`.trim(),
          active: true,
          doseLogs: {},
        }));
      return [...additions, ...prev];
    });
  };

  const handleNewCase = () => {
    setMessages([]);
    setDigitizedDocs([]);
    setSummary(null);
    setActiveTab('intake');
  };

  const handleDoctorSignOut = async () => {
    const token = doctorSession?.token;
    setDoctorSession(null);
    if (token) {
      try {
        await fetch('/api/doctor/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Ignore network errors during logout cleanup
      }
    }
  };

  const handleOwnerSignOut = async () => {
    const token = ownerSession?.token;
    setOwnerSession(null);
    if (token) {
      try {
        await fetch('/api/owner/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Ignore network errors during logout cleanup
      }
    }
  };

  const appShell = (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Tier 1/2 Google Maps Demo Key Quota Banner */}
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onNewCase={handleNewCase}
        dueMedCount={dueDoses.length}
      />

      {/* In-App On-Time Medication Reminder Bar */}
      {activeAlertDose && (
        <div
          role="status"
          className="bg-teal-900 text-white px-4 sm:px-6 lg:px-8 py-2.5 border-b border-teal-800"
        >
          <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5">
              <BellRing className="w-4 h-4 text-teal-300 shrink-0" />
              <span>
                <strong>Medication Due Now ({activeAlertDose.timeStr}):</strong>{' '}
                {activeAlertDose.med.name} {activeAlertDose.med.dosage} ·{' '}
                {activeAlertDose.med.mealTiming}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  handleMarkDueTaken(
                    activeAlertDose.med.id,
                    activeAlertDose.logKey
                  )
                }
                className="px-3 py-1 bg-white text-teal-950 font-semibold rounded-md hover:bg-teal-50 inline-flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Mark Taken</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('medications')}
                className="px-2.5 py-1 border border-teal-700 text-teal-100 rounded-md hover:bg-teal-800"
              >
                View Schedule
              </button>
              <button
                type="button"
                aria-label="Dismiss reminder"
                onClick={() =>
                  setDismissedReminderKeys((prev) => ({
                    ...prev,
                    [`${activeAlertDose.med.id}_${activeAlertDose.logKey}`]:
                      true,
                  }))
                }
                className="p-1 text-teal-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="flex-1">
        {activeTab === 'intake' && (
          <CaseIntakeView
            profile={profile}
            onUpdateProfile={setProfile}
            mode={mode}
            onChangeMode={setMode}
            messages={messages}
            onChangeMessages={setMessages}
            digitizedDocs={digitizedDocs}
            onChangeDigitizedDocs={setDigitizedDocs}
            summary={summary}
            onChangeSummary={setSummary}
            vitals={[]}
            onProceedToBooking={() => setActiveTab('booking')}
            onAddMedicationsToReminders={handleAddMedications}
          />
        )}

        {activeTab === 'booking' && (
          <VadodaraBookingMapView
            profile={profile}
            summary={summary}
            digitizedDocs={digitizedDocs}
            vitals={[]}
            appointments={appointments}
            onBookAppointment={(apt) =>
              setAppointments((prev) => [apt, ...prev])
            }
            onGoToIntake={() => setActiveTab('intake')}
            onGoToDoctorInbox={() => setActiveTab('doctor')}
            onGoToOwnerPortal={() => setActiveTab('owner')}
          />
        )}

        {activeTab === 'medications' && (
          <MedicationRemindersView
            medications={medications}
            onChangeMedications={setMedications}
            summary={summary}
            onImportFromSummary={handleAddMedications}
            onPlayChime={playReminderChime}
          />
        )}

        {activeTab === 'doctor' && (
          doctorSession ? (
            <DoctorInboxView
              doctorSession={doctorSession}
              onAddMedicationFromDoctor={(med) => handleAddMedications([med])}
              onGoToBooking={() => setActiveTab('booking')}
              onSignOut={() => void handleDoctorSignOut()}
              onSessionExpired={() => setDoctorSession(null)}
            />
          ) : (
            <DoctorLoginView
              onAuthenticated={(session) => setDoctorSession(session)}
              onBackToIntake={() => setActiveTab('intake')}
              onOpenOwnerPortal={() => setActiveTab('owner')}
            />
          )
        )}

        {activeTab === 'owner' && (
          <OwnerPortalView
            ownerSession={ownerSession}
            onAuthenticated={(session) => setOwnerSession(session)}
            onSignOut={() => void handleOwnerSignOut()}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white py-4 px-4 sm:px-6 lg:px-8 text-xs text-slate-500">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <SmartCareLogo size="sm" showWordmark={false} />
            <span>
              SmartCare Clinical Intake · Vadodara Specialist Care & Patient History Platform
            </span>
          </span>
          <span>
            Summaries are pre-visit clinical drafts for physician review, not an autonomous diagnosis.
          </span>
        </div>
      </footer>
    </div>
  );

  if (!MAPS_API_KEY) {
    return appShell;
  }

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      language="en"
      region="IN"
      libraries={['places', 'routes', 'marker']}
    >
      {appShell}
    </APIProvider>
  );
}
