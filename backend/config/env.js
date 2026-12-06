import 'dotenv/config';

const rawMode = (process.env.DATA_STORE_MODE || 'auto').toLowerCase();
const supabaseUrl = process.env.SUPABASE_URL || '';
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || '';
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const mongodbUri = process.env.MONGODB_URI || '';

const hasSupabaseConfig = Boolean(supabaseUrl && supabaseAnonKey && supabaseServiceKey);
const hasMongoConfig = Boolean(mongodbUri);
const hasCloudConfig = hasSupabaseConfig && hasMongoConfig;

let resolvedMode = 'emulator';
if (rawMode === 'cloud') {
  if (!hasCloudConfig) {
    throw new Error('DATA_STORE_MODE=cloud requires SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, and MONGODB_URI.');
  }
  resolvedMode = 'cloud';
} else if (rawMode === 'auto' && hasCloudConfig) {
  resolvedMode = 'cloud';
}

const frontendUrl = (process.env.FRONTEND_URL || '').trim().replace(/\/+$/, '');
const extraOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173,http://localhost:4173')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const allowedOrigins = Array.from(
  new Set([
    ...(frontendUrl ? [frontendUrl] : []),
    ...extraOrigins,
    'http://localhost:5173',
    'http://localhost:4173'
  ])
);

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  requestedMode: rawMode,
  resolvedMode,
  hasSupabaseConfig,
  hasMongoConfig,
  frontendUrl,
  allowedOrigins,
  cloudRegion: process.env.RENDER_REGION || process.env.VERCEL_REGION || process.env.CLOUD_REGION || 'local-dev',
  supabase: {
    url: supabaseUrl,
    anonKey: supabaseAnonKey,
    serviceRoleKey: supabaseServiceKey
  },
  mongodb: {
    uri: mongodbUri,
    dbName: process.env.MONGODB_DB_NAME || 'smart_hotel_cloud'
  },
  rateLimit: {
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
    maxRequests: Number(process.env.RATE_LIMIT_MAX_REQUESTS || 90),
    bookingMaxRequests: Number(process.env.BOOKING_RATE_LIMIT_MAX || 15)
  },
  enableDynamicPricing: (process.env.ENABLE_DYNAMIC_PRICING || 'true').toLowerCase() === 'true',
  roleAccessCodes: {
    admin: (process.env.ADMIN_ACCESS_CODE || 'AETHER-ADMIN-2026').trim(),
    staff: (process.env.STAFF_ACCESS_CODE || 'AETHER-STAFF-2026').trim()
  },
  waitlistWebhookUrl: process.env.WAITLIST_WEBHOOK_URL || '',
  otp: {
    expirySeconds: Number(process.env.OTP_EXPIRY_SECONDS || 300),
    resendCooldownSeconds: Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || 30),
    fromEmail: process.env.OTP_FROM_EMAIL || 'AetherStay Cloud <noreply@aetherstay.cloud>',
    smtpHost: process.env.SMTP_HOST || '',
    smtpPort: Number(process.env.SMTP_PORT || 587),
    smtpSecure: (process.env.SMTP_SECURE || 'false').toLowerCase() === 'true',
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
    gmailWebhookUrl: (process.env.GMAIL_WEBHOOK_URL || '').trim(),
    brevoApiKey: process.env.BREVO_API_KEY || '',
    resendApiKey: process.env.RESEND_API_KEY || '',
    webhookUrl: process.env.OTP_EMAIL_WEBHOOK_URL || ''
  },
  localStorePersist: (process.env.LOCAL_STORE_PERSIST || 'true').toLowerCase() === 'true'
};
