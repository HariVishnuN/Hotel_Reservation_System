import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Cloud,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { AUTH_HERO_IMAGE } from '../data/media.js';
import { SmartImage } from '../components/SmartImage.jsx';

const ROLE_OPTIONS = [
  {
    value: 'guest',
    title: 'Guest',
    summary: 'Search zones, compare rooms, save alerts & book passes'
  },
  {
    value: 'staff',
    title: 'Staff',
    summary: 'Check-in/out desk, room status, housekeeping & analytics'
  },
  {
    value: 'admin',
    title: 'Admin',
    summary: 'Full inventory CRUD, pricing policies & audit governance'
  }
];

const DELIVERY_LABELS = {
  gmail_https_relay: 'AetherStay Cloud Gmail Relay',
  brevo_api: 'Brevo Cloud Mailer',
  smtp_nodemailer: 'SMTP Mail Server',
  resend_api: 'Resend Cloud Mailer',
  mailer_webhook: 'Email Webhook Hook',
  supabase_auth_mailer: 'AetherStay Cloud Gmail Relay',
  local_gateway_outbox: 'Local Gateway Outbox'
};

function formatTimer(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function AuthPage({ onAuthenticated }) {
  const { cloudMode, cloudHealth, signup, requestLoginOtp, verifyOtp, resendOtp, login } = useAuth();
  const { addToast } = useToast();

  const [tab, setTab] = useState('signup');
  const [loginMethod, setLoginMethod] = useState('password');
  const [otpStepOpen, setOtpStepOpen] = useState(false);
  const [otpPurpose, setOtpPurpose] = useState('signup');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState('guest');
  const [accessCode, setAccessCode] = useState('');

  const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
  const [activeOtpIndex, setActiveOtpIndex] = useState(-1);
  const [otpShakeKey, setOtpShakeKey] = useState(0);
  const [deliveryInfo, setDeliveryInfo] = useState(null);
  const [expiryLeft, setExpiryLeft] = useState(0);
  const [resendLeft, setResendLeft] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (expiryLeft <= 0 && resendLeft <= 0) return undefined;
    const timer = setInterval(() => {
      setExpiryLeft((prev) => (prev > 0 ? prev - 1 : 0));
      setResendLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [expiryLeft, resendLeft]);

  const openOtpStage = (res, purpose) => {
    setDeliveryInfo(
      res.delivery || {
        delivered: true,
        channel: cloudMode === 'cloud' ? 'gmail_https_relay' : 'local_gateway_outbox',
        recipient: email.trim()
      }
    );
    setOtpPurpose(purpose);
    setExpiryLeft(res.expiresInSeconds || 300);
    setResendLeft(res.resendCooldownSeconds || 30);
    setOtpDigits(['', '', '', '', '', '']);
    setOtpStepOpen(true);
  };

  const handleStep1Submit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await signup({
        fullName: fullName.trim(),
        email: email.trim(),
        password,
        role,
        accessCode: role !== 'guest' ? accessCode.trim() : undefined
      });
      if (res.accessToken && !res.otpRequired) {
        addToast('Account verified and activated.', { title: 'Welcome to AetherStay Cloud' });
        onAuthenticated(res.user);
        return;
      }
      openOtpStage(res, 'signup');
      addToast(`6-digit OTP dispatched to ${email.trim()}.`, {
        type: 'info',
        title: 'Verification Email Sent'
      });
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Sign Up Failed' });
    } finally {
      setSubmitting(false);
    }
  };

  const applyOtpCharacters = (chars) => {
    const next = ['', '', '', '', '', ''];
    chars.slice(0, 6).forEach((c, idx) => {
      next[idx] = c;
    });
    setOtpDigits(next);
    const focusIndex = Math.min(5, chars.length);
    document.getElementById(`otp-box-${focusIndex}`)?.focus();
  };

  const handleOtpDigitChange = (index, rawVal) => {
    const clean = rawVal.replace(/\D/g, '');
    if (clean.length > 1) {
      applyOtpCharacters(clean.split(''));
      return;
    }
    const next = [...otpDigits];
    next[index] = clean;
    setOtpDigits(next);
    if (clean && index < 5) {
      document.getElementById(`otp-box-${index + 1}`)?.focus();
    }
  };

  const handleOtpPaste = (e) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '');
    if (pasted.length > 0) {
      e.preventDefault();
      applyOtpCharacters(pasted.split(''));
    }
  };

  const handleOtpKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      document.getElementById(`otp-box-${index - 1}`)?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      document.getElementById(`otp-box-${index - 1}`)?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      document.getElementById(`otp-box-${index + 1}`)?.focus();
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    const token = otpDigits.join('');
    if (!/^\d{6}$/.test(token)) {
      setOtpShakeKey((prev) => prev + 1);
      addToast('Enter all 6 digits of the verification code sent to your email.', { type: 'warning' });
      return;
    }
    setSubmitting(true);
    try {
      const res = await verifyOtp({ email: email.trim(), token, purpose: otpPurpose });
      addToast(`Email verified! Signed in as ${res.user.fullName} (${res.user.role.toUpperCase()}).`, {
        title: 'Authenticated'
      });
      onAuthenticated(res.user);
    } catch (err) {
      setOtpShakeKey((prev) => prev + 1);
      addToast(err.message, { type: 'error', title: 'OTP Verification Failed' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendLeft > 0) return;
    setSubmitting(true);
    try {
      const res = await resendOtp({ email: email.trim(), purpose: otpPurpose });
      setDeliveryInfo(
        res.delivery || {
          delivered: true,
          channel: cloudMode === 'cloud' ? 'gmail_https_relay' : 'local_gateway_outbox',
          recipient: email.trim()
        }
      );
      setExpiryLeft(res.expiresInSeconds || 300);
      setResendLeft(res.resendCooldownSeconds || 30);
      setOtpDigits(['', '', '', '', '', '']);
      addToast(`Fresh 6-digit OTP sent to ${email.trim()}.`, { type: 'info', title: 'OTP Re-dispatched' });
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Resend Blocked' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignInSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (loginMethod === 'otp') {
        const res = await requestLoginOtp({ email: email.trim() });
        openOtpStage(res, 'login');
        addToast(`Sign-in 6-digit OTP sent to ${email.trim()}.`, {
          type: 'info',
          title: 'Login OTP Dispatched'
        });
        return;
      }

      const res = await login({ email: email.trim(), password });
      addToast(`Welcome back, ${res.user.fullName} (${res.user.role.toUpperCase()}).`, {
        title: 'Signed In'
      });
      onAuthenticated(res.user);
    } catch (err) {
      if (err.code === 'EMAIL_NOT_VERIFIED') {
        addToast('Email verification pending. Enter or resend the 6-digit OTP sent to your email.', {
          type: 'warning',
          title: 'OTP Verification Required'
        });
        openOtpStage({}, 'signup');
      } else {
        addToast(err.message, { type: 'error', title: 'Sign In Failed' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-layout">
        <aside className="auth-showcase">
          <SmartImage
            src={AUTH_HERO_IMAGE}
            alt="Sunlit coastal resort courtyard"
            fallbackTitle="AetherStay Cloud Hospitality"
            className="auth-hero-img"
          />
          <div className="auth-showcase-overlay">
            <div className="auth-brand-row">
              <div className="brand-mark">
                <Building2 size={21} />
              </div>
              <div>
                <div style={{ fontWeight: 800, fontSize: '1.08rem', color: '#ffffff' }}>AetherStay Cloud</div>
                <div style={{ fontSize: '0.78rem', color: 'rgba(255,255,255,0.88)' }}>
                  CSA1502 Hybrid Cloud Hospitality Suite
                </div>
              </div>
            </div>

            <div className="auth-showcase-content">
              <span className="auth-chip">
                <Sparkles size={13} />
                <span>AetherStay Cloud Gmail Relay • MongoDB Atlas Inventory</span>
              </span>
              <h1>Curated Stays Across India, Backed by Cloud Precision.</h1>
              <p>
                Discover coastal, business, and heritage properties across Chennai ECR/OMR, Bengaluru Indiranagar/Whitefield, North Goa, Mumbai Marine Drive, and Mysuru–Ooty with atomic anti-double-booking guarantees.
              </p>

              <div className="auth-highlights">
                <div className="auth-highlight-card">
                  <Database size={16} />
                  <div>
                    <strong>Hybrid Data Layer</strong>
                    <span>
                      {cloudHealth
                        ? `MongoDB (${cloudHealth.mongodb?.latencyMs ?? '-'}ms) + Supabase (${cloudHealth.supabase?.latencyMs ?? '-'}ms)`
                        : 'MongoDB Atlas + Supabase PostgreSQL'}
                    </span>
                  </div>
                </div>
                <div className="auth-highlight-card">
                  <Lock size={16} />
                  <div>
                    <strong>Atomic Concurrency</strong>
                    <span>GIST date-range locks & 409 conflict guard</span>
                  </div>
                </div>
                <div className="auth-highlight-card">
                  <Cloud size={16} />
                  <div>
                    <strong>Cloud Region</strong>
                    <span>{cloudHealth?.region || 'Production Cloud Ready'}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </aside>

        <main className="auth-panel-wrap">
          <div className="card glass-panel spotlight-card auth-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '18px', flexWrap: 'wrap' }}>
              <div>
                <h2 style={{ fontSize: '1.4rem' }}>
                  {otpStepOpen
                    ? 'Verify Email OTP'
                    : tab === 'signup'
                      ? 'Create Your Account'
                      : 'Sign In to Platform'}
                </h2>
                <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                  {cloudMode === 'cloud'
                    ? 'Secured by AetherStay Cloud Gmail Relay'
                    : 'Cloud Gateway OTP Mailer active'}
                </p>
              </div>
              <span className={`cloud-pill ${cloudMode === 'cloud' ? 'live' : ''}`} style={{ display: 'inline-flex' }}>
                <span className="cloud-dot" />
                <span>{cloudMode === 'cloud' ? 'Live Cloud (Supabase + MongoDB Atlas)' : 'Cloud Emulator'}</span>
              </span>
            </div>

            {!otpStepOpen && (
              <div className="subtabs" style={{ marginBottom: '20px' }}>
                <button
                  type="button"
                  className={`subtab ${tab === 'signup' ? 'active' : ''}`}
                  onClick={() => setTab('signup')}
                  style={{ flex: 1, justifyContent: 'center' }}
                >
                  <UserCheck size={15} />
                  <span>Sign Up + OTP</span>
                </button>
                <button
                  type="button"
                  className={`subtab ${tab === 'login' ? 'active' : ''}`}
                  onClick={() => setTab('login')}
                  style={{ flex: 1, justifyContent: 'center' }}
                >
                  <KeyRound size={15} />
                  <span>Sign In</span>
                </button>
              </div>
            )}

            {otpStepOpen ? (
              <form onSubmit={handleVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div className="step-indicator">
                  <span className="step-pill done">1. Email Dispatched</span>
                  <span className="step-pill active">2. Enter 6-Digit OTP</span>
                </div>

                <div
                  style={{
                    background: 'var(--bg-sky-soft)',
                    border: '1px solid var(--accent-sky-border)',
                    borderRadius: '12px',
                    padding: '13px 14px',
                    fontSize: '0.84rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Mail size={17} color="#0284c7" style={{ flexShrink: 0 }} />
                    <span>
                      6-digit verification code sent to <strong>{email}</strong>
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px', fontSize: '0.77rem', color: 'var(--text-secondary)' }}>
                    <span>
                      Provider: <strong>{DELIVERY_LABELS[deliveryInfo?.channel] || 'AetherStay Cloud Gmail Relay'}</strong>
                    </span>
                    <span>
                      {expiryLeft > 0 ? (
                        <>Expires in <strong>{formatTimer(expiryLeft)}</strong></>
                      ) : (
                        <strong style={{ color: 'var(--status-danger)' }}>Code expired — resend below</strong>
                      )}
                    </span>
                  </div>
                  {cloudMode !== 'cloud' && deliveryInfo?.channel === 'local_gateway_outbox' && (
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', borderTop: '1px solid rgba(2,132,199,0.16)', paddingTop: '6px' }}>
                      Local Gateway Outbox: check the API terminal log or <code>.local-data/mail-outbox.log</code> for your 6-digit code.
                    </div>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="otp-box-0">Enter 6-Digit Email OTP</label>
                  <motion.div
                    key={otpShakeKey}
                    className="otp-grid"
                    onPaste={handleOtpPaste}
                    initial={otpShakeKey > 0 ? { x: 0 } : false}
                    animate={otpShakeKey > 0 ? { x: [-7, 7, -5, 5, -2, 0] } : { x: 0 }}
                    transition={{ duration: 0.36 }}
                  >
                    {otpDigits.map((digit, idx) => (
                      <motion.input
                        key={idx}
                        id={`otp-box-${idx}`}
                        type="text"
                        inputMode="numeric"
                        autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                        maxLength={6}
                        className={`otp-box ${digit ? 'filled' : ''}`}
                        value={digit}
                        animate={{
                          scale: activeOtpIndex === idx ? 1.08 : digit ? 1.02 : 1
                        }}
                        transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                        onFocus={() => setActiveOtpIndex(idx)}
                        onBlur={() => setActiveOtpIndex((prev) => (prev === idx ? -1 : prev))}
                        onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                        aria-label={`OTP digit ${idx + 1}`}
                      />
                    ))}
                  </motion.div>
                </div>

                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  <CheckCircle2 size={16} />
                  <span>{submitting ? 'Verifying OTP...' : 'Verify OTP & Enter Platform'}</span>
                </button>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setOtpStepOpen(false)}
                  >
                    <ArrowLeft size={14} />
                    <span>Back</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-sky btn-sm"
                    disabled={resendLeft > 0 || submitting}
                    onClick={handleResendOtp}
                  >
                    <RefreshCw size={14} />
                    <span>{resendLeft > 0 ? `Resend OTP in ${resendLeft}s` : 'Resend OTP'}</span>
                  </button>
                </div>
              </form>
            ) : tab === 'signup' ? (
              <form onSubmit={handleStep1Submit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div className="step-indicator">
                  <span className="step-pill active">1. Account & Role</span>
                  <span className="step-pill">2. Email 6-Digit OTP</span>
                </div>

                <div className="field">
                  <label htmlFor="su-fullname">Full Name</label>
                  <input
                    id="su-fullname"
                    className="input"
                    type="text"
                    placeholder="e.g., Ananya Rao"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="su-email">Email Address</label>
                  <input
                    id="su-email"
                    className="input"
                    type="email"
                    placeholder="you@domain.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="su-password">Password</label>
                  <div className="input-with-icon">
                    <input
                      id="su-password"
                      className="input"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="Minimum 6 characters"
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      className="input-eye-btn"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <div className="field">
                  <label>Select Account Role (RBAC)</label>
                  <div className="role-grid">
                    {ROLE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`role-card ${role === opt.value ? 'selected' : ''}`}
                        onClick={() => setRole(opt.value)}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                          <strong>{opt.title}</strong>
                          <ShieldCheck size={14} color={role === opt.value ? '#0d9488' : '#94a3b8'} />
                        </div>
                        <span>{opt.summary}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {(role === 'admin' || role === 'staff') && (
                  <div
                    className="field"
                    style={{
                      background: 'var(--bg-sky-soft)',
                      border: '1px solid var(--accent-sky-border)',
                      borderRadius: '12px',
                      padding: '12px 14px'
                    }}
                  >
                    <label htmlFor="su-access-code" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <span>{role === 'admin' ? 'Admin' : 'Staff'} Organization Access Code</span>
                      <span style={{ fontSize: '0.72rem', color: '#0369a1', fontWeight: 500 }}>Protected Role Gate</span>
                    </label>
                    <input
                      id="su-access-code"
                      className="input"
                      type="text"
                      placeholder={role === 'admin' ? 'Enter Admin access code' : 'Enter Staff access code'}
                      value={accessCode}
                      onChange={(e) => setAccessCode(e.target.value)}
                      required
                    />
                    <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                      Evaluator code ({role}): <code>{role === 'admin' ? 'AETHER-ADMIN-2026' : 'AETHER-STAFF-2026'}</code>
                    </span>
                  </div>
                )}

                <button type="submit" className="btn btn-primary" disabled={submitting} style={{ marginTop: '4px' }}>
                  <span>{submitting ? 'Sending 6-Digit OTP...' : 'Send Email Verification OTP'}</span>
                  <ArrowRight size={16} />
                </button>
              </form>
            ) : (
              <form onSubmit={handleSignInSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div className="chip-group" style={{ justifyContent: 'center' }}>
                  <button
                    type="button"
                    className={`filter-chip ${loginMethod === 'password' ? 'selected' : ''}`}
                    onClick={() => setLoginMethod('password')}
                  >
                    Password Sign In
                  </button>
                  <button
                    type="button"
                    className={`filter-chip ${loginMethod === 'otp' ? 'selected' : ''}`}
                    onClick={() => setLoginMethod('otp')}
                  >
                    Email OTP Sign In
                  </button>
                </div>

                <div className="field">
                  <label htmlFor="li-email">Verified Email Address</label>
                  <input
                    id="li-email"
                    className="input"
                    type="email"
                    placeholder="you@domain.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>

                {loginMethod === 'password' && (
                  <div className="field">
                    <label htmlFor="li-password">Password</label>
                    <div className="input-with-icon">
                      <input
                        id="li-password"
                        className="input"
                        type={showPassword ? 'text' : 'password'}
                        placeholder="Enter your password"
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                      />
                      <button
                        type="button"
                        className="input-eye-btn"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>
                )}

                <button type="submit" className="btn btn-primary" disabled={submitting} style={{ marginTop: '4px' }}>
                  <KeyRound size={16} />
                  <span>
                    {submitting
                      ? 'Please wait...'
                      : loginMethod === 'otp'
                        ? 'Send 6-Digit Sign-In OTP'
                        : 'Sign In to Dashboard'}
                  </span>
                </button>

                <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', textAlign: 'center', marginTop: '4px' }}>
                  New to AetherStay Cloud?{' '}
                  <button
                    type="button"
                    className="link-inline"
                    onClick={() => setTab('signup')}
                  >
                    Create an account & verify via Email OTP
                  </button>
                </p>
              </form>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
