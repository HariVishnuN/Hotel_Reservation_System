# AetherStay Cloud API Contracts

All endpoints enforce identical contracts across **Cloud Hybrid Mode** (`backend/store/cloudHybridStore.js` — Supabase PostgreSQL/Auth + MongoDB Atlas) and **Local Emulator Mode** (`backend/store/localEmulatorStore.js`).

## Unified Error Envelope
All error responses return:
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable description",
    "details": {}
  }
}
```

---

## 1. Authentication & Role Registration (`/api/auth`)

| Method | Endpoint | Auth | Body / Params | Response / Error |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/signup` | Public | `{ email, password, fullName, role, accessCode? }` (`ADMIN_ACCESS_CODE` for `admin`, `STAFF_ACCESS_CODE` for `staff`) | `201 { mode, otpRequired, email, role, delivery }` · `403 INVALID_ACCESS_CODE` · `409 EMAIL_EXISTS` |
| `POST` | `/api/auth/login` | Public | `{ email, password }` | `200 { mode, user, accessToken }` · `401 INVALID_CREDENTIALS` · `403 EMAIL_NOT_VERIFIED` |
| `POST` | `/api/auth/login-otp` | Public | `{ email }` | `200 { delivered, expiresInSeconds, resendCooldownSeconds }` |
| `POST` | `/api/auth/verify-otp` | Public | `{ email, token, purpose }` | `200 { mode, user, accessToken }` · `400 INVALID_OTP` / `OTP_EXPIRED` |
| `GET` | `/api/auth/me` | Optional Bearer | `Authorization: Bearer <jwt>` | `200 { authenticated, user, cloudMode, loyalty }` |

---

## 2. Multi-Tenant Hotel Properties (`/api/hotels`)

| Method | Endpoint | Role | Validation & Authorization | Success / Errors |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/hotels` | Optional | `?scope=mine` requires Bearer and filters `ownerId === req.user.id` for `admin`; public view hides `draft` properties | `200 { hotels }` |
| `GET` | `/api/hotels/mine` | `staff`, `admin` | `admin` strictly receives owned hotels (`ownerId === req.user.id`) | `200 { hotels }` · `403 FORBIDDEN` |
| `POST` | `/api/hotels` | `admin` | `createHotelSchema` (`name, city, address, stayCategory, description, heroImageUrl?, checkInTime?, checkOutTime?, publishedStatus?, baseAmenities`); server sets `ownerId = req.user.id` | `201 { hotel }` · `409 HOTEL_EXISTS` |
| `PATCH` | `/api/hotels/:hotelId` | `admin` | `updateHotelSchema`; verifies `hotel.ownerId === req.user.id` | `200 { hotel }` · `403 FORBIDDEN_PROPERTY_OWNER` · `404 HOTEL_NOT_FOUND` |
| `DELETE` | `/api/hotels/:hotelId` | `admin` | Verifies `hotel.ownerId === req.user.id` & zero `Confirmed`/`CheckedIn` bookings | `200 { deleted }` · `403` · `409 HOTEL_HAS_ACTIVE_RESERVATIONS` |
| `POST` | `/api/hotels/:hotelId/view` | Optional | Records server-side `HOTEL_VIEWED` activity event | `201 { recorded, event }` · `404 HOTEL_NOT_FOUND` |
| `PATCH` | `/api/hotels/:hotelId/pricing` | `staff`, `admin` | Verifies ownership for `admin`; `{ occupancyPricingEnabled }` | `200 { hotel }` · `403 FORBIDDEN_PROPERTY_OWNER` |
| `POST` | `/api/hotels/:hotelId/yield-autopilot` | `staff`, `admin` | Validates `lowOccupancyThreshold < highOccupancyThreshold` and `minPriceGuard <= maxPriceGuard` | `200 { hotel, yieldAutopilot }` · `400 INVALID_PRICE_GUARDS` · `403` |

---

## 3. Room Inventory & Maintenance (`/api/rooms`)

| Method | Endpoint | Role | Validation & Authorization | Success / Errors |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/rooms` | Optional | `?scope=mine` filters owned rooms for `admin`; non-owner searches automatically exclude `Maintenance` rooms and `draft` hotels | `200 { count, filters, rooms }` |
| `POST` | `/api/rooms` | `staff`, `admin` | `createRoomSchema` (`hotelId` verified against `req.user.id` for `admin`; inherits `hotel.ownerId`) | `201 { room }` · `403 FORBIDDEN_PROPERTY_OWNER` · `409 ROOM_EXISTS` |
| `PATCH` | `/api/rooms/:roomId` or `/api/rooms/:hotelId/:roomId` | `staff`, `admin` | `updateRoomSchema` (`roomStatus`, `housekeepingStatus`, `maintenanceNote`, `pricePerNight`, etc.); `admin` ownership enforced | `200 { room }` · `403` · `404 ROOM_NOT_FOUND` · `409 AMBIGUOUS_ROOM_ID` |
| `DELETE` | `/api/rooms/:roomId` or `/api/rooms/:hotelId/:roomId` | `admin` | Verifies `ownerId === req.user.id` and zero active bookings | `200 { deleted }` · `403` · `409 ROOM_HAS_ACTIVE_RESERVATIONS` |
| `POST` | `/api/rooms/:hotelId/:roomId/view` | Optional | Records `ROOM_VIEWED` activity event for owner radar | `201 { recorded, event }` |

---

## 4. Reservations, Idempotency & Express Pass (`/api/reservations`)

| Method | Endpoint | Role | Key Rules | Success / Errors |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/reservations` | Auth | `guest`: own stays; `admin`: owned hotels only; `staff`: desk scope | `200 { reservations }` |
| `POST` | `/api/reservations` | Auth | Accepts `Idempotency-Key` header or `idempotencyKey` body; rejects `draft` hotels & `Maintenance` rooms; computes `12%` GST server-side | `201` (new) / `200 { idempotent: true }` · `409 ROOM_UNDER_MAINTENANCE` / `DATE_OVERLAP_CONFLICT` |
| `PATCH` | `/api/reservations/:id/cancel` | Auth | Owner guest or owning admin; releases room & auto-promotes #1 matching waitlist entry + logs `BOOKING_CANCELLED` / `WAITLIST_PROMOTED` | `200 { reservation, notifiedWaitlist }` · `403` |
| `PATCH` | `/api/reservations/:id/check-in` | `staff`, `admin` | Ownership check + blocks rooms in `Maintenance` (`409 ROOM_UNDER_MAINTENANCE`) | `200 { reservation }` |
| `PATCH` | `/api/reservations/:id/check-out` | `staff`, `admin` | Ownership check; transitions room to `Available` + `Needs Cleaning` & auto-promotes waitlist | `200 { reservation, notifiedWaitlist }` |
| `PATCH` | `/api/reservations/:id/verify-express-pass` | `staff`, `admin` | Validates optional signed HMAC `qrToken` (no PII inside QR); idempotent on already-verified check-in; blocks `Maintenance` / `Cancelled` / `CheckedOut` | `200 { idempotent, reservation, expressCheckIn }` · `400 INVALID_SIGNATURE` · `409` |

---

## 5. Waitlist, Saved Stays, Concierge & Owner Radar

| Method | Endpoint | Role | Key Rules | Success / Errors |
| :--- | :--- | :--- | :--- | :--- |
| `GET`/`POST`/`DELETE` | `/api/waitlist` & `/claim` | Auth | Scoped by guest userId or admin owned hotels; 15-minute promotion hold claimable via `POST /:waitlistId/claim` | `200/201` · `410 HOLD_EXPIRED` |
| `GET`/`POST`/`DELETE` | `/api/saved-stays` | Auth | Manages watched rate-drop & availability alerts (`₹` INR triggers) | `200/201` |
| `POST` | `/api/concierge/recommend` | Optional | NLP budget/zone/vibe scorer; excludes `Maintenance` rooms & `draft` hotels; logs `CONCIERGE_MATCHED` | `200 { parsedIntent, recommendations }` |
| `GET` | `/api/admin/activity` | `staff`, `admin` | Params: `hotelId, eventType, from, to, offset, limit`; scoped strictly to `ownerId === req.user.id` for `admin`; returns funnel + events | `200 { events, total, offset, limit, lastUpdatedAt, funnel }` |
| `GET` | `/api/analytics` & `/audit-logs` | `staff`, `admin` | Scoped strictly to owned hotels for `admin` | `200` · `403 FORBIDDEN_PROPERTY_OWNER` |
