import { Appointment, MedicationReminder, PatientProfile, VitalEntry } from '../types';

const KEYS = {
  PROFILE: 'pranasetu_profile_v1',
  APPOINTMENTS: 'pranasetu_appointments_v1',
  MEDICATIONS: 'pranasetu_medications_v1',
  VITALS: 'pranasetu_vitals_v1',
};

export const DEFAULT_PROFILE: PatientProfile = {
  name: 'Rameshbhai Patel',
  age: '54',
  gender: 'Male',
  phone: '+91 98250 41290',
  abhaId: '91-4820-3194-7712',
  preferredLanguage: 'gujarati',
  consentGranted: false,
};

function makeDateOffset(daysAgo: number, hour = 8, minute = 30): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

export const INITIAL_MEDICATIONS: MedicationReminder[] = [
  {
    id: 'med-1',
    name: 'Amlodipine',
    dosage: '5 mg',
    times: ['08:00'],
    mealTiming: 'After Meal',
    notes: 'For blood pressure control — take with a glass of water',
    active: true,
    doseLogs: {},
  },
  {
    id: 'med-2',
    name: 'Metformin SR',
    dosage: '500 mg',
    times: ['08:30', '20:30'],
    mealTiming: 'With Meal',
    notes: 'Glycemic maintenance with breakfast and dinner',
    active: true,
    doseLogs: {},
  },
  {
    id: 'med-3',
    name: 'Atorvastatin',
    dosage: '10 mg',
    times: ['21:30'],
    mealTiming: 'After Meal',
    notes: 'Evening lipid management',
    active: true,
    doseLogs: {},
  },
];

export const INITIAL_VITALS: VitalEntry[] = [
  {
    id: 'vit-6',
    recordedAt: makeDateOffset(6, 8, 15),
    systolic: 136,
    diastolic: 86,
    heartRate: 78,
    spo2: 98,
    tempF: 98.4,
    posture: 'Sitting',
    notes: 'Morning reading before breakfast',
  },
  {
    id: 'vit-5',
    recordedAt: makeDateOffset(5, 8, 20),
    systolic: 132,
    diastolic: 84,
    heartRate: 76,
    spo2: 98,
    tempF: 98.2,
    posture: 'Sitting',
    notes: 'Calm resting state',
  },
  {
    id: 'vit-4',
    recordedAt: makeDateOffset(4, 9, 0),
    systolic: 138,
    diastolic: 88,
    heartRate: 82,
    spo2: 97,
    tempF: 98.6,
    posture: 'Sitting',
    notes: 'Mild work stress',
  },
  {
    id: 'vit-3',
    recordedAt: makeDateOffset(3, 8, 10),
    systolic: 129,
    diastolic: 82,
    heartRate: 74,
    spo2: 99,
    tempF: 98.1,
    posture: 'Resting',
    notes: 'Post 20 min morning walk',
  },
  {
    id: 'vit-2',
    recordedAt: makeDateOffset(2, 8, 30),
    systolic: 126,
    diastolic: 80,
    heartRate: 72,
    spo2: 98,
    tempF: 98.3,
    posture: 'Sitting',
    notes: 'Regular morning check',
  },
  {
    id: 'vit-1',
    recordedAt: makeDateOffset(1, 8, 25),
    systolic: 124,
    diastolic: 79,
    heartRate: 71,
    spo2: 99,
    tempF: 98.4,
    posture: 'Sitting',
    notes: 'Took Amlodipine on time',
  },
];

export function loadProfile(): PatientProfile {
  try {
    const raw = localStorage.getItem(KEYS.PROFILE);
    if (!raw) return DEFAULT_PROFILE;
    return { ...DEFAULT_PROFILE, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PROFILE;
  }
}

export function saveProfile(profile: PatientProfile): void {
  localStorage.setItem(KEYS.PROFILE, JSON.stringify(profile));
}

export function loadAppointments(): Appointment[] {
  try {
    const raw = localStorage.getItem(KEYS.APPOINTMENTS);
    if (!raw) return [];
    return JSON.parse(raw) as Appointment[];
  } catch {
    return [];
  }
}

export function saveAppointments(items: Appointment[]): void {
  localStorage.setItem(KEYS.APPOINTMENTS, JSON.stringify(items));
}

export function loadMedications(): MedicationReminder[] {
  try {
    const raw = localStorage.getItem(KEYS.MEDICATIONS);
    if (!raw) return INITIAL_MEDICATIONS;
    return JSON.parse(raw) as MedicationReminder[];
  } catch {
    return INITIAL_MEDICATIONS;
  }
}

export function saveMedications(items: MedicationReminder[]): void {
  localStorage.setItem(KEYS.MEDICATIONS, JSON.stringify(items));
}

export function loadVitals(): VitalEntry[] {
  try {
    const raw = localStorage.getItem(KEYS.VITALS);
    if (!raw) return INITIAL_VITALS;
    return JSON.parse(raw) as VitalEntry[];
  } catch {
    return INITIAL_VITALS;
  }
}

export function saveVitals(items: VitalEntry[]): void {
  localStorage.setItem(KEYS.VITALS, JSON.stringify(items));
}
