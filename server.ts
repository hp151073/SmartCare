import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const SPECIALTIES = [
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
] as const;

function parseJsonSafe<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw.trim()) as T;
  } catch {
    const match = raw.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (match) {
      try {
        return JSON.parse(match[0]) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getErrorText(err: unknown): string {
  if (err instanceof Error) {
    const causeText =
      err.cause instanceof Error
        ? err.cause.message
        : err.cause
        ? JSON.stringify(err.cause)
        : '';
    return `${err.message} ${causeText}`.trim();
  }
  return String(err);
}

function isRateLimitError(err: unknown): boolean {
  const status =
    (err as { status?: number; statusCode?: number })?.status ??
    (err as { status?: number; statusCode?: number })?.statusCode;
  if (status === 429) return true;
  const text = getErrorText(err).toLowerCase();
  return (
    text.includes('429') ||
    text.includes('rate limit') ||
    text.includes('too_many_requests') ||
    text.includes('resource_exhausted') ||
    text.includes('ratelimiterror')
  );
}

function parseRetryAfterSeconds(err: unknown): number {
  const text = getErrorText(err);
  const compoundMatch = text.match(
    /retry\s+in\s+((?:\d+(?:\.\d+)?h)?(?:\d+(?:\.\d+)?m)?(?:\d+(?:\.\d+)?s)?)/i
  );
  if (compoundMatch && compoundMatch[1]) {
    const token = compoundMatch[1];
    const hours = Number((token.match(/(\d+(?:\.\d+)?)h/i) || [])[1] || 0);
    const minutes = Number((token.match(/(\d+(?:\.\d+)?)m/i) || [])[1] || 0);
    const seconds = Number((token.match(/(\d+(?:\.\d+)?)s/i) || [])[1] || 0);
    const total = hours * 3600 + minutes * 60 + seconds;
    if (total > 0) {
      return Math.max(1, Math.ceil(total));
    }
  }
  return 10;
}

function isDailyQuotaError(err: unknown): boolean {
  const text = getErrorText(err).toLowerCase();
  if (text.includes('per day') || text.includes('daily')) return true;
  return parseRetryAfterSeconds(err) > 300;
}

function formatRetryDuration(seconds: number): string {
  if (seconds >= 3600) {
    const h = Math.floor(seconds / 3600);
    const m = Math.ceil((seconds % 3600) / 60);
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  if (seconds >= 60) {
    const m = Math.ceil(seconds / 60);
    return `${m}m`;
  }
  return `${seconds}s`;
}

function sendApiError(res: express.Response, err: unknown, fallbackMessage: string) {
  const text = getErrorText(err);
  if (isRateLimitError(err)) {
    const retryAfterSeconds = parseRetryAfterSeconds(err);
    const retryAfterLabel = formatRetryDuration(retryAfterSeconds);
    const daily = isDailyQuotaError(err);
    res.setHeader('Retry-After', String(retryAfterSeconds));
    res.status(429).json({
      error: daily
        ? `Daily free-tier AI quota reached (resets in ${retryAfterLabel}). Upgrade to a billing-enabled API key in Settings > Secrets for higher limits.`
        : `AI rate limit reached on the current API tier. Please wait ${retryAfterLabel} and try again, or upgrade to a billing-enabled API key in Settings > Secrets for higher limits.`,
      code: daily ? 'DAILY_QUOTA_EXCEEDED' : 'RATE_LIMIT',
      retryAfterSeconds,
      retryAfterLabel,
    });
    return;
  }

  if (text.includes('API_KEY_INVALID') || text.includes('PERMISSION_DENIED') || text.includes('403')) {
    res.status(403).json({
      error: 'Gemini API key permission error. Please verify your API key in Settings > Secrets.',
      code: 'API_KEY_ERROR',
    });
    return;
  }

  const message = err instanceof Error ? err.message : fallbackMessage;
  res.status(500).json({ error: message });
}

type TextModel = 'gemini-3.5-flash-lite' | 'gemini-helium' | 'gemini-4-hydrogen';

const textDailyExhaustedUntil = new Map<TextModel, number>();

async function createTextInteractionWithFallback(opts: {
  primaryModel: TextModel;
  fallbackModel?: TextModel;
  fallbackModels?: TextModel[];
  primaryThinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  fallbackThinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  system_instruction: string;
  input: Parameters<typeof ai.interactions.create>[0]['input'];
  response_format: Parameters<typeof ai.interactions.create>[0]['response_format'];
}) {
  const runModel = async (
    model: TextModel,
    thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high'
  ) => {
    const safeLevel =
      model === 'gemini-4-hydrogen' && thinkingLevel === 'minimal'
        ? 'low'
        : thinkingLevel;

    return ai.interactions.create({
      model,
      system_instruction: opts.system_instruction,
      input: opts.input,
      ...(safeLevel ? { generation_config: { thinking_level: safeLevel } } : {}),
      response_format: opts.response_format,
      store: false,
    });
  };

  const candidates = [
    opts.primaryModel,
    ...(opts.fallbackModels ?? []),
    ...(opts.fallbackModel ? [opts.fallbackModel] : []),
  ].filter((m, idx, arr) => arr.indexOf(m) === idx);

  const now = Date.now();
  let lastErr: unknown = null;

  for (let i = 0; i < candidates.length; i += 1) {
    const model = candidates[i];
    const level = i === 0 ? opts.primaryThinkingLevel : opts.fallbackThinkingLevel;
    const blockedUntil = textDailyExhaustedUntil.get(model) || 0;
    if (blockedUntil > now) {
      continue;
    }

    try {
      return await runModel(model, level);
    } catch (err) {
      lastErr = err;
      if (!isRateLimitError(err)) {
        throw err;
      }

      const waitSec = parseRetryAfterSeconds(err);
      if (isDailyQuotaError(err)) {
        textDailyExhaustedUntil.set(model, Date.now() + waitSec * 1000);
        console.warn(
          `Text model ${model} daily quota reached (resets in ${formatRetryDuration(waitSec)}); trying fallback.`
        );
        continue;
      }

      if (waitSec <= 6) {
        await sleep((waitSec + 0.5) * 1000);
        try {
          return await runModel(model, level);
        } catch (retryErr) {
          lastErr = retryErr;
          if (!isRateLimitError(retryErr)) {
            throw retryErr;
          }
          if (isDailyQuotaError(retryErr)) {
            const retryWait = parseRetryAfterSeconds(retryErr);
            textDailyExhaustedUntil.set(model, Date.now() + retryWait * 1000);
          }
          continue;
        }
      }

      console.warn(`Rate limited on ${model}; trying next fallback model.`);
    }
  }

  if (lastErr) {
    throw lastErr;
  }

  const earliestReset = Math.min(
    ...candidates.map((m) => textDailyExhaustedUntil.get(m) || Date.now() + 3600_000)
  );
  const waitSeconds = Math.max(1, Math.ceil((earliestReset - Date.now()) / 1000));
  throw new Error(
    `429 Rate limit exceeded across available models. Please retry in ${waitSeconds}s.`
  );
}

const DATA_DIR = path.resolve(__dirname, '.pranasetu-data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const SESSION_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

type DoctorApprovalStatus = 'pending' | 'approved' | 'rejected';

interface DoctorAccountRecord {
  doctorId: string;
  name: string;
  registrationId: string;
  specialty: string;
  clinicName: string;
  salt: string;
  hash: string;
  status: DoctorApprovalStatus;
  createdAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

interface OwnerAccountRecord {
  ownerName: string;
  ownerEmail: string;
  salt: string;
  hash: string;
  claimedAt: string;
}

interface DoctorTokenPayload {
  role: 'doctor';
  jti: string;
  doctorId: string;
  name: string;
  registrationId: string;
  specialty: string;
  clinicName: string;
  iat: number;
  exp: number;
}

interface OwnerTokenPayload {
  role: 'owner';
  jti: string;
  name: string;
  email: string;
  iat: number;
  exp: number;
}

interface StoredAppointmentRecord {
  id: string;
  doctorId: string;
  doctorName: string;
  createdAt: string;
  patient: Record<string, unknown>;
  specialty: string;
  clinic: Record<string, unknown>;
  appointmentDate: string;
  timeSlot: string;
  status: 'Scheduled' | 'Summary Reviewed' | 'Completed';
  summarySentToDoctor: boolean;
  clinicalSummary: Record<string, unknown>;
  digitizedDocs: Array<unknown>;
  vitalsSnapshot: Array<unknown>;
  doctorNotes?: string;
  reviewedBy?: string;
  reviewedAt?: string;
}

interface PersistentStoreSchema {
  sessionSecret: string;
  claimedOwnerAccount: OwnerAccountRecord | null;
  doctors: DoctorAccountRecord[];
  appointments: StoredAppointmentRecord[];
  revokedTokens?: Array<{ jti: string; exp: number }>;
}

const doctorAccounts = new Map<string, DoctorAccountRecord>();
let claimedOwnerAccount: OwnerAccountRecord | null = null;
const appointmentsStore: StoredAppointmentRecord[] = [];
const revokedTokens = new Set<string>();
const revokedTokenExpiries = new Map<string, number>();
const failedLoginTracker = new Map<string, { count: number; resetAt: number }>();

let persistedSessionSecret = '';

function savePersistentStore(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    const now = Date.now();
    const activeRevoked: Array<{ jti: string; exp: number }> = [];
    for (const [jti, exp] of revokedTokenExpiries.entries()) {
      if (exp > now) {
        activeRevoked.push({ jti, exp });
      } else {
        revokedTokenExpiries.delete(jti);
        revokedTokens.delete(jti);
      }
    }

    const payload: PersistentStoreSchema = {
      sessionSecret: persistedSessionSecret,
      claimedOwnerAccount,
      doctors: Array.from(doctorAccounts.values()),
      appointments: appointmentsStore,
      revokedTokens: activeRevoked,
    };

    const tmpFile = `${STORE_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpFile, STORE_FILE);
  } catch (err) {
    console.error('Failed to persist store:', err);
  }
}

function loadPersistentStore(): void {
  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistentStoreSchema>;

      if (typeof parsed.sessionSecret === 'string' && parsed.sessionSecret.length >= 32) {
        persistedSessionSecret = parsed.sessionSecret;
      }
      if (
        parsed.claimedOwnerAccount &&
        typeof parsed.claimedOwnerAccount.ownerName === 'string' &&
        typeof parsed.claimedOwnerAccount.salt === 'string' &&
        typeof parsed.claimedOwnerAccount.hash === 'string'
      ) {
        claimedOwnerAccount = parsed.claimedOwnerAccount;
      }
      if (Array.isArray(parsed.doctors)) {
        for (const doc of parsed.doctors) {
          if (doc && typeof doc.doctorId === 'string' && typeof doc.hash === 'string') {
            doctorAccounts.set(doc.doctorId, doc);
          }
        }
      }
      if (Array.isArray(parsed.appointments)) {
        for (const apt of parsed.appointments) {
          if (apt && typeof apt.id === 'string' && typeof apt.doctorId === 'string') {
            appointmentsStore.push(apt);
          }
        }
      }
      if (Array.isArray(parsed.revokedTokens)) {
        const now = Date.now();
        for (const entry of parsed.revokedTokens) {
          if (entry && typeof entry.jti === 'string' && typeof entry.exp === 'number' && entry.exp > now) {
            revokedTokens.add(entry.jti);
            revokedTokenExpiries.set(entry.jti, entry.exp);
          }
        }
      }
    }
  } catch (err) {
    console.error('Failed to load persisted store (starting clean):', err);
  }

  if (!persistedSessionSecret) {
    persistedSessionSecret = crypto.randomBytes(32).toString('hex');
    savePersistentStore();
  }
}

loadPersistentStore();

const AUTH_SIGNING_SECRET =
  process.env.AUTH_SIGNING_SECRET ||
  process.env.DOCTOR_SESSION_SECRET ||
  persistedSessionSecret;

const DUMMY_SALT = '00112233445566778899aabbccddeeff';

function hashPasscodeScrypt(passcode: string, saltHex: string): Buffer {
  return crypto.scryptSync(passcode, saltHex, 64);
}

function timingSafeCompareText(a: string, b: string): boolean {
  const macA = crypto.createHmac('sha256', AUTH_SIGNING_SECRET).update(a).digest();
  const macB = crypto.createHmac('sha256', AUTH_SIGNING_SECRET).update(b).digest();
  return crypto.timingSafeEqual(macA, macB);
}

function normalizeDoctorId(raw: string): string {
  return raw.trim().toUpperCase();
}

function isValidDoctorId(id: string): boolean {
  return /^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(id);
}

function scrubDoctor(doc: DoctorAccountRecord) {
  return {
    doctorId: doc.doctorId,
    name: doc.name,
    registrationId: doc.registrationId,
    specialty: doc.specialty,
    clinicName: doc.clinicName,
    status: doc.status,
    createdAt: doc.createdAt,
    reviewedAt: doc.reviewedAt,
    reviewedBy: doc.reviewedBy,
  };
}

function signSessionToken(
  payload:
    | Omit<DoctorTokenPayload, 'jti' | 'iat' | 'exp'>
    | Omit<OwnerTokenPayload, 'jti' | 'iat' | 'exp'>
): string {
  const now = Date.now();
  const fullPayload = {
    ...payload,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + SESSION_TOKEN_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', AUTH_SIGNING_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

function verifySessionToken(
  token: string | undefined
): DoctorTokenPayload | OwnerTokenPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', AUTH_SIGNING_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as DoctorTokenPayload | OwnerTokenPayload;
    if (!parsed.jti || !parsed.exp || parsed.exp <= Date.now()) {
      return null;
    }
    if (revokedTokens.has(parsed.jti)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function extractBearerToken(req: express.Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined;
  return authHeader.slice('Bearer '.length).trim();
}

function checkLoginRateLimit(
  req: express.Request,
  res: express.Response,
  scope: string
): { key: string; record?: { count: number; resetAt: number }; now: number } | null {
  const key = `${scope}:${req.ip || 'unknown'}`;
  const now = Date.now();
  const record = failedLoginTracker.get(key);
  if (record && record.resetAt > now && record.count >= 10) {
    const waitSec = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(waitSec));
    res.status(429).json({
      error: `Too many failed sign-in attempts. Please wait ${waitSec}s before trying again.`,
    });
    return null;
  }
  return { key, record, now };
}

function recordFailedLogin(key: string, record: { count: number; resetAt: number } | undefined, now: number) {
  const nextCount = record && record.resetAt > now ? record.count + 1 : 1;
  failedLoginTracker.set(key, {
    count: nextCount,
    resetAt: record && record.resetAt > now ? record.resetAt : now + 5 * 60 * 1000,
  });
}

function requireDoctorAuth(
  req: express.Request & { doctor?: DoctorTokenPayload },
  res: express.Response,
  next: express.NextFunction
) {
  const claims = verifySessionToken(extractBearerToken(req));
  if (!claims || claims.role !== 'doctor') {
    res.status(401).json({ error: 'Doctor portal authentication required. Please sign in.' });
    return;
  }
  const account = doctorAccounts.get(claims.doctorId);
  if (!account || account.status !== 'approved') {
    res.status(403).json({ error: 'This Doctor ID is no longer approved for portal access.' });
    return;
  }
  req.doctor = claims;
  next();
}

function requireOwnerAuth(
  req: express.Request & { owner?: OwnerTokenPayload },
  res: express.Response,
  next: express.NextFunction
) {
  const claims = verifySessionToken(extractBearerToken(req));
  if (!claims || claims.role !== 'owner') {
    res.status(401).json({ error: 'Website Owner authentication required.' });
    return;
  }
  req.owner = claims;
  next();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use((req, res, next) => {
    if (req.path.startsWith('/.pranasetu-data') || req.path.startsWith('/.env')) {
      res.status(404).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // --- PUBLIC DIRECTORY OF OWNER-APPROVED DOCTORS (for Patient Booking) ---
  app.get('/api/doctors/approved', (_req, res) => {
    const approved = Array.from(doctorAccounts.values())
      .filter((d) => d.status === 'approved')
      .map((d) => ({
        doctorId: d.doctorId,
        name: d.name,
        registrationId: d.registrationId,
        specialty: d.specialty,
        clinicName: d.clinicName,
      }));
    res.json({ doctors: approved });
  });

  // --- PATIENT APPOINTMENT DISPATCH (routed strictly to selected approved doctorId) ---
  app.post('/api/appointments', (req, res) => {
    const apt = req.body as Partial<StoredAppointmentRecord>;
    const normalizedDoctorId = normalizeDoctorId(String(apt?.doctorId || ''));
    if (!normalizedDoctorId || !isValidDoctorId(normalizedDoctorId)) {
      res.status(400).json({ error: 'Please select an approved doctor before booking.' });
      return;
    }

    const doctor = doctorAccounts.get(normalizedDoctorId);
    if (!doctor || doctor.status !== 'approved') {
      res.status(400).json({
        error: 'Selected Doctor ID is not currently approved. Please pick an approved doctor.',
      });
      return;
    }

    if (!apt.patient || !apt.clinicalSummary || !apt.clinic) {
      res.status(400).json({ error: 'Missing required patient, clinic, or summary fields.' });
      return;
    }

    const record: StoredAppointmentRecord = {
      id: typeof apt.id === 'string' && apt.id ? apt.id : `apt-${Date.now()}`,
      doctorId: doctor.doctorId,
      doctorName: doctor.name,
      createdAt: apt.createdAt || new Date().toISOString(),
      patient: apt.patient,
      specialty: typeof apt.specialty === 'string' ? apt.specialty : doctor.specialty,
      clinic: apt.clinic,
      appointmentDate: typeof apt.appointmentDate === 'string' ? apt.appointmentDate : '',
      timeSlot: typeof apt.timeSlot === 'string' ? apt.timeSlot : '10:30 AM',
      status: 'Scheduled',
      summarySentToDoctor: true,
      clinicalSummary: apt.clinicalSummary,
      digitizedDocs: Array.isArray(apt.digitizedDocs) ? apt.digitizedDocs : [],
      vitalsSnapshot: Array.isArray(apt.vitalsSnapshot) ? apt.vitalsSnapshot : [],
    };

    appointmentsStore.unshift(record);
    savePersistentStore();
    res.status(201).json({ appointment: record });
  });

  // --- WEBSITE OWNER PORTAL AUTH & APPROVAL MANAGEMENT ---
  app.get('/api/owner/auth/status', (req, res) => {
    const configuredViaEnv = Boolean(process.env.OWNER_PORTAL_PASSCODE?.trim());
    const claims = verifySessionToken(extractBearerToken(req));
    const ownerClaims = claims && claims.role === 'owner' ? claims : null;

    res.json({
      configuredViaEnv,
      isClaimed: Boolean(claimedOwnerAccount),
      claimedOwnerName: claimedOwnerAccount?.ownerName || null,
      authenticated: Boolean(ownerClaims),
      owner: ownerClaims
        ? {
            name: ownerClaims.name,
            email: ownerClaims.email,
          }
        : null,
    });
  });

  app.post('/api/owner/auth/claim', (req, res) => {
    if (process.env.OWNER_PORTAL_PASSCODE?.trim()) {
      res.status(409).json({
        error: 'Owner portal passcode is already configured via server secrets. Sign in with that passcode.',
      });
      return;
    }
    if (claimedOwnerAccount) {
      res.status(409).json({
        error: 'Website Owner access has already been claimed. Please sign in with your owner passcode.',
      });
      return;
    }

    const { ownerName = '', ownerEmail = '', passcode = '' } = req.body as {
      ownerName?: string;
      ownerEmail?: string;
      passcode?: string;
    };

    const cleanName = String(ownerName).trim().slice(0, 80);
    const cleanEmail = String(ownerEmail).trim().slice(0, 120);
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Please enter the website owner name (at least 2 characters).' });
      return;
    }
    if (typeof passcode !== 'string' || passcode.length < 8 || passcode.length > 128) {
      res.status(400).json({ error: 'Owner passcode must be between 8 and 128 characters.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscodeScrypt(passcode, salt).toString('hex');

    claimedOwnerAccount = {
      ownerName: cleanName,
      ownerEmail: cleanEmail || 'owner@smartcare.in',
      salt,
      hash,
      claimedAt: new Date().toISOString(),
    };
    savePersistentStore();

    const token = signSessionToken({
      role: 'owner',
      name: claimedOwnerAccount.ownerName,
      email: claimedOwnerAccount.ownerEmail,
    });

    res.json({
      token,
      owner: {
        name: claimedOwnerAccount.ownerName,
        email: claimedOwnerAccount.ownerEmail,
      },
    });
  });

  app.post('/api/owner/auth/login', (req, res) => {
    const rateCheck = checkLoginRateLimit(req, res, 'owner');
    if (!rateCheck) return;

    const envPasscode = process.env.OWNER_PORTAL_PASSCODE?.trim();
    if (!envPasscode && !claimedOwnerAccount) {
      res.status(409).json({
        error: 'Website Owner access is not configured yet. Complete initial owner setup first.',
      });
      return;
    }

    const { ownerName = '', ownerEmail = '', passcode = '' } = req.body as {
      ownerName?: string;
      ownerEmail?: string;
      passcode?: string;
    };

    if (typeof passcode !== 'string' || !passcode) {
      res.status(400).json({ error: 'Please enter the Website Owner passcode.' });
      return;
    }

    let verified = false;
    if (envPasscode) {
      verified = timingSafeCompareText(passcode, envPasscode);
    } else if (claimedOwnerAccount) {
      const derived = hashPasscodeScrypt(passcode, claimedOwnerAccount.salt);
      const expected = Buffer.from(claimedOwnerAccount.hash, 'hex');
      verified = derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
    }

    if (!verified) {
      recordFailedLogin(rateCheck.key, rateCheck.record, rateCheck.now);
      res.status(401).json({ error: 'Invalid Website Owner passcode.' });
      return;
    }

    failedLoginTracker.delete(rateCheck.key);

    const resolvedName =
      String(ownerName).trim().slice(0, 80) || claimedOwnerAccount?.ownerName || 'Website Owner';
    const resolvedEmail =
      String(ownerEmail).trim().slice(0, 120) ||
      claimedOwnerAccount?.ownerEmail ||
      'owner@smartcare.in';

    const token = signSessionToken({
      role: 'owner',
      name: resolvedName,
      email: resolvedEmail,
    });

    res.json({
      token,
      owner: {
        name: resolvedName,
        email: resolvedEmail,
      },
    });
  });

  app.post('/api/owner/auth/logout', requireOwnerAuth, (req, res) => {
    const token = extractBearerToken(req);
    const claims = verifySessionToken(token);
    if (claims?.jti) {
      revokedTokens.add(claims.jti);
      revokedTokenExpiries.set(claims.jti, claims.exp);
      savePersistentStore();
    }
    res.json({ ok: true });
  });

  app.get('/api/owner/doctors', requireOwnerAuth, (_req, res) => {
    const patientCounts: Record<string, number> = {};
    for (const apt of appointmentsStore) {
      patientCounts[apt.doctorId] = (patientCounts[apt.doctorId] || 0) + 1;
    }
    const doctors = Array.from(doctorAccounts.values())
      .sort((a, b) => {
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (b.status === 'pending' && a.status !== 'pending') return 1;
        return b.createdAt.localeCompare(a.createdAt);
      })
      .map((d) => ({
        ...scrubDoctor(d),
        patientCount: patientCounts[d.doctorId] || 0,
      }));

    res.json({
      doctors,
      totalAppointments: appointmentsStore.length,
    });
  });

  app.post(
    '/api/owner/doctors/:doctorId/approve',
    requireOwnerAuth,
    (req: express.Request & { owner?: OwnerTokenPayload }, res) => {
      const doctorId = normalizeDoctorId(String(req.params.doctorId || ''));
      const doctor = doctorAccounts.get(doctorId);
      if (!doctor) {
        res.status(404).json({ error: 'Doctor ID not found.' });
        return;
      }
      doctor.status = 'approved';
      doctor.reviewedAt = new Date().toISOString();
      doctor.reviewedBy = req.owner?.name || 'Website Owner';
      savePersistentStore();
      res.json({ doctor: scrubDoctor(doctor) });
    }
  );

  app.post(
    '/api/owner/doctors/:doctorId/reject',
    requireOwnerAuth,
    (req: express.Request & { owner?: OwnerTokenPayload }, res) => {
      const doctorId = normalizeDoctorId(String(req.params.doctorId || ''));
      const doctor = doctorAccounts.get(doctorId);
      if (!doctor) {
        res.status(404).json({ error: 'Doctor ID not found.' });
        return;
      }
      doctor.status = 'rejected';
      doctor.reviewedAt = new Date().toISOString();
      doctor.reviewedBy = req.owner?.name || 'Website Owner';
      savePersistentStore();
      res.json({ doctor: scrubDoctor(doctor) });
    }
  );

  // --- DOCTOR PORTAL REGISTRATION & AUTHENTICATION ---
  app.post('/api/doctor/auth/signup', (req, res) => {
    const {
      doctorId = '',
      doctorName = '',
      registrationId = '',
      specialty = 'General Physician',
      clinicName = 'Vadodara OPD Desk',
      passcode = '',
    } = req.body as {
      doctorId?: string;
      doctorName?: string;
      registrationId?: string;
      specialty?: string;
      clinicName?: string;
      passcode?: string;
    };

    const normalizedId = normalizeDoctorId(String(doctorId));
    if (!isValidDoctorId(normalizedId)) {
      res.status(400).json({
        error: 'Doctor ID must be 3–32 characters using letters, numbers, hyphens, or underscores (e.g. DR-MEERA-01).',
      });
      return;
    }

    if (doctorAccounts.has(normalizedId)) {
      res.status(409).json({
        error: `Doctor ID "${normalizedId}" is already registered. Please sign in or choose another ID.`,
      });
      return;
    }

    const cleanName = String(doctorName).trim().slice(0, 80);
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Please enter the physician full name (at least 2 characters).' });
      return;
    }
    if (typeof passcode !== 'string' || passcode.length < 4 || passcode.length > 128) {
      res.status(400).json({ error: 'Passcode must be between 4 and 128 characters.' });
      return;
    }

    const cleanReg = String(registrationId).trim().slice(0, 40) || normalizedId;
    const cleanClinic = String(clinicName).trim().slice(0, 200) || 'Vadodara OPD Desk';
    const cleanSpecialty = SPECIALTIES.includes(specialty as (typeof SPECIALTIES)[number])
      ? specialty
      : 'General Physician';

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscodeScrypt(passcode, salt).toString('hex');

    const record: DoctorAccountRecord = {
      doctorId: normalizedId,
      name: cleanName,
      registrationId: cleanReg,
      specialty: cleanSpecialty,
      clinicName: cleanClinic,
      salt,
      hash,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    doctorAccounts.set(normalizedId, record);
    savePersistentStore();

    res.status(201).json({
      status: 'pending',
      doctor: scrubDoctor(record),
      message: `Registration submitted for ${normalizedId}. You can sign in once the Website Owner approves your Doctor ID.`,
    });
  });

  app.post('/api/doctor/auth/login', (req, res) => {
    const rateCheck = checkLoginRateLimit(req, res, 'doctor');
    if (!rateCheck) return;

    const { doctorId = '', passcode = '' } = req.body as {
      doctorId?: string;
      passcode?: string;
    };

    const normalizedId = normalizeDoctorId(String(doctorId));
    if (!normalizedId || typeof passcode !== 'string' || !passcode) {
      res.status(400).json({ error: 'Please enter both your Doctor ID and passcode.' });
      return;
    }

    const doctor = doctorAccounts.get(normalizedId);
    // Perform scrypt derivation even on missing accounts to mitigate timing enumeration
    const derived = hashPasscodeScrypt(passcode, doctor ? doctor.salt : DUMMY_SALT);
    const expected = doctor ? Buffer.from(doctor.hash, 'hex') : Buffer.alloc(64);
    const passwordMatches =
      Boolean(doctor) &&
      derived.length === expected.length &&
      crypto.timingSafeEqual(derived, expected);

    if (!passwordMatches || !doctor) {
      recordFailedLogin(rateCheck.key, rateCheck.record, rateCheck.now);
      res.status(401).json({ error: 'Invalid Doctor ID or passcode.' });
      return;
    }

    failedLoginTracker.delete(rateCheck.key);

    if (doctor.status === 'pending') {
      res.status(403).json({
        code: 'PENDING_APPROVAL',
        error: `Doctor ID ${doctor.doctorId} is pending Website Owner approval. Please wait for approval in the Owner Portal before signing in.`,
      });
      return;
    }

    if (doctor.status === 'rejected') {
      res.status(403).json({
        code: 'APPROVAL_REJECTED',
        error: `Access for Doctor ID ${doctor.doctorId} was declined or revoked by the Website Owner.`,
      });
      return;
    }

    const token = signSessionToken({
      role: 'doctor',
      doctorId: doctor.doctorId,
      name: doctor.name,
      registrationId: doctor.registrationId,
      specialty: doctor.specialty,
      clinicName: doctor.clinicName,
    });

    res.json({
      token,
      doctor: {
        doctorId: doctor.doctorId,
        name: doctor.name,
        registrationId: doctor.registrationId,
        specialty: doctor.specialty,
        clinicName: doctor.clinicName,
      },
    });
  });

  app.post('/api/doctor/auth/logout', requireDoctorAuth, (req, res) => {
    const claims = verifySessionToken(extractBearerToken(req));
    if (claims?.jti) {
      revokedTokens.add(claims.jti);
      revokedTokenExpiries.set(claims.jti, claims.exp);
      savePersistentStore();
    }
    res.json({ ok: true });
  });

  // --- PER-DOCTOR SCOPED PATIENT INBOX ---
  app.get(
    '/api/doctor/appointments',
    requireDoctorAuth,
    (req: express.Request & { doctor?: DoctorTokenPayload }, res) => {
      const doctorId = req.doctor!.doctorId;
      const scoped = appointmentsStore.filter((apt) => apt.doctorId === doctorId);
      res.json({ appointments: scoped });
    }
  );

  app.patch(
    '/api/doctor/appointments/:id',
    requireDoctorAuth,
    (req: express.Request & { doctor?: DoctorTokenPayload }, res) => {
      const aptId = String(req.params.id || '');
      const apt = appointmentsStore.find((a) => a.id === aptId);
      if (!apt) {
        res.status(404).json({ error: 'Appointment not found.' });
        return;
      }
      if (apt.doctorId !== req.doctor!.doctorId) {
        res.status(403).json({
          error: 'Forbidden: you can only view or update patients booked under your own Doctor ID.',
        });
        return;
      }

      const { status, doctorNotes } = req.body as {
        status?: StoredAppointmentRecord['status'];
        doctorNotes?: string;
      };

      if (
        status &&
        (status === 'Scheduled' || status === 'Summary Reviewed' || status === 'Completed')
      ) {
        apt.status = status;
        apt.reviewedBy = req.doctor!.name;
        apt.reviewedAt = new Date().toISOString();
      }
      if (typeof doctorNotes === 'string') {
        apt.doctorNotes = doctorNotes.slice(0, 5000);
      }
      savePersistentStore();

      res.json({ appointment: apt });
    }
  );

  // 1. Conversational Multilingual Case-Taking Turn
  app.post('/api/ai/intake-turn', async (req, res) => {
    try {
      const {
        language = 'English',
        nativeScriptHint = 'English',
        mode = 'allopathic',
        conversationHistory = [],
        patientProfile = {},
      } = req.body as {
        language: string;
        nativeScriptHint?: string;
        mode?: 'allopathic' | 'ayush';
        conversationHistory: Array<{ role: 'assistant' | 'patient'; text: string }>;
        patientProfile?: { name?: string; age?: string; gender?: string };
      };

      const systemInstruction = `You are a compassionate, clinically rigorous AI patient case-taking assistant (SmartCare) in Vadodara, Gujarat.
CRITICAL LANGUAGE RULE:
- Conduct the ENTIRE patient-facing interview in the patient's selected native language: ${language} (${nativeScriptHint}).
- Both "assistantMessage" and every string in "quickOptions" MUST be written naturally in ${language} using its authentic script (e.g. Gujarati script for Gujarati, Devanagari for Hindi/Marathi, etc.), simple enough for elderly or low-literacy patients to understand when read aloud.
- Provide a concise English translation in "englishTranslation" so accompanying family members or staff can follow along.

CLINICAL INTERVIEW PROTOCOL (${mode === 'ayush' ? 'AYUSH / Ayurvedic Dashavidha Pariksha + Clinical History' : 'Standard Medical History + SOCRATES'}):
1. Progress logically through:
   - chief_complaint (What brings you in today? Duration?)
   - hpi_socrates (Site, Onset, Character, Radiation, Associated symptoms, Timing, Exacerbating/relieving factors, Severity)
   - past_history (Diabetes, hypertension, asthma, surgeries, hospitalizations)
   - medications_allergies (Current medicines, drug or food allergies)
   - family_personal_ros (Family conditions, sleep/appetite/habits, other system symptoms)
   ${mode === 'ayush' ? '- ayush_pariksha (Prakriti/constitution, Agni/digestive fire, Koshtha/bowel habit, Ahara-Vihara/diet & lifestyle triggers)' : ''}
   - complete (Confirm everything is captured and invite summary generation)
2. Ask ONE clear, focused question per turn (2-3 short sentences max). Do not overwhelm the patient.
3. Provide 3 to 5 realistic, one-tap "quickOptions" in ${language} that directly answer your question.
4. RED-FLAG DETECTION: Immediately set "redFlagDetected": true if the patient reports acute chest pain radiating to arm/jaw, severe shortness of breath, sudden facial droop/arm weakness/slurred speech, severe uncontrolled bleeding, or loss of consciousness.
5. Set "isReadyToSummarize": true once at least 4 patient turns have covered chief complaint, HPI, past history, and meds/allergies (or if the patient explicitly asks to finish).`;

      const transcriptText =
        conversationHistory.length === 0
          ? `Patient Profile: Name=${patientProfile.name || 'Patient'}, Age=${patientProfile.age || 'Unknown'}, Gender=${patientProfile.gender || 'Unspecified'}. Please greet the patient warmly in ${language} and ask the first question about their main health issue today.`
          : `Patient Profile: Name=${patientProfile.name || 'Patient'}, Age=${patientProfile.age || 'Unknown'}, Gender=${patientProfile.gender || 'Unspecified'}.\n\nConversation so far:\n${conversationHistory
              .map((m) => `${m.role === 'assistant' ? 'AI' : 'Patient'}: ${m.text}`)
              .join('\n')}\n\nGenerate the next clinically appropriate question in ${language}.`;

      const interaction = await createTextInteractionWithFallback({
        primaryModel: 'gemini-3.5-flash-lite',
        fallbackModels: ['gemini-helium', 'gemini-4-hydrogen'],
        primaryThinkingLevel: 'minimal',
        fallbackThinkingLevel: 'low',
        system_instruction: systemInstruction,
        input: transcriptText,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              assistantMessage: { type: 'string' },
              englishTranslation: { type: 'string' },
              quickOptions: {
                type: 'array',
                items: { type: 'string' },
              },
              currentStage: {
                type: 'string',
                enum: [
                  'chief_complaint',
                  'hpi_socrates',
                  'past_history',
                  'medications_allergies',
                  'family_personal_ros',
                  'ayush_pariksha',
                  'complete',
                ],
              },
              progressPercent: { type: 'integer' },
              redFlagDetected: { type: 'boolean' },
              redFlagReason: { type: 'string' },
              isReadyToSummarize: { type: 'boolean' },
            },
            required: [
              'assistantMessage',
              'englishTranslation',
              'quickOptions',
              'currentStage',
              'progressPercent',
              'redFlagDetected',
              'redFlagReason',
              'isReadyToSummarize',
            ],
          },
        },
      });

      const parsed = parseJsonSafe(interaction.output_text, {
        assistantMessage: 'Could you describe your main health concern today?',
        englishTranslation: 'Could you describe your main health concern today?',
        quickOptions: ['Fever or cough', 'Chest or breathing issue', 'Stomach pain', 'Joint or body pain'],
        currentStage: 'chief_complaint',
        progressPercent: 15,
        redFlagDetected: false,
        redFlagReason: '',
        isReadyToSummarize: false,
      });

      res.json(parsed);
    } catch (err) {
      console.error('Intake turn error:', err);
      sendApiError(res, err, 'Failed to generate intake question.');
    }
  });

  const transcribeDailyExhaustedUntil = new Map<string, number>();

  // 2. Transcribe Patient Voice Recording in Native Language
  app.post('/api/ai/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType = 'audio/webm', languageName = 'Gujarati, Hindi, or English' } = req.body as {
        audioBase64: string;
        mimeType?: string;
        languageName?: string;
      };

      if (!audioBase64) {
        res.status(400).json({ error: 'Missing audioBase64 payload.' });
        return;
      }

      const cleanMimeType = (mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
      const promptText = `Transcribe this patient voice recording accurately in ${languageName}. Preserve their native script if speaking an Indian language (like Gujarati or Hindi). Output ONLY the spoken words with no commentary or quotes. If there is no intelligible speech, output an empty string.`;

      const transcribeModels: Array<{
        model: 'gemini-3.5-transcribe' | 'gemini-3.5-flash-lite' | 'gemini-helium';
        client: typeof ai;
      }> = [
        { model: 'gemini-3.5-transcribe', client: audioAi },
        { model: 'gemini-3.5-flash-lite', client: ai },
        { model: 'gemini-helium', client: ai },
      ];

      const runTranscribe = (entry: (typeof transcribeModels)[number]) =>
        entry.client.interactions.create({
          model: entry.model,
          input: [
            {
              type: 'audio',
              data: audioBase64,
              mime_type: cleanMimeType,
            },
            {
              type: 'text',
              text: promptText,
            },
          ],
          store: false,
        });

      const now = Date.now();
      let interaction;
      let lastRateLimitErr: unknown = null;
      let lastErr: unknown = null;

      for (const entry of transcribeModels) {
        const blockedUntil = transcribeDailyExhaustedUntil.get(entry.model) || 0;
        if (blockedUntil > now) {
          continue;
        }

        try {
          interaction = await runTranscribe(entry);
          break;
        } catch (err) {
          if (isRateLimitError(err)) {
            const waitSec = parseRetryAfterSeconds(err);
            if (isDailyQuotaError(err)) {
              transcribeDailyExhaustedUntil.set(entry.model, Date.now() + waitSec * 1000);
              console.warn(
                `Transcription model ${entry.model} daily quota reached (resets in ${formatRetryDuration(waitSec)}); trying fallback.`
              );
              lastRateLimitErr = err;
              continue;
            }
            if (waitSec <= 6) {
              await sleep((waitSec + 0.5) * 1000);
              try {
                interaction = await runTranscribe(entry);
                break;
              } catch (retryErr) {
                if (isRateLimitError(retryErr) && isDailyQuotaError(retryErr)) {
                  const retryWait = parseRetryAfterSeconds(retryErr);
                  transcribeDailyExhaustedUntil.set(entry.model, Date.now() + retryWait * 1000);
                }
                lastRateLimitErr = retryErr;
                continue;
              }
            }
            console.warn(`Rate limited on ${entry.model}; trying next transcription model.`);
            lastRateLimitErr = err;
            continue;
          }

          console.warn(
            `Transcription model ${entry.model} failed (${getErrorText(err).slice(0, 120)}); trying fallback.`
          );
          lastErr = err;
        }
      }

      if (!interaction) {
        if (lastRateLimitErr) {
          throw lastRateLimitErr;
        }
        const resetTimes = transcribeModels
          .map((m) => transcribeDailyExhaustedUntil.get(m.model) || 0)
          .filter((t) => t > Date.now());
        if (resetTimes.length > 0) {
          const earliest = Math.min(...resetTimes);
          const waitSeconds = Math.max(1, Math.ceil((earliest - Date.now()) / 1000));
          throw new Error(
            `429 Rate limit exceeded across transcription models. Please retry in ${waitSeconds}s.`
          );
        }
        throw lastErr || new Error('Failed to transcribe audio.');
      }

      const transcript = (interaction.output_text ?? '')
        .trim()
        .replace(/^["'`]+|["'`]+$/g, '')
        .trim();

      res.json({ transcript });
    } catch (err) {
      if (isRateLimitError(err)) {
        const waitSec = parseRetryAfterSeconds(err);
        console.warn(`Audio transcription rate limited; retry in ${formatRetryDuration(waitSec)}.`);
      } else {
        console.error('Audio transcription error:', err);
      }
      sendApiError(res, err, 'Failed to transcribe audio.');
    }
  });

  // In-memory cache & daily-quota circuit breakers for TTS models
  const ttsCache = new Map<string, { audioBase64: string; mimeType: string }>();
  const TTS_CACHE_MAX = 40;
  const ttsDailyExhaustedUntil = new Map<string, number>();

  function pcmToWavBuffer(
    pcmData: Buffer,
    sampleRate = 24000,
    numChannels = 1,
    bitsPerSample = 16
  ): Buffer {
    const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
    const blockAlign = numChannels * (bitsPerSample / 8);
    const header = Buffer.alloc(44);
    header.write('RIFF', 0, 'ascii');
    header.writeUInt32LE(36 + pcmData.length, 4);
    header.write('WAVE', 8, 'ascii');
    header.write('fmt ', 12, 'ascii');
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(numChannels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36, 'ascii');
    header.writeUInt32LE(pcmData.length, 40);
    return Buffer.concat([header, pcmData]);
  }

  async function synthesizeViaLiveApi(
    text: string,
    languageCode: string
  ): Promise<{ audioBase64: string; mimeType: string }> {
    const chunks: Buffer[] = [];
    let settled = false;
    let sessionRef: { close: () => void } | null = null;

    await new Promise<void>(async (resolve, reject) => {
      const timeoutId = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          sessionRef?.close();
        } catch {
          // ignore close errors
        }
        if (chunks.length > 0) {
          resolve();
        } else {
          reject(new Error('Live TTS timed out before audio completed.'));
        }
      }, 15000);

      const finish = (err?: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        try {
          sessionRef?.close();
        } catch {
          // ignore close errors
        }
        if (err) reject(err);
        else resolve();
      };

      try {
        const session = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
            },
            systemInstruction: `You are a text-to-speech reader for hospital patients. Read aloud ONLY the exact text inside <speak>...</speak> verbatim in its original language (${languageCode}) with warm, calm, clear pronunciation. Do not add greetings, translations, or extra commentary.`,
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              for (const part of message.serverContent?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  chunks.push(Buffer.from(part.inlineData.data, 'base64'));
                }
              }
              if (message.serverContent?.turnComplete) {
                finish();
              }
            },
            onerror: (errEvent) => {
              finish(
                errEvent instanceof Error
                  ? errEvent
                  : new Error(String((errEvent as { message?: string })?.message || 'Live TTS session error'))
              );
            },
            onclose: () => {
              if (!settled) {
                if (chunks.length > 0) finish();
                else finish(new Error('Live TTS session closed before returning audio.'));
              }
            },
          },
        });
        sessionRef = session;
        session.sendClientContent({
          turns: [{ role: 'user', parts: [{ text: `<speak>${text}</speak>` }] }],
          turnComplete: true,
        });
      } catch (err) {
        finish(err);
      }
    });

    const pcmBuffer = Buffer.concat(chunks);
    if (pcmBuffer.length === 0) {
      throw new Error('No audio returned by Live speech fallback.');
    }
    const wavBuffer = pcmToWavBuffer(pcmBuffer, 24000, 1, 16);
    return {
      audioBase64: wavBuffer.toString('base64'),
      mimeType: 'audio/wav',
    };
  }

  // 3. Text-to-Speech Prompt in Patient's Native Language
  app.post('/api/ai/tts', async (req, res) => {
    try {
      const { text, languageCode = 'en-IN' } = req.body as {
        text: string;
        languageCode?: string;
      };

      const cleanedText = (text || '')
        .replace(/[*_`#]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (!cleanedText) {
        res.status(400).json({ error: 'Text is required for speech generation.' });
        return;
      }

      const cacheKey = `${languageCode}::${cleanedText}`;
      const cached = ttsCache.get(cacheKey);
      if (cached) {
        res.json(cached);
        return;
      }

      const callTtsModel = async (
        model: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts',
        lang?: string
      ) =>
        audioAi.interactions.create({
          model,
          input: [
            {
              type: 'text',
              text: cleanedText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: 'Warm, calm, clear hospital reception nurse speaking gently to a patient',
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              lang
                ? { language: lang, voice: 'Kore' }
                : { voice: 'Kore' },
            ],
          },
          store: false,
        });

      const ttsModels: Array<'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts'> = [
        'gemini-3.8-flash-lite-tts',
        'gemini-3.8-flash-tts',
      ];
      const now = Date.now();
      let interaction;
      let lastRateLimitErr: unknown = null;
      let lastErr: unknown = null;

      for (const model of ttsModels) {
        const blockedUntil = ttsDailyExhaustedUntil.get(model) || 0;
        if (blockedUntil > now) {
          continue;
        }
        try {
          interaction = await callTtsModel(model, languageCode);
          break;
        } catch (err) {
          if (isRateLimitError(err)) {
            const waitSec = parseRetryAfterSeconds(err);
            if (isDailyQuotaError(err)) {
              ttsDailyExhaustedUntil.set(model, Date.now() + waitSec * 1000);
              console.warn(
                `TTS model ${model} daily quota reached; resets in ${formatRetryDuration(waitSec)}.`
              );
              lastRateLimitErr = err;
              continue;
            }
            if (waitSec <= 6) {
              await sleep((waitSec + 0.5) * 1000);
              try {
                interaction = await callTtsModel(model, languageCode);
                break;
              } catch (retryErr) {
                if (isRateLimitError(retryErr) && isDailyQuotaError(retryErr)) {
                  const retryWait = parseRetryAfterSeconds(retryErr);
                  ttsDailyExhaustedUntil.set(model, Date.now() + retryWait * 1000);
                }
                lastRateLimitErr = retryErr;
                continue;
              }
            }
            lastRateLimitErr = err;
            continue;
          }

          // Retry once without explicit language code on non-rate-limit errors (e.g. locale tag mismatch)
          try {
            interaction = await callTtsModel(model, undefined);
            break;
          } catch (fallbackErr) {
            if (isRateLimitError(fallbackErr)) {
              if (isDailyQuotaError(fallbackErr)) {
                const waitSec = parseRetryAfterSeconds(fallbackErr);
                ttsDailyExhaustedUntil.set(model, Date.now() + waitSec * 1000);
              }
              lastRateLimitErr = fallbackErr;
            } else {
              lastErr = fallbackErr;
            }
          }
        }
      }

      let payload: { audioBase64: string; mimeType: string } | null = null;
      if (interaction?.output_audio?.data) {
        payload = {
          audioBase64: interaction.output_audio.data,
          mimeType: interaction.output_audio.mime_type || 'audio/wav',
        };
      } else {
        const liveBlockedUntil = ttsDailyExhaustedUntil.get('gemini-4-live') || 0;
        if (liveBlockedUntil <= Date.now()) {
          try {
            payload = await synthesizeViaLiveApi(cleanedText, languageCode);
          } catch (liveErr) {
            if (isRateLimitError(liveErr)) {
              if (isDailyQuotaError(liveErr)) {
                const waitSec = parseRetryAfterSeconds(liveErr);
                ttsDailyExhaustedUntil.set('gemini-4-live', Date.now() + waitSec * 1000);
              }
              lastRateLimitErr = liveErr;
            } else {
              lastErr = liveErr;
            }
          }
        }
      }

      if (!payload) {
        // If all models are currently blocked by daily quota circuit breakers, return accurate 429
        const allModels = [...ttsModels, 'gemini-4-live'] as const;
        const resetTimes = allModels
          .map((m) => ttsDailyExhaustedUntil.get(m) || 0)
          .filter((t) => t > Date.now());
        if (lastRateLimitErr) {
          const retryAfterSeconds = parseRetryAfterSeconds(lastRateLimitErr);
          const retryAfterLabel = formatRetryDuration(retryAfterSeconds);
          const daily = isDailyQuotaError(lastRateLimitErr);
          res.setHeader('Retry-After', String(retryAfterSeconds));
          res.status(429).json({
            error: daily
              ? `Cloud voice daily free-tier limit reached (resets in ${retryAfterLabel}). Upgrade to a billing-enabled API key in Settings > Secrets for higher limits.`
              : `Cloud voice rate limit reached. Please wait ${retryAfterLabel} and try again.`,
            code: daily ? 'DAILY_QUOTA_EXCEEDED' : 'RATE_LIMIT',
            retryAfterSeconds,
            retryAfterLabel,
          });
          return;
        }
        if (resetTimes.length === allModels.length) {
          const earliest = Math.min(...resetTimes);
          const retryAfterSeconds = Math.max(1, Math.ceil((earliest - Date.now()) / 1000));
          const retryAfterLabel = formatRetryDuration(retryAfterSeconds);
          res.setHeader('Retry-After', String(retryAfterSeconds));
          res.status(429).json({
            error: `Cloud voice daily free-tier limit reached (resets in ${retryAfterLabel}). Upgrade to a billing-enabled API key in Settings > Secrets for higher limits.`,
            code: 'DAILY_QUOTA_EXCEEDED',
            retryAfterSeconds,
            retryAfterLabel,
          });
          return;
        }
        throw lastErr || new Error('Failed to generate audio prompt.');
      }

      if (ttsCache.size >= TTS_CACHE_MAX) {
        const oldestKey = ttsCache.keys().next().value;
        if (oldestKey) ttsCache.delete(oldestKey);
      }
      ttsCache.set(cacheKey, payload);

      res.json(payload);
    } catch (err) {
      if (isRateLimitError(err)) {
        const waitSec = parseRetryAfterSeconds(err);
        console.warn(`TTS rate limited; retry in ${formatRetryDuration(waitSec)}.`);
      } else {
        console.error('TTS error:', err);
      }
      sendApiError(res, err, 'Failed to generate audio prompt.');
    }
  });

  // 4. Digitize Uploaded Prescription / Lab Report (OCR & Clinical Extraction)
  app.post('/api/ai/digitize-document', async (req, res) => {
    try {
      const { fileBase64, mimeType, fileName = 'document' } = req.body as {
        fileBase64: string;
        mimeType: string;
        fileName?: string;
      };

      if (!fileBase64 || !mimeType) {
        res.status(400).json({ error: 'File data and mimeType are required.' });
        return;
      }

      const contentType = mimeType === 'application/pdf' ? 'document' : 'image';

      const interaction = await createTextInteractionWithFallback({
        primaryModel: 'gemini-helium',
        fallbackModels: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
        primaryThinkingLevel: 'medium',
        fallbackThinkingLevel: 'low',
        system_instruction:
          'You are a clinical medical document digitization engine. Extract structured clinical entities accurately from handwritten or printed prescriptions, lab reports, and discharge summaries. Flag any out-of-range lab values as isAbnormal: true. Never invent values not visible in the document.',
        input: [
          {
            type: contentType,
            mime_type: mimeType,
            data: fileBase64,
          },
          {
            type: 'text',
            text: `Digitize and structure the clinical content from this medical document (${fileName}).`,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              documentType: { type: 'string' },
              documentDate: { type: 'string' },
              summary: { type: 'string' },
              diagnoses: { type: 'array', items: { type: 'string' } },
              medications: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    dosage: { type: 'string' },
                    frequency: { type: 'string' },
                    timingNote: { type: 'string' },
                  },
                  required: ['name', 'dosage', 'frequency', 'timingNote'],
                },
              },
              labValues: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    testName: { type: 'string' },
                    value: { type: 'string' },
                    unit: { type: 'string' },
                    referenceRange: { type: 'string' },
                    isAbnormal: { type: 'boolean' },
                  },
                  required: ['testName', 'value', 'unit', 'referenceRange', 'isAbnormal'],
                },
              },
            },
            required: ['documentType', 'documentDate', 'summary', 'diagnoses', 'medications', 'labValues'],
          },
        },
      });

      const parsed = parseJsonSafe(interaction.output_text, {
        documentType: 'Medical Record',
        documentDate: 'Unspecified',
        summary: 'Unable to extract structured fields cleanly.',
        diagnoses: [],
        medications: [],
        labValues: [],
      });

      res.json(parsed);
    } catch (err) {
      console.error('Document digitization error:', err);
      sendApiError(res, err, 'Failed to digitize medical document.');
    }
  });

  // 5. Generate Physician-Ready Structured Clinical Summary
  app.post('/api/ai/summarize', async (req, res) => {
    try {
      const {
        language = 'English',
        mode = 'allopathic',
        conversationHistory = [],
        digitizedDocs = [],
        vitals = [],
        patientProfile = {},
      } = req.body as {
        language: string;
        mode?: 'allopathic' | 'ayush';
        conversationHistory: Array<{ role: 'assistant' | 'patient'; text: string }>;
        digitizedDocs?: Array<unknown>;
        vitals?: Array<{ systolic: number; diastolic: number; heartRate: number; recordedAt: string }>;
        patientProfile?: { name?: string; age?: string; gender?: string; abhaId?: string };
      };

      const systemInstruction = `You are a clinical documentation synthesizer creating a physician-ready pre-visit case summary for doctors in Vadodara.
RULES:
- Synthesize the multilingual conversation, any digitized medical documents, and recent patient vitals into a crisp, standardized clinical summary in clear medical English.
- Also write "nativeLanguageSummary" in ${language} so the patient can read/hear an accurate confirmation of what is being sent to the doctor.
- Recommend the single most appropriate specialist from this exact list: ${SPECIALTIES.join(', ')}.
- Extract any prescribed or currently taken medications mentioned in the interview or uploaded prescriptions so the patient can add them to their medication reminder schedule.
- Note: This is a pre-visit structured history draft for the physician to review/edit, never an autonomous diagnosis.`;

      const promptInput = JSON.stringify({
        patientProfile,
        intakeLanguage: language,
        intakeMode: mode,
        conversationHistory,
        digitizedDocuments: digitizedDocs,
        recentVitals: vitals.slice(0, 5),
      });

      const interaction = await createTextInteractionWithFallback({
        primaryModel: 'gemini-helium',
        fallbackModels: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
        primaryThinkingLevel: 'medium',
        fallbackThinkingLevel: 'low',
        system_instruction: systemInstruction,
        input: `Generate a structured physician-ready clinical summary from this patient intake payload:\n${promptInput}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              chiefComplaint: { type: 'string' },
              hpi: { type: 'string' },
              pastMedicalSurgicalHistory: { type: 'string' },
              drugAndAllergyHistory: { type: 'string' },
              familyAndPersonalHistory: { type: 'string' },
              reviewOfSystems: { type: 'string' },
              ayushAssessment: { type: 'string' },
              priorInvestigationsSummary: { type: 'string' },
              redFlagAlert: {
                type: 'object',
                properties: {
                  flagged: { type: 'boolean' },
                  reason: { type: 'string' },
                },
                required: ['flagged', 'reason'],
              },
              recommendedSpecialty: {
                type: 'string',
                enum: [...SPECIALTIES],
              },
              urgencyLevel: {
                type: 'string',
                enum: ['Routine', 'Priority', 'Urgent'],
              },
              nativeLanguageSummary: { type: 'string' },
              extractedMedications: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    dosage: { type: 'string' },
                    frequency: { type: 'string' },
                    timingNote: { type: 'string' },
                  },
                  required: ['name', 'dosage', 'frequency', 'timingNote'],
                },
              },
            },
            required: [
              'chiefComplaint',
              'hpi',
              'pastMedicalSurgicalHistory',
              'drugAndAllergyHistory',
              'familyAndPersonalHistory',
              'reviewOfSystems',
              'ayushAssessment',
              'priorInvestigationsSummary',
              'redFlagAlert',
              'recommendedSpecialty',
              'urgencyLevel',
              'nativeLanguageSummary',
              'extractedMedications',
            ],
          },
        },
      });

      const parsed = parseJsonSafe(interaction.output_text, null);
      if (!parsed) {
        res.status(500).json({ error: 'Failed to structure clinical summary.' });
        return;
      }

      res.json(parsed);
    } catch (err) {
      console.error('Summarize error:', err);
      sendApiError(res, err, 'Failed to generate summary.');
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
