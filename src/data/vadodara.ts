import { LanguageOption, SpecialtyCategory, VadodaraOriginPoint } from '../types';

export const NATIVE_LANGUAGES: LanguageOption[] = [
  {
    id: 'gujarati',
    name: 'Gujarati',
    nativeLabel: 'ગુજરાતી (Gujarati)',
    ttsCode: 'gu-IN',
    scriptHint: 'Gujarati script (ગુજરાતી)',
  },
  {
    id: 'hindi',
    name: 'Hindi',
    nativeLabel: 'हिन्दी (Hindi)',
    ttsCode: 'hi-IN',
    scriptHint: 'Hindi Devanagari script (हिन्दी)',
  },
  {
    id: 'english',
    name: 'English',
    nativeLabel: 'English',
    ttsCode: 'en-IN',
    scriptHint: 'Simple clear English',
  },
  {
    id: 'marathi',
    name: 'Marathi',
    nativeLabel: 'मराठी (Marathi)',
    ttsCode: 'mr-IN',
    scriptHint: 'Marathi Devanagari script (मराठी)',
  },
  {
    id: 'bengali',
    name: 'Bengali',
    nativeLabel: 'বাংলা (Bengali)',
    ttsCode: 'bn-IN',
    scriptHint: 'Bengali script (বাংলা)',
  },
  {
    id: 'tamil',
    name: 'Tamil',
    nativeLabel: 'தமிழ் (Tamil)',
    ttsCode: 'ta-IN',
    scriptHint: 'Tamil script (தமிழ்)',
  },
  {
    id: 'telugu',
    name: 'Telugu',
    nativeLabel: 'తెలుగు (Telugu)',
    ttsCode: 'te-IN',
    scriptHint: 'Telugu script (తెలుగు)',
  },
];

export const SPECIALTY_CATEGORIES: SpecialtyCategory[] = [
  'General Physician',
  'Cardiologist',
  'Pulmonologist',
  'Orthopedic Surgeon',
  'Neurologist',
  'Gastroenterologist',
  'Dermatologist',
  'ENT Specialist',
  'Gynecologist',
  'Pediatrician',
  'Ophthalmologist',
  'Ayurvedic Physician',
];

export const VADODARA_CENTER = { lat: 22.3072, lng: 73.1812 };

// Starting neighborhood points in Vadodara for directions origin selection
export const VADODARA_ORIGINS: VadodaraOriginPoint[] = [
  { id: 'alkapuri', label: 'Alkapuri (R.C. Dutt Rd)', lat: 22.3119, lng: 73.1723 },
  { id: 'sayajigunj', label: 'Sayajigunj / Railway Station', lat: 22.3106, lng: 73.1812 },
  { id: 'fatehgunj', label: 'Fatehgunj', lat: 22.3239, lng: 73.1871 },
  { id: 'gotri', label: 'Gotri Road', lat: 22.3175, lng: 73.1378 },
  { id: 'akota', label: 'Akota', lat: 22.2951, lng: 73.1684 },
  { id: 'manjalpur', label: 'Manjalpur', lat: 22.2738, lng: 73.1897 },
  { id: 'karelibaug', label: 'Karelibaug', lat: 22.3228, lng: 73.1995 },
  { id: 'vasna', label: 'Vasna-Bhayli Road', lat: 22.2965, lng: 73.1375 },
  { id: 'waghodia', label: 'Waghodia Road', lat: 22.2981, lng: 73.2351 },
  { id: 'sama', label: 'Sama-Savli Road', lat: 22.3408, lng: 73.2039 },
];

export const OPD_TIME_SLOTS = [
  '09:30 AM',
  '10:30 AM',
  '11:30 AM',
  '12:30 PM',
  '04:30 PM',
  '05:30 PM',
  '06:30 PM',
  '07:30 PM',
];

export const VADODARA_HOSPITAL_SUGGESTIONS = [
  'Sterling Hospital, Vadodara',
  'Bhailal Amin General Hospital, Vadodara',
  'SSG Hospital, Vadodara',
  'GMERS Medical College & Hospital, Gotri, Vadodara',
  'Sunshine Global Hospital, Vadodara',
  'Zydus Hospital, Vadodara',
  'Bankers Heart Institute, Vadodara',
  'Rhythm Heart Institute, Vadodara',
  'Parul Sevashram Hospital, Vadodara',
  'Narhari Hospital, Vadodara',
  'Tricolour Hospitals, Vadodara',
  'Metro Hospital & Research Institute, Vadodara',
  'Baroda Medical Centre, Vadodara',
  'Kailash Cancer Hospital, Vadodara',
  'Alkapuri Specialist OPD, Vadodara',
];

const GENERIC_CLINIC_WORDS = new Set([
  'hospital',
  'clinic',
  'center',
  'centre',
  'medical',
  'health',
  'healthcare',
  'multispeciality',
  'multispecialty',
  'super',
  'specialty',
  'speciality',
  'general',
  'institute',
  'research',
  'opd',
  'care',
  'nursing',
  'home',
  'dr',
  'and',
  'the',
  'of',
  'in',
  'at',
  'vadodara',
  'gujarat',
  'india',
]);

function normalizeClinicText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\bhospitals\b/g, 'hospital')
    .replace(/\bclinics\b/g, 'clinic')
    .replace(/\bcentres\b/g, 'center')
    .replace(/\bcenters\b/g, 'center')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCoreClinicTokens(normalized: string): string[] {
  const rawTokens = normalized
    .split(' ')
    .filter((token) => token.length >= 1 && !GENERIC_CLINIC_WORDS.has(token));

  // Collapse consecutive single-letter initials (e.g. "s s g" -> "ssg")
  const collapsed: string[] = [];
  let initialRun = '';
  for (const t of rawTokens) {
    if (t.length === 1) {
      initialRun += t;
    } else {
      if (initialRun) {
        collapsed.push(initialRun);
        initialRun = '';
      }
      collapsed.push(t);
    }
  }
  if (initialRun) {
    collapsed.push(initialRun);
  }
  return collapsed;
}

export function doesDoctorMatchClinic(
  doctorClinicName: string,
  selectedClinicName: string
): boolean {
  const normDoc = normalizeClinicText(doctorClinicName);
  const normClinic = normalizeClinicText(selectedClinicName);

  if (!normDoc || !normClinic) return false;
  if (normDoc === normClinic) return true;
  if (
    normDoc.length >= 6 &&
    normClinic.length >= 6 &&
    (normClinic.includes(normDoc) || normDoc.includes(normClinic))
  ) {
    return true;
  }

  const coreDoc = extractCoreClinicTokens(normDoc);
  const coreClinic = extractCoreClinicTokens(normClinic);

  if (coreDoc.length === 0 || coreClinic.length === 0) {
    return normDoc === normClinic;
  }

  const docSet = new Set(coreDoc);
  const clinicSet = new Set(coreClinic);

  const allDocInClinic = coreDoc.every((token) => clinicSet.has(token));
  const allClinicInDoc = coreClinic.every((token) => docSet.has(token));

  return allDocInClinic || allClinicInDoc;
}

