import { Router } from 'express';
import { config } from '../config/env.js';
import { getDataStore } from '../store/index.js';
import { authenticate, issueEmulatorToken } from '../middleware/auth.js';
import { computeLoyaltySummary } from '../services/loyaltyService.js';
import { sendError } from '../utils/errors.js';
import { authLoginSchema, authSignupSchema, resendOtpSchema, verifyOtpSchema } from '../validators/schemas.js';

export const authRouter = Router();

authRouter.get('/me', authenticate({ optional: true }), async (req, res) => {
  let loyalty = null;
  if (req.user) {
    try {
      const store = getDataStore();
      const reservations = await store.listReservations({
        userId: req.user.id,
        guestEmail: req.user.email
      });
      loyalty = computeLoyaltySummary(reservations);
    } catch {
      loyalty = computeLoyaltySummary([]);
    }
  }
  res.json({
    authenticated: Boolean(req.user),
    user: req.user,
    cloudMode: config.resolvedMode,
    cloudRegion: config.cloudRegion,
    loyalty
  });
});

authRouter.post('/signup', async (req, res, next) => {
  try {
    const parsed = authSignupSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_SIGNUP', 'Invalid signup details.', parsed.error.flatten());
    }

    const { accessCode, ...signupPayload } = parsed.data;
    if (signupPayload.role === 'admin' && config.roleAccessCodes.admin && accessCode !== config.roleAccessCodes.admin) {
      return sendError(
        res,
        403,
        'INVALID_ACCESS_CODE',
        'Invalid Admin access code. Enter the organization Admin registration code.'
      );
    }
    if (signupPayload.role === 'staff' && config.roleAccessCodes.staff && accessCode !== config.roleAccessCodes.staff) {
      return sendError(
        res,
        403,
        'INVALID_ACCESS_CODE',
        'Invalid Staff access code. Enter the organization Staff registration code.'
      );
    }

    const store = getDataStore();
    if (config.resolvedMode === 'cloud') {
      const result = await store.signupCloudUser(signupPayload);
      return res.status(201).json({
        mode: 'cloud',
        ...result
      });
    }

    const result = await store.registerEmulatorUser(signupPayload);
    await store.appendAuditLog({
      actorId: result.user.id,
      actorEmail: result.user.email,
      actorRole: result.user.role,
      action: 'USER_SIGNUP_OTP_SENT',
      entityType: 'profile',
      entityId: result.user.id,
      metadata: { role: result.user.role, channel: result.deliveryChannel, messageId: result.messageId },
      ipAddress: req.ip
    });
    return res.status(201).json({
      mode: 'emulator',
      otpRequired: true,
      email: result.user.email,
      role: result.user.role,
      delivery: {
        delivered: result.delivered,
        channel: result.deliveryChannel,
        recipient: result.user.email,
        messageId: result.messageId
      },
      expiresInSeconds: result.expiresInSeconds,
      resendCooldownSeconds: result.resendCooldownSeconds
    });
  } catch (err) {
    return next(err);
  }
});

authRouter.post('/login-otp', async (req, res, next) => {
  try {
    const parsed = resendOtpSchema.safeParse({ ...req.body, purpose: 'login' });
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_EMAIL', 'Provide a valid email address.');
    }

    const store = getDataStore();
    if (config.resolvedMode === 'cloud') {
      const result = await store.sendLoginOtpCloud({ email: parsed.data.email });
      return res.json({ mode: 'cloud', ...result });
    }

    const result = await store.sendLoginOtpEmulator({ email: parsed.data.email });
    return res.json({ mode: 'emulator', ...result });
  } catch (err) {
    return next(err);
  }
});

authRouter.post('/verify-otp', async (req, res, next) => {
  try {
    const parsed = verifyOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_OTP_PAYLOAD', 'Enter a valid email and 6-digit OTP code.', parsed.error.flatten());
    }

    const store = getDataStore();
    if (config.resolvedMode === 'cloud') {
      const result = await store.verifyCloudOtp(parsed.data);
      await store.appendAuditLog({
        actorId: result.user.id,
        actorEmail: result.user.email,
        actorRole: result.user.role,
        action: 'USER_OTP_VERIFIED',
        entityType: 'profile',
        entityId: result.user.id,
        metadata: { mode: 'cloud', purpose: parsed.data.purpose },
        ipAddress: req.ip
      });
      return res.json({ mode: 'cloud', ...result });
    }

    const user = await store.verifyEmulatorOtp(parsed.data);
    const accessToken = issueEmulatorToken(user);
    await store.appendAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'USER_OTP_VERIFIED',
      entityType: 'profile',
      entityId: user.id,
      metadata: { mode: 'emulator', role: user.role, purpose: parsed.data.purpose },
      ipAddress: req.ip
    });
    return res.json({ mode: 'emulator', user, accessToken });
  } catch (err) {
    return next(err);
  }
});

authRouter.post('/resend-otp', async (req, res, next) => {
  try {
    const parsed = resendOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_EMAIL', 'Provide a valid email address.');
    }

    const store = getDataStore();
    if (config.resolvedMode === 'cloud') {
      const result = await store.resendCloudOtp(parsed.data);
      return res.json({ mode: 'cloud', ...result });
    }

    const result = await store.resendEmulatorOtp(parsed.data);
    return res.json({
      mode: 'emulator',
      delivery: {
        delivered: result.delivered,
        channel: result.deliveryChannel,
        recipient: parsed.data.email.toLowerCase(),
        messageId: result.messageId
      },
      expiresInSeconds: result.expiresInSeconds,
      resendCooldownSeconds: result.resendCooldownSeconds
    });
  } catch (err) {
    return next(err);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = authLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'INVALID_CREDENTIALS_FORMAT', 'Invalid login credentials format.', parsed.error.flatten());
    }

    const store = getDataStore();
    if (config.resolvedMode === 'cloud') {
      const result = await store.loginCloudUser(parsed.data);
      return res.json({ mode: 'cloud', ...result });
    }

    const user = await store.loginEmulatorUser(parsed.data);
    const accessToken = issueEmulatorToken(user);
    return res.json({ mode: 'emulator', user, accessToken });
  } catch (err) {
    return next(err);
  }
});
