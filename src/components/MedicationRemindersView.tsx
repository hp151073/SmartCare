import React, { useState } from 'react';
import {
  Bell,
  BellRing,
  Check,
  Clock,
  Plus,
  Trash2,
  Volume2,
  AlarmClock,
} from 'lucide-react';
import {
  ClinicalSummary,
  ExtractedMedication,
  MedicationReminder,
} from '../types';

interface MedicationRemindersViewProps {
  medications: MedicationReminder[];
  onChangeMedications: React.Dispatch<
    React.SetStateAction<MedicationReminder[]>
  >;
  summary: ClinicalSummary | null;
  onImportFromSummary: (meds: ExtractedMedication[]) => void;
  onPlayChime: () => void;
}

export function getTodayKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDoseState(
  timeStr: string,
  loggedState: 'taken' | 'snoozed' | undefined
): 'Taken' | 'Snoozed' | 'Due Now' | 'Missed / Overdue' | 'Upcoming' {
  if (loggedState === 'taken') return 'Taken';
  if (loggedState === 'snoozed') return 'Snoozed';

  const [hh, mm] = timeStr.split(':').map(Number);
  const now = new Date();
  const scheduled = new Date();
  scheduled.setHours(hh || 0, mm || 0, 0, 0);

  const diffMins = (now.getTime() - scheduled.getTime()) / 60000;
  if (diffMins >= -15 && diffMins <= 60) return 'Due Now';
  if (diffMins > 60) return 'Missed / Overdue';
  return 'Upcoming';
}

export const MedicationRemindersView: React.FC<
  MedicationRemindersViewProps
> = ({
  medications,
  onChangeMedications,
  summary,
  onImportFromSummary,
  onPlayChime,
}) => {
  const [name, setName] = useState('');
  const [dosage, setDosage] = useState('');
  const [timesInput, setTimesInput] = useState('08:00, 20:00');
  const [mealTiming, setMealTiming] =
    useState<MedicationReminder['mealTiming']>('After Meal');
  const [notes, setNotes] = useState('');
  const [notifStatus, setNotifStatus] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  const todayKey = getTodayKey();

  const requestBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    const perm = await Notification.requestPermission();
    setNotifStatus(perm);
    if (perm === 'granted') {
      new Notification('SmartCare Medication Alerts Enabled', {
        body: 'You will receive timely reminders for your prescribed doses.',
      });
    }
  };

  const handleAddMedication = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !dosage.trim()) return;

    const parsedTimes = timesInput
      .split(',')
      .map((t) => t.trim())
      .filter((t) => /^\d{1,2}:\d{2}$/.test(t))
      .map((t) => {
        const [h, m] = t.split(':');
        return `${h.padStart(2, '0')}:${m}`;
      });

    const finalTimes = parsedTimes.length > 0 ? parsedTimes : ['08:00'];

    const newMed: MedicationReminder = {
      id: `med-${Date.now()}`,
      name: name.trim(),
      dosage: dosage.trim(),
      times: finalTimes,
      mealTiming,
      notes: notes.trim(),
      active: true,
      doseLogs: {},
    };

    onChangeMedications((prev) => [newMed, ...prev]);
    setName('');
    setDosage('');
    setNotes('');
  };

  const markDose = (
    medId: string,
    timeStr: string,
    status: 'taken' | 'snoozed'
  ) => {
    const logKey = `${todayKey}_${timeStr}`;
    onChangeMedications((prev) =>
      prev.map((med) =>
        med.id === medId
          ? {
              ...med,
              doseLogs: {
                ...med.doseLogs,
                [logKey]: status,
              },
            }
          : med
      )
    );
  };

  const toggleActive = (medId: string) => {
    onChangeMedications((prev) =>
      prev.map((med) =>
        med.id === medId ? { ...med, active: !med.active } : med
      )
    );
  };

  const removeMed = (medId: string) => {
    onChangeMedications((prev) => prev.filter((m) => m.id !== medId));
  };

  // Build chronological today's schedule
  const todaySchedule = medications
    .filter((m) => m.active)
    .flatMap((med) =>
      med.times.map((timeStr) => {
        const logKey = `${todayKey}_${timeStr}`;
        const logged = med.doseLogs[logKey];
        return {
          med,
          timeStr,
          state: getDoseState(timeStr, logged),
        };
      })
    )
    .sort((a, b) => a.timeStr.localeCompare(b.timeStr));

  const takenCount = todaySchedule.filter((s) => s.state === 'Taken').length;
  const dueCount = todaySchedule.filter((s) => s.state === 'Due Now').length;
  const adherencePct =
    todaySchedule.length > 0
      ? Math.round((takenCount / todaySchedule.length) * 100)
      : 100;

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-teal-800">
            Daily Prescription Adherence · Automated On-Time Alerts
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance mt-1">
            Medication Reminders & Schedule
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Stay on track with prescribed dosages. Receive visual, chime, and browser alerts right when each dose is due.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onPlayChime}
            className="px-3.5 py-2 text-xs font-medium border border-slate-200 bg-white text-slate-800 rounded-lg hover:border-teal-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Volume2 className="w-3.5 h-3.5 text-teal-700" />
            <span>Test Alert Chime</span>
          </button>

          {notifStatus !== 'unsupported' && notifStatus !== 'granted' && (
            <button
              type="button"
              onClick={() => void requestBrowserNotifications()}
              className="px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Enable Browser Alerts</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Scheduled Today</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 mt-1 tabular-nums">
            {todaySchedule.length} doses
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Due Now</p>
          <p
            className={`font-mono text-2xl font-semibold mt-1 tabular-nums ${
              dueCount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {dueCount} due
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Taken Today</p>
          <p className="font-mono text-2xl font-semibold text-emerald-700 mt-1 tabular-nums">
            {takenCount} / {todaySchedule.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Today&apos;s Adherence</p>
          <p className="font-mono text-2xl font-semibold text-teal-800 mt-1 tabular-nums">
            {adherencePct}%
          </p>
        </div>
      </div>

      {/* Import from AI Summary Prompt */}
      {summary && summary.extractedMedications.length > 0 && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-teal-950">
            <p className="font-semibold">
              {summary.extractedMedications.length} medication(s) detected in your recent Case Summary
            </p>
            <p className="text-teal-800 mt-0.5">
              {summary.extractedMedications.map((m) => m.name).join(', ')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onImportFromSummary(summary.extractedMedications)}
            className="px-3.5 py-2 text-xs font-medium bg-teal-700 text-white rounded-lg hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            Import into Schedule
          </button>
        </div>
      )}

      {/* Main Grid: Today's Dose Timeline + Add Medication Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Columns: Today's Dose Timeline */}
        <div className="lg:col-span-7 space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Today&apos;s Dose Timeline
                </h2>
                <p className="text-xs text-slate-500 font-mono">
                  {todayKey}
                </p>
              </div>
              <span className="text-xs text-slate-500">
                Mark each dose as taken on time
              </span>
            </div>

            {todaySchedule.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No active medication doses scheduled. Add a prescription on the right.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {todaySchedule.map(({ med, timeStr, state }) => {
                  const statusColor =
                    state === 'Taken'
                      ? 'text-emerald-700'
                      : state === 'Due Now'
                      ? 'text-amber-700'
                      : state === 'Missed / Overdue'
                      ? 'text-red-700'
                      : 'text-slate-600';

                  return (
                    <div
                      key={`${med.id}-${timeStr}`}
                      className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="flex items-start gap-4">
                        <div className="font-mono text-sm font-semibold text-slate-900 pt-0.5 tabular-nums w-14 shrink-0">
                          {timeStr}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">
                              {med.name}
                            </span>
                            <span className="text-xs font-mono text-slate-600">
                              {med.dosage}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {med.mealTiming}
                            {med.notes ? ` · ${med.notes}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 self-end sm:self-auto shrink-0">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${statusColor}`}
                        >
                          {state === 'Due Now' && (
                            <BellRing className="w-3.5 h-3.5" />
                          )}
                          {state === 'Taken' && <Check className="w-3.5 h-3.5" />}
                          {state === 'Upcoming' && (
                            <Clock className="w-3.5 h-3.5" />
                          )}
                          {state === 'Snoozed' && (
                            <AlarmClock className="w-3.5 h-3.5" />
                          )}
                          <span>{state}</span>
                        </span>

                        {state !== 'Taken' && (
                          <>
                            <button
                              type="button"
                              onClick={() => markDose(med.id, timeStr, 'taken')}
                              className="px-3 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-lg hover:bg-teal-800 whitespace-nowrap"
                            >
                              Mark Taken
                            </button>
                            {state !== 'Snoozed' && (
                              <button
                                type="button"
                                onClick={() =>
                                  markDose(med.id, timeStr, 'snoozed')
                                }
                                className="px-2.5 py-1.5 text-xs font-medium border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                              >
                                Snooze
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* All Prescribed Medications List */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                Active Prescription List ({medications.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-100">
              {medications.map((med) => (
                <div
                  key={med.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-4"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {med.name}{' '}
                      <span className="font-mono text-xs font-normal text-slate-600">
                        {med.dosage}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 font-mono">
                      Times: {med.times.join(', ')} · {med.mealTiming}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleActive(med.id)}
                      className={`px-2.5 py-1 text-xs font-medium border rounded-md ${
                        med.active
                          ? 'border-teal-700 text-teal-800 bg-teal-50'
                          : 'border-slate-200 text-slate-500'
                      }`}
                    >
                      {med.active ? 'Active' : 'Paused'}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeMed(med.id)}
                      aria-label={`Delete ${med.name}`}
                      className="p-1.5 text-slate-400 hover:text-red-600 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Right 5 Columns: Add Prescribed Medication Form */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">
            Add Prescribed Medication
          </h2>
          <form onSubmit={handleAddMedication} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Medicine Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Telmisartan"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Dosage
                </label>
                <input
                  type="text"
                  required
                  value={dosage}
                  onChange={(e) => setDosage(e.target.value)}
                  placeholder="e.g. 40 mg"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Meal Timing
                </label>
                <select
                  value={mealTiming}
                  onChange={(e) =>
                    setMealTiming(
                      e.target.value as MedicationReminder['mealTiming']
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-700"
                >
                  <option value="Before Meal">Before Meal</option>
                  <option value="After Meal">After Meal</option>
                  <option value="With Meal">With Meal</option>
                  <option value="Anytime">Anytime</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Reminder Times (24h HH:MM, comma-separated)
              </label>
              <input
                type="text"
                value={timesInput}
                onChange={(e) => setTimesInput(e.target.value)}
                placeholder="08:00, 14:00, 21:00"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Doctor Instructions / Notes
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional note from prescription..."
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>

            <button
              type="submit"
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors inline-flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>Save Medication Reminder</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
};
