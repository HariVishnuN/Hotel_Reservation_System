import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PassThrough, Readable } from 'node:stream';

process.env.DATA_STORE_MODE = 'emulator';
process.env.LOCAL_STORE_PERSIST = 'false';
process.env.RATE_LIMIT_MAX_REQUESTS = '500';
process.env.BOOKING_RATE_LIMIT_MAX = '100';

const { createApp } = await import('../backend/app.js');
const { LocalEmulatorStore } = await import('../backend/store/localEmulatorStore.js');
const { resetDataStoreForTests } = await import('../backend/store/index.js');
const { createRateLimiter } = await import('../backend/middleware/rateLimiter.js');
const { addDaysIso, todayIsoUtc } = await import('../backend/utils/dates.js');

function apiCall(app, path, { method = 'GET', body, token, headers: extraHeaders = {} } = {}) {
  return new Promise((resolve, reject) => {
    const rawBody = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = new Readable({
      read() {
        if (rawBody) this.push(rawBody);
        this.push(null);
      }
    });

    const mockSocket = new PassThrough();
    mockSocket.remoteAddress = '127.0.0.1';

    req.url = path;
    req.method = method;
    req.headers = { host: 'localhost', ...Object.fromEntries(Object.entries(extraHeaders).map(([k, v]) => [k.toLowerCase(), v])) };
    if (token) req.headers.authorization = `Bearer ${token}`;
    if (rawBody) {
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(rawBody.length);
    }
    req.connection = mockSocket;
    req.socket = mockSocket;

    const res = new http.ServerResponse(req);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      return origWrite(chunk, encoding, cb);
    };

    res.end = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      const text = Buffer.concat(chunks).toString('utf8');
      let parsed = text;
      try {
        parsed = JSON.parse(text);
      } catch {
      }
      resolve({ status: res.statusCode, headers: res.getHeaders(), body: parsed });
      return origEnd(chunk, encoding, cb);
    };

    app.handle(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

async function registerVerifiedUser(
  app,
  store,
  { email, fullName, password = 'Password123!', role = 'guest', accessCode }
) {
  const effectiveCode = accessCode !== undefined
    ? accessCode
    : role === 'admin'
      ? 'AETHER-ADMIN-2026'
      : role === 'staff'
        ? 'AETHER-STAFF-2026'
        : undefined;

  const signup = await apiCall(app, '/api/auth/signup', {
    method: 'POST',
    body: { email, fullName, password, role, ...(effectiveCode ? { accessCode: effectiveCode } : {}) }
  });
  assert.equal(signup.status, 201);
  assert.equal(signup.body.otpRequired, true);
  assert.equal(signup.body.emulatorOtpPreview, undefined);
  assert.equal(signup.body.delivery.delivered, true);

  const otpCode = store.getLastDispatchedOtpForTest(email);
  assert.match(otpCode, /^\d{6}$/);

  const verified = await apiCall(app, '/api/auth/verify-otp', {
    method: 'POST',
    body: { email, token: otpCode }
  });
  assert.equal(verified.status, 200);
  assert.equal(verified.body.user.role, role);
  return verified.body.accessToken;
}

describe('AetherStay Cloud Zone Catalog, Real OTP & Retention API Suite', () => {
  let app;
  let store;

  beforeEach(() => {
    store = new LocalEmulatorStore({ persist: false, otpExpirySeconds: 300, otpCooldownSeconds: 30 });
    resetDataStoreForTests(store);
    app = createApp();
  });

  it('dispatches OTP via backend mailer without leaking code over HTTP and validates verification flow', async () => {
    const email = 'ananya.verify@example.com';
    const password = 'SecureStayPassword!';

    const signup = await apiCall(app, '/api/auth/signup', {
      method: 'POST',
      body: { email, fullName: 'Ananya Rao', password, role: 'staff', accessCode: 'AETHER-STAFF-2026' }
    });
    assert.equal(signup.status, 201);
    assert.equal(signup.body.otpRequired, true);
    assert.equal(signup.body.emulatorOtpPreview, undefined);
    assert.equal(signup.body.delivery.recipient, email);

    const dispatchedOtp = store.getLastDispatchedOtpForTest(email);
    assert.match(dispatchedOtp, /^\d{6}$/);

    const loginBeforeVerify = await apiCall(app, '/api/auth/login', {
      method: 'POST',
      body: { email, password }
    });
    assert.equal(loginBeforeVerify.status, 403);
    assert.equal(loginBeforeVerify.body.error.code, 'EMAIL_NOT_VERIFIED');

    const wrongOtp = await apiCall(app, '/api/auth/verify-otp', {
      method: 'POST',
      body: { email, token: dispatchedOtp === '000000' ? '111111' : '000000' }
    });
    assert.equal(wrongOtp.status, 400);
    assert.equal(wrongOtp.body.error.code, 'INVALID_OTP');

    const cooldownHit = await apiCall(app, '/api/auth/resend-otp', {
      method: 'POST',
      body: { email }
    });
    assert.equal(cooldownHit.status, 429);
    assert.equal(cooldownHit.body.error.code, 'OTP_RESEND_COOLDOWN');

    const verified = await apiCall(app, '/api/auth/verify-otp', {
      method: 'POST',
      body: { email, token: dispatchedOtp }
    });
    assert.equal(verified.status, 200);
    assert.equal(verified.body.user.role, 'staff');
    assert.ok(verified.body.accessToken);

    const loginAfterVerify = await apiCall(app, '/api/auth/login', {
      method: 'POST',
      body: { email, password }
    });
    assert.equal(loginAfterVerify.status, 200);
    assert.equal(loginAfterVerify.body.user.email, email);

    store = new LocalEmulatorStore({ persist: false, otpExpirySeconds: 300, otpCooldownSeconds: 0 });
    resetDataStoreForTests(store);
    const emailOtpUser = 'otplogin.user@example.com';
    await registerVerifiedUser(app, store, { email: emailOtpUser, fullName: 'OTP Login User', role: 'guest' });
    const reqOtp = await apiCall(app, '/api/auth/login-otp', {
      method: 'POST',
      body: { email: emailOtpUser }
    });
    assert.equal(reqOtp.status, 200);
    assert.equal(reqOtp.body.otpRequired, true);
    const loginOtpCode = store.getLastDispatchedOtpForTest(emailOtpUser);
    const verifiedLogin = await apiCall(app, '/api/auth/verify-otp', {
      method: 'POST',
      body: { email: emailOtpUser, token: loginOtpCode, purpose: 'login' }
    });
    assert.equal(verifiedLogin.status, 200);
    assert.equal(verifiedLogin.body.user.email, emailOtpUser);

    const health = await apiCall(app, '/api/health');
    assert.equal(health.status, 200);
    assert.ok(health.body.region);
    assert.ok(health.body.mongodb.cluster);
    assert.ok(health.body.supabase.host);
  });

  it('rejects expired OTP codes and dispatches fresh code on resend after cooldown', async () => {
    const expiredStore = new LocalEmulatorStore({ persist: false, otpExpirySeconds: -1, otpCooldownSeconds: 0 });
    resetDataStoreForTests(expiredStore);
    const email = 'expired.user@example.com';
    await apiCall(app, '/api/auth/signup', {
      method: 'POST',
      body: { email, fullName: 'Expired Test', password: 'Password123!', role: 'guest' }
    });
    const code = expiredStore.getLastDispatchedOtpForTest(email);
    const expiredAttempt = await apiCall(app, '/api/auth/verify-otp', {
      method: 'POST',
      body: { email, token: code }
    });
    assert.equal(expiredAttempt.status, 400);
    assert.equal(expiredAttempt.body.error.code, 'OTP_EXPIRED');

    const resendStore = new LocalEmulatorStore({ persist: false, otpExpirySeconds: 300, otpCooldownSeconds: 0 });
    resetDataStoreForTests(resendStore);
    await apiCall(app, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'resend.user@example.com', fullName: 'Resend User', password: 'Password123!', role: 'guest' }
    });
    const resent = await apiCall(app, '/api/auth/resend-otp', {
      method: 'POST',
      body: { email: 'resend.user@example.com' }
    });
    assert.equal(resent.status, 200);
    assert.equal(resent.body.delivery.delivered, true);
    assert.match(resendStore.getLastDispatchedOtpForTest('resend.user@example.com'), /^\d{6}$/);
  });

  it('loads hotels, inns, and heritage stays with bookedRanges, zone, category, and city/area filters', async () => {
    const guestToken = await registerVerifiedUser(app, store, {
      email: 'guest.zone@example.com',
      fullName: 'Guest Zone',
      role: 'guest'
    });

    const checkIn = addDaysIso(todayIsoUtc(), 10);
    const checkOut = addDaysIso(todayIsoUtc(), 13);

    const allRooms = await apiCall(app, `/api/rooms?checkIn=${checkIn}&checkOut=${checkOut}`, { token: guestToken });
    assert.equal(allRooms.status, 200);
    assert.equal(allRooms.body.rooms.length, 26);
    assert.ok(allRooms.body.rooms.every((r) => r.roomStatus !== 'Maintenance'));
    const sample = allRooms.body.rooms[0];
    for (const field of [
      'hotelId',
      'hotelName',
      'stayCategory',
      'zone',
      'city',
      'area',
      'landmark',
      'roomId',
      'roomType',
      'roomCapacity',
      'pricesPerNight',
      'effectivePricePerNight',
      'roomStatus',
      'facilities',
      'bookedRanges'
    ]) {
      assert.ok(sample[field] !== undefined, `Missing field: ${field}`);
    }

    const innsOnly = await apiCall(app, '/api/rooms?stayCategory=Inn', { token: guestToken });
    assert.equal(innsOnly.status, 200);
    assert.equal(innsOnly.body.rooms.length, 9);
    assert.ok(innsOnly.body.rooms.every((r) => r.stayCategory === 'Inn'));

    const heritageOnly = await apiCall(app, '/api/rooms?stayCategory=Heritage+Hotel', { token: guestToken });
    assert.equal(heritageOnly.status, 200);
    assert.equal(heritageOnly.body.rooms.length, 6);

    const chennaiRooms = await apiCall(
      app,
      `/api/rooms?zone=South+Zone&cityArea=OMR&checkIn=${checkIn}&checkOut=${checkOut}&minCapacity=`,
      { token: guestToken }
    );
    assert.equal(chennaiRooms.status, 200);
    assert.ok(chennaiRooms.body.rooms.length >= 3);
    assert.equal(chennaiRooms.body.rooms[0].hotelId, 'INN-CHN-02');
    assert.equal(chennaiRooms.body.rooms[0].city, 'Chennai');

    const mysuruRooms = await apiCall(app, '/api/rooms?search=Ooty', { token: guestToken });
    assert.equal(mysuruRooms.status, 200);
    assert.ok(mysuruRooms.body.rooms.length >= 3);
    assert.equal(mysuruRooms.body.rooms[0].hotelId, 'INN-OTY-05');
  });

  it('synchronizes bookedRanges on booking, checkout/cancel, and supports saved stays & loyalty perks', async () => {
    const guestToken = await registerVerifiedUser(app, store, {
      email: 'repeat.guest@example.com',
      fullName: 'Repeat Guest',
      role: 'guest'
    });
    const adminToken = await registerVerifiedUser(app, store, {
      email: 'staff.alerts@example.com',
      fullName: 'Desk Staff Alerts',
      role: 'staff'
    });

    const saveRes = await apiCall(app, '/api/saved-stays', {
      method: 'POST',
      token: guestToken,
      body: {
        hotelId: 'HTL-CHN-01',
        roomId: 'RM-204',
        targetMaxPrice: 130,
        alertOnPriceDrop: true,
        alertOnAvailable: true
      }
    });
    assert.equal(saveRes.status, 201);

    const priceDrop = await apiCall(app, '/api/rooms/HTL-CHN-01/RM-204', {
      method: 'PATCH',
      token: adminToken,
      body: { pricePerNight: 120 }
    });
    assert.equal(priceDrop.status, 200);
    assert.equal(priceDrop.body.room.pricesPerNight, 120);

    const savedList = await apiCall(app, '/api/saved-stays', { token: guestToken });
    assert.equal(savedList.status, 200);
    assert.equal(savedList.body.savedStays.length, 1);
    assert.ok(savedList.body.savedStays[0].lastAlertMessage.includes('120'));

    const checkInDate = addDaysIso(todayIsoUtc(), 20);
    const checkOutDate = addDaysIso(todayIsoUtc(), 23);

    const [resA, resB] = await Promise.all([
      apiCall(app, '/api/reservations', {
        method: 'POST',
        token: guestToken,
        body: { hotelId: 'HTL-BLR-01', roomId: 'RM-102', checkInDate, checkOutDate, guestsCount: 2 }
      }),
      apiCall(app, '/api/reservations', {
        method: 'POST',
        token: guestToken,
        body: { hotelId: 'HTL-BLR-01', roomId: 'RM-102', checkInDate, checkOutDate, guestsCount: 2 }
      })
    ]);
    assert.deepEqual([resA.status, resB.status].sort(), [201, 409]);

    const roomsAfterBook = await apiCall(
      app,
      `/api/rooms?hotelId=HTL-BLR-01&checkIn=${checkInDate}&checkOut=${checkOutDate}`,
      { token: guestToken }
    );
    const rm102 = roomsAfterBook.body.rooms.find((r) => r.roomId === 'RM-102');
    assert.equal(rm102.isAvailableForDates, false);
    assert.equal(rm102.bookedRanges.length, 1);

    const winner = resA.status === 201 ? resA.body.reservation : resB.body.reservation;
    await apiCall(app, `/api/reservations/${winner.reservationId}/check-in`, { method: 'PATCH', token: adminToken });
    await apiCall(app, `/api/reservations/${winner.reservationId}/check-out`, { method: 'PATCH', token: adminToken });

    const roomsAfterCheckout = await apiCall(
      app,
      `/api/rooms?hotelId=HTL-BLR-01&checkIn=${checkInDate}&checkOut=${checkOutDate}`,
      { token: guestToken }
    );
    const rm102Free = roomsAfterCheckout.body.rooms.find((r) => r.roomId === 'RM-102');
    assert.equal(rm102Free.isAvailableForDates, true);
    assert.equal(rm102Free.bookedRanges.length, 0);

    const me = await apiCall(app, '/api/auth/me', { token: guestToken });
    assert.equal(me.status, 200);
    assert.ok(me.body.loyalty.points >= 250);
    assert.equal(me.body.loyalty.completedStays, 1);
  });

  it('throttles excessive requests with HTTP 429 and Retry-After header', async () => {
    const limiter = createRateLimiter({ keyPrefix: 'test-throttle-3', maxRequests: 2, windowMs: 60000 });
    const statuses = [];
    for (let i = 0; i < 3; i += 1) {
      let status = 200;
      const headers = {};
      const req = { headers: {}, ip: '10.0.0.15' };
      const res = {
        setHeader(k, v) { headers[k] = v; },
        status(code) { status = code; return this; },
        json() { return this; }
      };
      limiter(req, res, () => {});
      statuses.push({ status, hasRetryAfter: Boolean(headers['Retry-After']) });
    }
    assert.equal(statuses[0].status, 200);
    assert.equal(statuses[1].status, 200);
    assert.equal(statuses[2].status, 429);
    assert.equal(statuses[2].hasRetryAfter, true);
  });

  it('recommends stays via AI Concierge NLP scoring', async () => {
    const checkIn = addDaysIso(todayIsoUtc(), 14);
    const checkOut = addDaysIso(todayIsoUtc(), 16);
    const res = await apiCall(app, '/api/concierge/recommend', {
      method: 'POST',
      body: {
        query: 'Quiet coastal stay in Chennai ECR under ₹6000',
        checkIn,
        checkOut,
        guests: 2
      }
    });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.recommendations));
    assert.ok(res.body.recommendations.length >= 1 && res.body.recommendations.length <= 5);
    const top = res.body.recommendations[0];
    assert.ok(typeof top.matchScore === 'number' && top.matchScore <= 100);
    assert.ok(Array.isArray(top.matchReasons) && top.matchReasons.length >= 1);
    assert.ok(typeof top.dynamicNightlyRate === 'number');
    assert.ok(top.savingsOrSurgeLabel);
    assert.equal(top.city, 'Chennai');
  });

  it('auto-promotes #1 waitlist entry to promoted with 15m hold on cancel and supports 1-click claim', async () => {
    const ownerToken = await registerVerifiedUser(app, store, {
      email: 'owner.cancel@example.com',
      fullName: 'Owner Cancel',
      role: 'guest'
    });
    const waiterOneToken = await registerVerifiedUser(app, store, {
      email: 'waiter.one@example.com',
      fullName: 'Waiter One',
      role: 'guest'
    });
    const waiterTwoToken = await registerVerifiedUser(app, store, {
      email: 'waiter.two@example.com',
      fullName: 'Waiter Two',
      role: 'guest'
    });

    const checkInDate = addDaysIso(todayIsoUtc(), 30);
    const checkOutDate = addDaysIso(todayIsoUtc(), 32);

    const book = await apiCall(app, '/api/reservations', {
      method: 'POST',
      token: ownerToken,
      body: { hotelId: 'HTL-CHN-01', roomId: 'RM-101', checkInDate, checkOutDate, guestsCount: 2 }
    });
    assert.equal(book.status, 201);

    const w1 = await apiCall(app, '/api/waitlist', {
      method: 'POST',
      token: waiterOneToken,
      body: { hotelId: 'HTL-CHN-01', roomId: 'RM-101', roomType: 'Standard', checkInDate, checkOutDate }
    });
    assert.equal(w1.status, 201);

    await new Promise((r) => setTimeout(r, 15));

    const w2 = await apiCall(app, '/api/waitlist', {
      method: 'POST',
      token: waiterTwoToken,
      body: { hotelId: 'HTL-CHN-01', roomId: 'RM-101', roomType: 'Standard', checkInDate, checkOutDate }
    });
    assert.equal(w2.status, 201);

    const cancelled = await apiCall(app, `/api/reservations/${book.body.reservation.reservationId}/cancel`, {
      method: 'PATCH',
      token: ownerToken
    });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.notifiedWaitlist.length, 1);
    assert.equal(cancelled.body.notifiedWaitlist[0].waitlistId, w1.body.entry.waitlistId);
    assert.equal(cancelled.body.notifiedWaitlist[0].status, 'promoted');
    assert.ok(cancelled.body.notifiedWaitlist[0].holdExpiresAt);
    assert.equal(cancelled.body.notifiedWaitlist[0].notificationPayload.emailDelivery.delivered, true);

    const listW2 = await apiCall(app, '/api/waitlist', { token: waiterTwoToken });
    assert.equal(listW2.body.waitlist[0].status, 'Waiting');

    const claimed = await apiCall(app, `/api/waitlist/${w1.body.entry.waitlistId}/claim`, {
      method: 'POST',
      token: waiterOneToken
    });
    assert.equal(claimed.status, 201);
    assert.equal(claimed.body.waitlistEntry.status, 'Fulfilled');
    assert.ok(claimed.body.reservation.expressCheckIn.code.startsWith('AST-'));
  });

  it('executes 10-thread concurrency stress test cleanly and supports Express Pass verification', async () => {
    const guestToken = await registerVerifiedUser(app, store, {
      email: 'arena.guest@example.com',
      fullName: 'Arena Guest',
      role: 'guest'
    });
    const staffToken = await registerVerifiedUser(app, store, {
      email: 'desk.staff@example.com',
      fullName: 'Desk Staff',
      role: 'staff'
    });

    const checkIn = addDaysIso(todayIsoUtc(), 45);
    const checkOut = addDaysIso(todayIsoUtc(), 47);

    const arena = await apiCall(app, '/api/reservations/stress-test', {
      method: 'POST',
      token: guestToken,
      body: { hotelId: 'HTL-CHN-01', roomId: 'RM-204', checkIn, checkOut, concurrency: 10 }
    });
    assert.equal(arena.status, 200);
    assert.equal(arena.body.confirmedCount, 1);
    assert.equal(arena.body.blockedCount, 9);
    assert.equal(arena.body.threads.length, 10);
    assert.equal(arena.body.cleanedUp, true);

    const roomsAfter = await apiCall(
      app,
      `/api/rooms?hotelId=HTL-CHN-01&checkIn=${checkIn}&checkOut=${checkOut}`,
      { token: guestToken }
    );
    const rm204 = roomsAfter.body.rooms.find((r) => r.roomId === 'RM-204');
    assert.equal(rm204.isAvailableForDates, true);

    const realBook = await apiCall(app, '/api/reservations', {
      method: 'POST',
      token: guestToken,
      body: { hotelId: 'HTL-CHN-01', roomId: 'RM-204', checkInDate: checkIn, checkOutDate: checkOut, guestsCount: 2 }
    });
    assert.equal(realBook.status, 201);
    const resId = realBook.body.reservation.reservationId;
    assert.match(realBook.body.reservation.expressCheckIn.code, /^AST-[A-Z0-9]{6}$/);

    const updExpress = await apiCall(app, `/api/reservations/${resId}/express-checkin`, {
      method: 'PATCH',
      token: guestToken,
      body: { arrivalWindow: '18:00 - 21:00', idVerified: true }
    });
    assert.equal(updExpress.status, 200);
    assert.equal(updExpress.body.expressCheckIn.arrivalWindow, '18:00 - 21:00');

    const verifiedPass = await apiCall(app, `/api/reservations/${resId}/verify-express-pass`, {
      method: 'PATCH',
      token: staffToken
    });
    assert.equal(verifiedPass.status, 200);
    assert.equal(verifiedPass.body.reservation.bookingStatus, 'CheckedIn');
    assert.ok(verifiedPass.body.expressCheckIn.passVerifiedAt);
  });

  it('enforces organization access codes for staff and admin registration', async () => {
    const missingAdmin = await apiCall(app, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: 'unauth.admin@example.com',
        fullName: 'Unauthorized Admin',
        password: 'Password123!',
        role: 'admin'
      }
    });
    assert.equal(missingAdmin.status, 403);
    assert.equal(missingAdmin.body.error.code, 'INVALID_ACCESS_CODE');

    const wrongStaff = await apiCall(app, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: 'wrong.staff@example.com',
        fullName: 'Wrong Staff',
        password: 'Password123!',
        role: 'staff',
        accessCode: 'WRONG-CODE'
      }
    });
    assert.equal(wrongStaff.status, 403);
    assert.equal(wrongStaff.body.error.code, 'INVALID_ACCESS_CODE');
  });

  it('enforces strict multi-tenant hotel ownership while publishing new properties to guests', async () => {
    const adminAToken = await registerVerifiedUser(app, store, {
      email: 'owner.alpha@example.com',
      fullName: 'Owner Alpha',
      role: 'admin'
    });
    const adminBToken = await registerVerifiedUser(app, store, {
      email: 'owner.beta@example.com',
      fullName: 'Owner Beta',
      role: 'admin'
    });
    const guestToken = await registerVerifiedUser(app, store, {
      email: 'explorer.guest@example.com',
      fullName: 'Explorer Guest',
      role: 'guest'
    });

    const createHotelRes = await apiCall(app, '/api/hotels', {
      method: 'POST',
      token: adminAToken,
      body: {
        name: 'AetherStay Kovalam Pavilion',
        city: 'Chennai',
        zone: 'ECR & Kovalam',
        address: '88 Coastal Kovalam Road, Chennai',
        stayCategory: 'Resort',
        description: 'Quiet beachfront luxury retreat with fast coworking fiber.',
        rating: 4.9,
        baseAmenities: ['Wi-Fi', 'Pool', 'EV Charging']
      }
    });
    assert.equal(createHotelRes.status, 201);
    const hotelId = createHotelRes.body.hotel.hotelId;
    assert.ok(createHotelRes.body.hotel.ownerId);

    const createRoomRes = await apiCall(app, '/api/rooms', {
      method: 'POST',
      token: adminAToken,
      body: {
        hotelId,
        roomId: 'RM-901',
        roomType: 'Executive Suite',
        roomCapacity: 3,
        pricePerNight: 4200,
        roomStatus: 'Available',
        housekeepingStatus: 'Clean',
        facilities: ['Ocean View', 'Wi-Fi', 'Workspace Desk'],
        floor: 2,
        title: 'Kovalam Ocean Terrace Suite',
        description: 'Bright oceanfront suite designed for serene retreats.'
      }
    });
    assert.equal(createRoomRes.status, 201);
    assert.equal(createRoomRes.body.room.ownerId, createHotelRes.body.hotel.ownerId);

    const mineA = await apiCall(app, '/api/hotels/mine', { token: adminAToken });
    const mineB = await apiCall(app, '/api/hotels/mine', { token: adminBToken });
    assert.equal(mineA.body.hotels.length, 1);
    assert.equal(mineA.body.hotels[0].hotelId, hotelId);
    assert.equal(mineB.body.hotels.length, 0);

    const betaRooms = await apiCall(app, '/api/rooms?scope=mine', { token: adminBToken });
    assert.equal(betaRooms.body.rooms.length, 0);

    const forbiddenEdit = await apiCall(app, `/api/rooms/${hotelId}/RM-901`, {
      method: 'PATCH',
      token: adminBToken,
      body: { pricePerNight: 999 }
    });
    assert.equal(forbiddenEdit.status, 403);
    assert.equal(forbiddenEdit.body.error.code, 'FORBIDDEN_PROPERTY_OWNER');

    const forbiddenAnalytics = await apiCall(app, `/api/analytics?hotelId=${hotelId}`, { token: adminBToken });
    assert.equal(forbiddenAnalytics.status, 403);

    const publicRooms = await apiCall(app, `/api/rooms?hotelId=${hotelId}`, { token: guestToken });
    assert.equal(publicRooms.status, 200);
    assert.equal(publicRooms.body.rooms.length, 1);
    assert.equal(publicRooms.body.rooms[0].demandPulse, 'Value Window');
  });

  it('tracks guest activity radar funnel events per owner and applies Yield Autopilot rules dynamically', async () => {
    const ownerToken = await registerVerifiedUser(app, store, {
      email: 'yield.owner@example.com',
      fullName: 'Yield Owner',
      role: 'admin'
    });
    const otherAdminToken = await registerVerifiedUser(app, store, {
      email: 'other.admin@example.com',
      fullName: 'Other Admin',
      role: 'admin'
    });
    const guestToken = await registerVerifiedUser(app, store, {
      email: 'funnel.guest@example.com',
      fullName: 'Funnel Guest',
      role: 'guest'
    });

    const hotelRes = await apiCall(app, '/api/hotels', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Nandi Hills Sanctuary',
        city: 'Bengaluru',
        zone: 'Nandi Foothills',
        address: '12 Hillcrest Avenue, Bengaluru',
        stayCategory: 'Boutique',
        description: 'Quiet nature boutique inn powered by Yield Autopilot.',
        rating: 4.8,
        baseAmenities: ['Wi-Fi', 'Breakfast Included']
      }
    });
    const hotelId = hotelRes.body.hotel.hotelId;

    await apiCall(app, '/api/rooms', {
      method: 'POST',
      token: ownerToken,
      body: {
        hotelId,
        roomId: 'RM-101',
        roomType: 'Deluxe',
        roomCapacity: 2,
        pricePerNight: 2000,
        roomStatus: 'Occupied',
        housekeepingStatus: 'Clean',
        facilities: ['Wi-Fi', 'Balcony'],
        floor: 1,
        title: 'Hillcrest Occupied Room',
        description: 'Occupied room pushing hotel occupancy to 50 percent.'
      }
    });

    await apiCall(app, '/api/rooms', {
      method: 'POST',
      token: ownerToken,
      body: {
        hotelId,
        roomId: 'RM-102',
        roomType: 'Deluxe',
        roomCapacity: 2,
        pricePerNight: 2000,
        roomStatus: 'Available',
        housekeepingStatus: 'Clean',
        facilities: ['Wi-Fi', 'Garden View'],
        floor: 1,
        title: 'Hillcrest Open Room',
        description: 'Open room ready for dynamic surge verification.'
      }
    });

    const blockedAutopilot = await apiCall(app, `/api/hotels/${hotelId}/yield-autopilot`, {
      method: 'POST',
      token: otherAdminToken,
      body: { highOccupancyThreshold: 40, surgePercent: 25, lowOccupancyThreshold: 15, discountPercent: 10, enabled: true }
    });
    assert.equal(blockedAutopilot.status, 403);

    const autopilotRes = await apiCall(app, `/api/hotels/${hotelId}/yield-autopilot`, {
      method: 'POST',
      token: ownerToken,
      body: { highOccupancyThreshold: 40, surgePercent: 25, lowOccupancyThreshold: 15, discountPercent: 10, enabled: true }
    });
    assert.equal(autopilotRes.status, 200);
    assert.equal(autopilotRes.body.yieldAutopilot.surgePercent, 25);

    const surgedRooms = await apiCall(app, `/api/rooms?hotelId=${hotelId}`, { token: guestToken });
    const rm102 = surgedRooms.body.rooms.find((r) => r.roomId === 'RM-102');
    assert.equal(rm102.effectivePricePerNight, 2500);
    assert.equal(rm102.demandPulse, 'High Demand');

    await apiCall(app, `/api/rooms/${hotelId}/RM-102/view`, { method: 'POST', token: guestToken });
    const checkIn = addDaysIso(todayIsoUtc(), 12);
    const checkOut = addDaysIso(todayIsoUtc(), 14);
    const bookingRes = await apiCall(app, '/api/reservations', {
      method: 'POST',
      token: guestToken,
      body: { hotelId, roomId: 'RM-102', checkInDate: checkIn, checkOutDate: checkOut, guestsCount: 2 }
    });
    assert.equal(bookingRes.status, 201);

    await apiCall(app, `/api/reservations/${bookingRes.body.reservation.reservationId}/verify-express-pass`, {
      method: 'PATCH',
      token: ownerToken
    });

    const ownerActivity = await apiCall(app, '/api/admin/activity', { token: ownerToken });
    assert.equal(ownerActivity.status, 200);
    assert.equal(ownerActivity.body.funnel.views, 1);
    assert.equal(ownerActivity.body.funnel.bookings, 1);
    assert.equal(ownerActivity.body.funnel.checkIns, 1);
    assert.ok(ownerActivity.body.events.some((e) => e.eventType === 'ROOM_VIEWED'));
    assert.ok(ownerActivity.body.events.some((e) => e.eventType === 'BOOKING_CREATED'));
    assert.ok(ownerActivity.body.events.some((e) => e.eventType === 'EXPRESS_CHECKIN_VERIFIED'));

    const otherActivity = await apiCall(app, '/api/admin/activity', { token: otherAdminToken });
    assert.equal(otherActivity.status, 200);
    assert.equal(otherActivity.body.events.length, 0);
  });

  it('supports hotel update, draft hiding, active-booking delete guard, and direct room Maintenance blocking', async () => {
    const ownerToken = await registerVerifiedUser(app, store, {
      email: 'partner.crud@example.com',
      fullName: 'Partner CRUD',
      role: 'admin'
    });
    const intruderToken = await registerVerifiedUser(app, store, {
      email: 'intruder.crud@example.com',
      fullName: 'Intruder Admin',
      role: 'admin'
    });
    const guestToken = await registerVerifiedUser(app, store, {
      email: 'traveler.maint@example.com',
      fullName: 'Traveler Maint',
      role: 'guest'
    });

    const createdHotel = await apiCall(app, '/api/hotels', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Coonoor Cedar Villa',
        city: 'Coonoor',
        zone: 'Heritage & Hills',
        address: '14 Cedar Ridge, Coonoor',
        stayCategory: 'Boutique',
        description: 'Scenic tea hill boutique stay with private fireplace.',
        publishedStatus: 'draft'
      }
    });
    assert.equal(createdHotel.status, 201);
    const hotelId = createdHotel.body.hotel.hotelId;

    const draftHiddenHotels = await apiCall(app, '/api/hotels', { token: guestToken });
    assert.ok(!draftHiddenHotels.body.hotels.some((h) => h.hotelId === hotelId));

    const blockedPatchHotel = await apiCall(app, `/api/hotels/${hotelId}`, {
      method: 'PATCH',
      token: intruderToken,
      body: { publishedStatus: 'published' }
    });
    assert.equal(blockedPatchHotel.status, 403);

    const publishRes = await apiCall(app, `/api/hotels/${hotelId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { publishedStatus: 'published', checkInTime: '15:00' }
    });
    assert.equal(publishRes.status, 200);
    assert.equal(publishRes.body.hotel.publishedStatus, 'published');
    assert.equal(publishRes.body.hotel.checkInTime, '15:00');

    await apiCall(app, '/api/rooms', {
      method: 'POST',
      token: ownerToken,
      body: {
        hotelId,
        roomId: 'RM-CON-1',
        roomType: 'Deluxe',
        roomCapacity: 2,
        pricePerNight: 3200,
        roomStatus: 'Available',
        housekeepingStatus: 'Needs Cleaning',
        maintenanceNote: 'Fresh paint inspection completed',
        facilities: ['Wi-Fi', 'Fireplace'],
        floor: 1,
        title: 'Cedar Valley Room',
        description: 'Warm cedar suite overlooking valley hills.'
      }
    });

    const checkIn = addDaysIso(todayIsoUtc(), 15);
    const checkOut = addDaysIso(todayIsoUtc(), 17);
    const book = await apiCall(app, '/api/reservations', {
      method: 'POST',
      token: guestToken,
      body: { hotelId, roomId: 'RM-CON-1', checkInDate: checkIn, checkOutDate: checkOut, guestsCount: 2 }
    });
    assert.equal(book.status, 201);

    const blockedHotelDelete = await apiCall(app, `/api/hotels/${hotelId}`, { method: 'DELETE', token: ownerToken });
    assert.equal(blockedHotelDelete.status, 409);
    assert.equal(blockedHotelDelete.body.error.code, 'HOTEL_HAS_ACTIVE_RESERVATIONS');

    const patchByRoomId = await apiCall(app, `/api/rooms/RM-CON-1?hotelId=${hotelId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { roomStatus: 'Maintenance', maintenanceNote: 'Pipe leak repair' }
    });
    assert.equal(patchByRoomId.status, 200);
    assert.equal(patchByRoomId.body.room.roomStatus, 'Maintenance');
    assert.equal(patchByRoomId.body.room.maintenanceNote, 'Pipe leak repair');

    const guestSearchMaint = await apiCall(app, `/api/rooms?hotelId=${hotelId}`, { token: guestToken });
    assert.equal(guestSearchMaint.body.rooms.length, 0);

    const blockedMaintBook = await apiCall(app, '/api/reservations', {
      method: 'POST',
      token: guestToken,
      body: {
        hotelId,
        roomId: 'RM-CON-1',
        checkInDate: addDaysIso(todayIsoUtc(), 25),
        checkOutDate: addDaysIso(todayIsoUtc(), 27),
        guestsCount: 2
      }
    });
    assert.equal(blockedMaintBook.status, 409);
    assert.equal(blockedMaintBook.body.error.code, 'ROOM_UNDER_MAINTENANCE');

    const blockedMaintCheckIn = await apiCall(app, `/api/reservations/${book.body.reservation.reservationId}/check-in`, {
      method: 'PATCH',
      token: ownerToken
    });
    assert.equal(blockedMaintCheckIn.status, 409);
    assert.equal(blockedMaintCheckIn.body.error.code, 'ROOM_UNDER_MAINTENANCE');
  });

  it('enforces idempotency on reservations & Express Check-In QR verification plus signed zero-PII tokens', async () => {
    const guestToken = await registerVerifiedUser(app, store, {
      email: 'idem.guest@example.com',
      fullName: 'Idempotent Guest',
      role: 'guest'
    });
    const staffToken = await registerVerifiedUser(app, store, {
      email: 'idem.staff@example.com',
      fullName: 'Desk Officer',
      role: 'staff'
    });

    const checkIn = addDaysIso(todayIsoUtc(), 30);
    const checkOut = addDaysIso(todayIsoUtc(), 32);
    const idemKey = 'idem-booking-key-7788';

    const firstBooking = await apiCall(app, '/api/reservations', {
      method: 'POST',
      token: guestToken,
      headers: { 'Idempotency-Key': idemKey },
      body: { hotelId: 'HTL-CHN-01', roomId: 'RM-204', checkInDate: checkIn, checkOutDate: checkOut, guestsCount: 2 }
    });
    assert.equal(firstBooking.status, 201);
    const resId = firstBooking.body.reservation.reservationId;
    const qrToken = firstBooking.body.reservation.expressCheckIn.qrToken;
    assert.ok(qrToken.startsWith('AST1.'));
    const decodedPayload = JSON.parse(Buffer.from(qrToken.split('.')[1], 'base64url').toString('utf8'));
    assert.equal(decodedPayload.r, resId);
    assert.equal(decodedPayload.guestEmail, undefined);

    const replayBooking = await apiCall(app, '/api/reservations', {
      method: 'POST',
      token: guestToken,
      headers: { 'Idempotency-Key': idemKey },
      body: { hotelId: 'HTL-CHN-01', roomId: 'RM-204', checkInDate: checkIn, checkOutDate: checkOut, guestsCount: 2 }
    });
    assert.equal(replayBooking.status, 200);
    assert.equal(replayBooking.body.idempotent, true);
    assert.equal(replayBooking.body.reservation.reservationId, resId);

    const tamperedQr = await apiCall(app, `/api/reservations/${resId}/verify-express-pass`, {
      method: 'PATCH',
      token: staffToken,
      body: { qrToken: `${qrToken}tampered` }
    });
    assert.equal(tamperedQr.status, 400);
    assert.equal(tamperedQr.body.error.code, 'INVALID_SIGNATURE');

    const verifyOnce = await apiCall(app, `/api/reservations/${resId}/verify-express-pass`, {
      method: 'PATCH',
      token: staffToken,
      body: { qrToken }
    });
    assert.equal(verifyOnce.status, 200);
    assert.equal(verifyOnce.body.idempotent, false);
    assert.equal(verifyOnce.body.expressCheckIn.passStatus, 'Used');

    const verifyTwice = await apiCall(app, `/api/reservations/${resId}/verify-express-pass`, {
      method: 'PATCH',
      token: staffToken,
      body: { qrToken }
    });
    assert.equal(verifyTwice.status, 200);
    assert.equal(verifyTwice.body.idempotent, true);
  });

  it('clamps Yield Autopilot surge prices via minPriceGuard/maxPriceGuard while preserving base rates', async () => {
    const ownerToken = await registerVerifiedUser(app, store, {
      email: 'guard.owner@example.com',
      fullName: 'Guard Owner',
      role: 'admin'
    });
    const guestToken = await registerVerifiedUser(app, store, {
      email: 'guard.guest@example.com',
      fullName: 'Guard Guest',
      role: 'guest'
    });

    const hotelRes = await apiCall(app, '/api/hotels', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Kochi Fort Manor',
        city: 'Kochi',
        zone: 'Fort Kochi',
        address: '21 Princess Street, Kochi',
        stayCategory: 'Heritage Hotel',
        description: 'Heritage Dutch-era boutique property.'
      }
    });
    const hotelId = hotelRes.body.hotel.hotelId;

    await apiCall(app, '/api/rooms', {
      method: 'POST',
      token: ownerToken,
      body: {
        hotelId,
        roomId: 'RM-K1',
        roomType: 'Deluxe',
        roomCapacity: 2,
        pricePerNight: 4000,
        roomStatus: 'Occupied',
        housekeepingStatus: 'Clean',
        facilities: ['Wi-Fi'],
        floor: 1,
        title: 'Occupied Heritage Wing',
        description: 'Drives occupancy to 50 percent.'
      }
    });
    await apiCall(app, '/api/rooms', {
      method: 'POST',
      token: ownerToken,
      body: {
        hotelId,
        roomId: 'RM-K2',
        roomType: 'Deluxe',
        roomCapacity: 2,
        pricePerNight: 4000,
        roomStatus: 'Available',
        housekeepingStatus: 'Clean',
        facilities: ['Wi-Fi'],
        floor: 1,
        title: 'Open Heritage Suite',
        description: 'Ready for yield guard test.'
      }
    });

    const invalidGuard = await apiCall(app, `/api/hotels/${hotelId}/yield-autopilot`, {
      method: 'POST',
      token: ownerToken,
      body: { highOccupancyThreshold: 40, surgePercent: 50, minPriceGuard: 5000, maxPriceGuard: 4200, enabled: true }
    });
    assert.equal(invalidGuard.status, 400);
    assert.equal(invalidGuard.body.error.code, 'INVALID_PRICE_GUARDS');

    const cappedYield = await apiCall(app, `/api/hotels/${hotelId}/yield-autopilot`, {
      method: 'POST',
      token: ownerToken,
      body: { highOccupancyThreshold: 40, surgePercent: 50, minPriceGuard: 3000, maxPriceGuard: 4800, enabled: true }
    });
    assert.equal(cappedYield.status, 200);

    await apiCall(app, `/api/hotels/${hotelId}/view`, { method: 'POST', token: guestToken });
    const roomsRes = await apiCall(app, `/api/rooms?hotelId=${hotelId}`, { token: guestToken });
    const rmK2 = roomsRes.body.rooms.find((r) => r.roomId === 'RM-K2');
    assert.equal(rmK2.pricesPerNight, 4000);
    assert.equal(rmK2.effectivePricePerNight, 4800);

    const todayStr = todayIsoUtc();
    const activityRes = await apiCall(
      app,
      `/api/admin/activity?hotelId=${hotelId}&from=${todayStr}&to=${todayStr}&limit=10&offset=0`,
      { token: ownerToken }
    );
    assert.equal(activityRes.status, 200);
    assert.ok(activityRes.body.lastUpdatedAt);
    assert.ok(activityRes.body.funnel.views >= 1);
  });

  it('allows CORS preflight with Idempotency-Key, X-Idempotency-Key, X-Request-Id and preserves CORS on JSON errors', async () => {
    const preflight = await apiCall(app, '/api/bookings', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://aetherstay-cloud.vercel.app',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, Authorization, Idempotency-Key, X-Idempotency-Key, X-Request-Id'
      }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers['access-control-allow-origin'], 'https://aetherstay-cloud.vercel.app');
    assert.match(preflight.headers['access-control-allow-methods'], /PUT/);
    assert.match(preflight.headers['access-control-allow-headers'], /Idempotency-Key/i);
    assert.match(preflight.headers['access-control-allow-headers'], /X-Idempotency-Key/i);
    assert.match(preflight.headers['access-control-allow-headers'], /X-Request-Id/i);

    const errRes = await apiCall(app, '/api/bookings/missing-route', {
      method: 'GET',
      headers: { Origin: 'https://aetherstay-cloud.vercel.app' }
    });
    assert.equal(errRes.status, 404);
    assert.equal(errRes.body.error.code, 'ROUTE_NOT_FOUND');
    assert.equal(errRes.headers['access-control-allow-origin'], 'https://aetherstay-cloud.vercel.app');
  });
});
