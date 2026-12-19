export type AppTab = 'intake' | 'booking' | 'medications' | 'doctor' | 'owner';

export type IntakeMode = 'allopathic' | 'ayush';

export interface LanguageOption {
  id: string;
  name: string;
  nativeLabel: string;
  ttsCode: string;
  scriptHint: string;
}

export interface PatientProfile {
  name: string;
  age: string;
  gender: 'Male' | 'Female' | 'Other';
  phone: string;
  abhaId: string;
  preferredLanguage: string;
  consentGranted: boolean;
}

export interface IntakeMessage {
  id: string;
  role: 'assistant' | 'patient';
  text: string;
  englishTranslation?: string;
  quickOptions?: string[];
  audioUrl?: string;
  timestamp: string;
}

export interface ExtractedMedication {
  name: string;
  dosage: string;
  frequency: string;
  timingNote: string;
}

export interface LabValue {
  testName: string;
  value: string;
  unit: string;
  referenceRange: string;
  isAbnormal: boolean;
}

export interface DigitizedDocument {
  id: string;
  fileName: string;
  uploadedAt: string;
  documentType: string;
  documentDate: string;
  summary: string;
  diagnoses: string[];
  medications: ExtractedMedication[];
  labValues: LabValue[];
}

export type SpecialtyCategory =
  | 'General Physician'
  | 'Cardiologist'
  | 'Pulmonologist'
  | 'Orthopedic Surgeon'
  | 'Neurologist'
  | 'Gastroenterologist'
  | 'Dermatologist'
  | 'ENT Specialist'
  | 'Gynecologist'
  | 'Pediatrician'
  | 'Ophthalmologist'
  | 'Ayurvedic Physician';

export interface ClinicalSummary {
  id: string;
  createdAt: string;
  language: string;
  mode: IntakeMode;
  chiefComplaint: string;
  hpi: string;
  pastMedicalSurgicalHistory: string;
  drugAndAllergyHistory: string;
  familyAndPersonalHistory: string;
  reviewOfSystems: string;
  ayushAssessment: string;
  priorInvestigationsSummary: string;
  redFlagAlert: {
    flagged: boolean;
    reason: string;
  };
  recommendedSpecialty: SpecialtyCategory;
  urgencyLevel: 'Routine' | 'Priority' | 'Urgent';
  nativeLanguageSummary: string;
  extractedMedications: ExtractedMedication[];
}

export interface VadodaraClinicPlace {
  id: string;
  name: string;
  address: string;
  location: { lat: number; lng: number };
  rating?: number;
  userRatingCount?: number;
  phoneNumber?: string;
  isOpenNow?: boolean;
  googleMapsUri?: string;
  primaryTypeLabel?: string;
  distanceMeters?: number;
}

export interface VadodaraOriginPoint {
  id: string;
  label: string;
  lat: number;
  lng: number;
}

export interface Appointment {
  id: string;
  doctorId: string;
  doctorName: string;
  createdAt: string;
  patient: PatientProfile;
  specialty: SpecialtyCategory;
  clinic: VadodaraClinicPlace;
  appointmentDate: string;
  timeSlot: string;
  status: 'Scheduled' | 'Summary Reviewed' | 'Completed';
  summarySentToDoctor: boolean;
  clinicalSummary: ClinicalSummary;
  digitizedDocs: DigitizedDocument[];
  vitalsSnapshot: VitalEntry[];
  doctorNotes?: string;
  reviewedBy?: string;
  reviewedAt?: string;
}

export interface MedicationReminder {
  id: string;
  name: string;
  dosage: string;
  times: string[]; // 24h HH:mm e.g. ['08:00', '20:00']
  mealTiming: 'Before Meal' | 'After Meal' | 'With Meal' | 'Anytime';
  notes: string;
  active: boolean;
  doseLogs: Record<string, 'taken' | 'snoozed'>; // key: YYYY-MM-DD_HH:mm
}

export interface VitalEntry {
  id: string;
  recordedAt: string;
  systolic: number;
  diastolic: number;
  heartRate: number;
  spo2?: number;
  tempF?: number;
  posture: 'Sitting' | 'Resting' | 'Standing';
  notes: string;
}

export interface ApprovedDoctor {
  doctorId: string;
  name: string;
  registrationId: string;
  specialty: SpecialtyCategory;
  clinicName: string;
}

export interface DoctorSession {
  token: string;
  doctor: ApprovedDoctor;
}

export interface OwnerSession {
  token: string;
  owner: {
    name: string;
    email: string;
  };
}

