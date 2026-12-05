import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { config } from '../config/env.js';

const ephemeralEmulatorSecret = process.env.EMULATOR_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

let supabaseAuthClient = null;
if (config.hasSupabaseConfig) {
  supabaseAuthClient = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

export function issueEmulatorToken(user) {
  const payload = {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    exp: Date.now() + 1000 * 60 * 60 * 12
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', ephemeralEmulatorSecret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyEmulatorToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return null;
  }
  const [encoded, sig] = token.split('.');
  const expectedSig = crypto
    .createHmac('sha256', ephemeralEmulatorSecret)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return {
      id: parsed.id,
      email: parsed.email,
      fullName: parsed.fullName,
      role: parsed.role
    };
  } catch {
    return null;
  }
}

async function resolveCloudUser(token) {
  if (!supabaseAuthClient) {
    return null;
  }
  const { data, error } = await supabaseAuthClient.auth.getUser(token);
  if (error || !data?.user) {
    return null;
  }

  const { data: profile } = await supabaseAuthClient
    .from('profiles')
    .select('id, email, full_name, role')
    .eq('id', data.user.id)
    .maybeSingle();

  return {
    id: data.user.id,
    email: profile?.email || data.user.email,
    fullName: profile?.full_name || data.user.user_metadata?.full_name || data.user.email?.split('@')[0] || 'Guest',
    role: profile?.role || 'guest'
  };
}

export function authenticate({ optional = false } = {}) {
  return async (req, res, next) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!token) {
      if (optional) {
        req.user = null;
        return next();
      }
      return res.status(401).json({
        error: 'Authentication required. Sign in via Supabase Auth.',
        code: 'UNAUTHORIZED'
      });
    }

    try {
      const user = config.resolvedMode === 'cloud'
        ? await resolveCloudUser(token)
        : verifyEmulatorToken(token);

      if (!user) {
        if (optional) {
          req.user = null;
          return next();
        }
        return res.status(401).json({
          error: 'Session token is invalid or expired.',
          code: 'INVALID_TOKEN'
        });
      }

      req.user = user;
      return next();
    } catch (err) {
      return res.status(401).json({
        error: 'Unable to validate authentication token.',
        code: 'AUTH_VERIFICATION_FAILED'
      });
    }
  };
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Authentication required.',
        code: 'UNAUTHORIZED'
      });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Access restricted. Required role: ${roles.join(' or ')}.`,
        code: 'FORBIDDEN'
      });
    }
    return next();
  };
}
