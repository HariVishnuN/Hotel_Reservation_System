CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'guest' CHECK (role IN ('guest', 'staff', 'admin')),
  phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
BEGIN
  v_role := COALESCE(NULLIF(NEW.raw_user_meta_data->>'role', ''), 'guest');
  IF v_role NOT IN ('guest', 'staff', 'admin') THEN
    v_role := 'guest';
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    v_role
  )
  ON CONFLICT (id) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        role = EXCLUDED.role,
        updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE TABLE IF NOT EXISTS public.hotels (
  hotel_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  stay_category TEXT NOT NULL DEFAULT 'Hotel',
  city TEXT NOT NULL,
  zone TEXT NOT NULL DEFAULT 'South Zone',
  area TEXT NOT NULL DEFAULT '',
  landmark TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT 'India',
  address TEXT NOT NULL,
  nearby_landmarks TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  star_rating NUMERIC(2,1) NOT NULL DEFAULT 4.5,
  occupancy_pricing_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  tax_rate NUMERIC(5,4) NOT NULL DEFAULT 0.1200,
  owner_id TEXT DEFAULT 'usr-seed-admin',
  owner_email TEXT DEFAULT 'admin@aetherstay.cloud',
  yield_autopilot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.hotels DROP CONSTRAINT IF EXISTS hotels_stay_category_check;
ALTER TABLE public.hotels ADD COLUMN IF NOT EXISTS owner_id TEXT DEFAULT 'usr-seed-admin';
ALTER TABLE public.hotels ADD COLUMN IF NOT EXISTS owner_email TEXT DEFAULT 'admin@aetherstay.cloud';
ALTER TABLE public.hotels ADD COLUMN IF NOT EXISTS yield_autopilot JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.hotels ADD COLUMN IF NOT EXISTS hero_image_url TEXT DEFAULT '';
ALTER TABLE public.hotels ADD COLUMN IF NOT EXISTS check_in_time TEXT DEFAULT '14:00';
ALTER TABLE public.hotels ADD COLUMN IF NOT EXISTS check_out_time TEXT DEFAULT '11:00';
ALTER TABLE public.hotels ADD COLUMN IF NOT EXISTS published_status TEXT DEFAULT 'published';
ALTER TABLE IF EXISTS public.reservations ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE TABLE IF NOT EXISTS public.reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id TEXT UNIQUE NOT NULL,
  hotel_id TEXT NOT NULL REFERENCES public.hotels(hotel_id) ON DELETE RESTRICT,
  room_id TEXT NOT NULL,
  room_type TEXT NOT NULL,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  guest_name TEXT NOT NULL,
  guest_email TEXT NOT NULL,
  guests_count INTEGER NOT NULL CHECK (guests_count >= 1),
  check_in_date DATE NOT NULL,
  check_out_date DATE NOT NULL,
  nights INTEGER GENERATED ALWAYS AS (check_out_date - check_in_date) STORED,
  base_price_per_night NUMERIC(10,2) NOT NULL CHECK (base_price_per_night >= 0),
  effective_price_per_night NUMERIC(10,2) NOT NULL CHECK (effective_price_per_night >= 0),
  dynamic_pricing_factor NUMERIC(5,3) NOT NULL DEFAULT 1.000,
  dynamic_pricing_label TEXT,
  room_subtotal NUMERIC(10,2) NOT NULL CHECK (room_subtotal >= 0),
  taxes_and_fees NUMERIC(10,2) NOT NULL CHECK (taxes_and_fees >= 0),
  total_amount NUMERIC(10,2) NOT NULL CHECK (total_amount >= 0),
  booking_status TEXT NOT NULL DEFAULT 'Confirmed' CHECK (booking_status IN ('Confirmed', 'CheckedIn', 'CheckedOut', 'Cancelled')),
  special_requests TEXT DEFAULT '',
  express_check_in JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT valid_stay_dates CHECK (check_out_date > check_in_date),
  CONSTRAINT no_overlapping_active_reservations EXCLUDE USING gist (
    hotel_id WITH =,
    room_id WITH =,
    daterange(check_in_date, check_out_date, '[)') WITH &&
  ) WHERE (booking_status IN ('Confirmed', 'CheckedIn'))
);

CREATE INDEX IF NOT EXISTS idx_reservations_hotel_room_dates
  ON public.reservations (hotel_id, room_id, check_in_date, check_out_date)
  WHERE booking_status IN ('Confirmed', 'CheckedIn');

CREATE INDEX IF NOT EXISTS idx_reservations_user_id
  ON public.reservations (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id TEXT,
  actor_email TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  hotel_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON public.audit_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS public.waitlist_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  waitlist_id TEXT UNIQUE NOT NULL,
  hotel_id TEXT NOT NULL REFERENCES public.hotels(hotel_id) ON DELETE CASCADE,
  room_id TEXT,
  room_type TEXT,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  guest_name TEXT NOT NULL,
  guest_email TEXT NOT NULL,
  check_in_date DATE NOT NULL,
  check_out_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'Waiting' CHECK (status IN ('Waiting', 'Notified', 'promoted', 'Fulfilled', 'Cancelled')),
  notification_payload JSONB,
  notified_at TIMESTAMPTZ,
  promoted_at TIMESTAMPTZ,
  hold_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT valid_waitlist_dates CHECK (check_out_date > check_in_date)
);

CREATE INDEX IF NOT EXISTS idx_waitlist_matching
  ON public.waitlist_entries (hotel_id, status, check_in_date, check_out_date);

CREATE TABLE IF NOT EXISTS public.telemetry_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint TEXT NOT NULL,
  method TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL,
  hotel_id TEXT,
  data_layer TEXT NOT NULL DEFAULT 'hybrid',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telemetry_created_at
  ON public.telemetry_events (created_at DESC);

CREATE OR REPLACE FUNCTION public.create_reservation_atomic(
  p_reservation_id TEXT,
  p_hotel_id TEXT,
  p_room_id TEXT,
  p_room_type TEXT,
  p_user_id UUID,
  p_guest_name TEXT,
  p_guest_email TEXT,
  p_guests_count INTEGER,
  p_check_in_date DATE,
  p_check_out_date DATE,
  p_base_price_per_night NUMERIC,
  p_effective_price_per_night NUMERIC,
  p_dynamic_pricing_factor NUMERIC,
  p_dynamic_pricing_label TEXT,
  p_room_subtotal NUMERIC,
  p_taxes_and_fees NUMERIC,
  p_total_amount NUMERIC,
  p_special_requests TEXT DEFAULT ''
)
RETURNS public.reservations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.reservations;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_hotel_id || ':' || p_room_id));

  IF EXISTS (
    SELECT 1
    FROM public.reservations r
    WHERE r.hotel_id = p_hotel_id
      AND r.room_id = p_room_id
      AND r.booking_status IN ('Confirmed', 'CheckedIn')
      AND daterange(r.check_in_date, r.check_out_date, '[)') && daterange(p_check_in_date, p_check_out_date, '[)')
  ) THEN
    RAISE EXCEPTION 'DATE_OVERLAP_CONFLICT' USING ERRCODE = '23P01';
  END IF;

  INSERT INTO public.reservations (
    reservation_id,
    hotel_id,
    room_id,
    room_type,
    user_id,
    guest_name,
    guest_email,
    guests_count,
    check_in_date,
    check_out_date,
    base_price_per_night,
    effective_price_per_night,
    dynamic_pricing_factor,
    dynamic_pricing_label,
    room_subtotal,
    taxes_and_fees,
    total_amount,
    booking_status,
    special_requests
  )
  VALUES (
    p_reservation_id,
    p_hotel_id,
    p_room_id,
    p_room_type,
    p_user_id,
    p_guest_name,
    p_guest_email,
    p_guests_count,
    p_check_in_date,
    p_check_out_date,
    p_base_price_per_night,
    p_effective_price_per_night,
    p_dynamic_pricing_factor,
    p_dynamic_pricing_label,
    p_room_subtotal,
    p_taxes_and_fees,
    p_total_amount,
    'Confirmed',
    COALESCE(p_special_requests, '')
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_reservation_dates_atomic(
  p_reservation_id TEXT,
  p_check_in_date DATE,
  p_check_out_date DATE,
  p_guests_count INTEGER,
  p_effective_price_per_night NUMERIC,
  p_dynamic_pricing_factor NUMERIC,
  p_dynamic_pricing_label TEXT,
  p_room_subtotal NUMERIC,
  p_taxes_and_fees NUMERIC,
  p_total_amount NUMERIC
)
RETURNS public.reservations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.reservations;
  v_updated public.reservations;
BEGIN
  SELECT * INTO v_existing
  FROM public.reservations
  WHERE reservation_id = p_reservation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESERVATION_NOT_FOUND';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_existing.hotel_id || ':' || v_existing.room_id));

  IF EXISTS (
    SELECT 1
    FROM public.reservations r
    WHERE r.hotel_id = v_existing.hotel_id
      AND r.room_id = v_existing.room_id
      AND r.reservation_id <> p_reservation_id
      AND r.booking_status IN ('Confirmed', 'CheckedIn')
      AND daterange(r.check_in_date, r.check_out_date, '[)') && daterange(p_check_in_date, p_check_out_date, '[)')
  ) THEN
    RAISE EXCEPTION 'DATE_OVERLAP_CONFLICT' USING ERRCODE = '23P01';
  END IF;

  UPDATE public.reservations
  SET check_in_date = p_check_in_date,
      check_out_date = p_check_out_date,
      guests_count = p_guests_count,
      effective_price_per_night = p_effective_price_per_night,
      dynamic_pricing_factor = p_dynamic_pricing_factor,
      dynamic_pricing_label = p_dynamic_pricing_label,
      room_subtotal = p_room_subtotal,
      taxes_and_fees = p_taxes_and_fees,
      total_amount = p_total_amount,
      updated_at = NOW()
  WHERE reservation_id = p_reservation_id
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hotels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waitlist_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telemetry_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public hotels read" ON public.hotels;
CREATE POLICY "Public hotels read" ON public.hotels FOR SELECT USING (true);

DROP POLICY IF EXISTS "Users read own profile" ON public.profiles;
CREATE POLICY "Users read own profile" ON public.profiles
  FOR SELECT USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;
CREATE POLICY "Users update own profile" ON public.profiles
  FOR UPDATE USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users read own reservations" ON public.reservations;
CREATE POLICY "Users read own reservations" ON public.reservations
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users read own waitlist" ON public.waitlist_entries;
CREATE POLICY "Users read own waitlist" ON public.waitlist_entries
  FOR SELECT USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.saved_stays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  hotel_id TEXT NOT NULL REFERENCES public.hotels(hotel_id) ON DELETE CASCADE,
  room_id TEXT NOT NULL,
  target_max_price NUMERIC(10,2),
  alert_on_price_drop BOOLEAN NOT NULL DEFAULT TRUE,
  alert_on_available BOOLEAN NOT NULL DEFAULT TRUE,
  last_alert_message TEXT,
  alerted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, hotel_id, room_id)
);

ALTER TABLE public.saved_stays ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own saved stays" ON public.saved_stays;
CREATE POLICY "Users manage own saved stays" ON public.saved_stays
  FOR ALL USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.hotel_activity_events (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  room_id TEXT DEFAULT '',
  room_number TEXT DEFAULT '',
  guest_id TEXT DEFAULT '',
  guest_name TEXT DEFAULT 'Guest',
  guest_email TEXT DEFAULT '',
  event_type TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  amount NUMERIC(10,2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hotel_activity_owner_created
  ON public.hotel_activity_events (owner_id, created_at DESC);

ALTER TABLE public.hotel_activity_events ENABLE ROW LEVEL SECURITY;

INSERT INTO public.hotels (hotel_id, name, stay_category, city, zone, area, landmark, nearby_landmarks, country, address, star_rating, occupancy_pricing_enabled, tax_rate)
VALUES
  ('HTL-CHN-01', 'AetherStay Shoreline ECR & OMR', 'Hotel', 'Chennai', 'South Zone', 'ECR & Neelankarai', 'ECR Beachfront (400m) • Tidel Park OMR (12 min)', 'ECR Beachfront (400m) • Tidel Park OMR (12 min)', 'India', '42 East Coast Road, Neelankarai, Chennai', 4.8, TRUE, 0.1200),
  ('INN-CHN-02', 'Marina Breeze Bay Inn', 'Inn', 'Chennai', 'South Zone', 'OMR Thoraipakkam', 'OMR IT Corridor (250m) • Perungudi MRTS (6 min)', 'OMR IT Corridor (250m) • Perungudi MRTS (6 min)', 'India', '19 Rajiv Gandhi Salai, Thoraipakkam, Chennai', 4.4, TRUE, 0.1200),
  ('HTL-BLR-01', 'AetherStay Crest Indiranagar', 'Hotel', 'Bengaluru', 'Central & East', 'Indiranagar', 'Indiranagar Metro (300m) • 100 Feet Road Cafes (2 min)', 'Indiranagar Metro (300m) • 100 Feet Road Cafes (2 min)', 'India', '100 Feet Road, HAL 2nd Stage, Indiranagar, Bengaluru', 4.8, TRUE, 0.1200),
  ('INN-BLR-02', 'Whitefield Courtyard Tech Inn', 'Inn', 'Bengaluru', 'Central & East', 'Whitefield', 'ITPL Tech Park (500m) • Whitefield Metro (7 min)', 'ITPL Tech Park (500m) • Whitefield Metro (7 min)', 'India', '74 ITPL Main Road, Brookefield, Whitefield, Bengaluru', 4.5, TRUE, 0.1200),
  ('HTL-GOA-02', 'AetherStay Azure Shores Candolim', 'Hotel', 'Candolim, Goa', 'North Goa', 'Candolim Beachfront', 'Candolim Beach (150m) • Fort Aguada (8 min)', 'Candolim Beach (150m) • Fort Aguada (8 min)', 'India', '88 Coastline Promenade, Candolim, North Goa', 4.9, TRUE, 0.1200),
  ('HER-GOA-03', 'Casa Veranda Portuguese Heritage', 'Heritage Hotel', 'Assagao, Goa', 'North Goa', 'Assagao Heritage Village', 'Anjuna Coast (9 min) • Mapusa Heritage Market (10 min)', 'Anjuna Coast (9 min) • Mapusa Heritage Market (10 min)', 'India', '12 Bairo Alto Lane, Assagao, North Goa', 4.8, TRUE, 0.1200),
  ('HTL-MUM-03', 'AetherStay Harborview Marine Drive', 'Hotel', 'Mumbai', 'Western Coast', 'Marine Drive & Churchgate', 'Marine Drive Promenade (100m) • Churchgate Station (5 min)', 'Marine Drive Promenade (100m) • Churchgate Station (5 min)', 'India', '210 Marine Drive Promenade, South Mumbai', 4.7, TRUE, 0.1200),
  ('HER-MYS-04', 'Lalitha Palace Courtyard Heritage', 'Heritage Hotel', 'Mysuru', 'Heritage & Hills', 'Lalitha Mahal Heritage', 'Mysuru Palace (9 min) • Mysuru Junction (12 min)', 'Mysuru Palace (9 min) • Mysuru Junction (12 min)', 'India', '18 Lalitha Mahal Heritage Avenue, Mysuru', 4.8, TRUE, 0.1200),
  ('INN-OTY-05', 'Nilgiri Mist Tea Estate Inn', 'Inn', 'Ooty', 'Heritage & Hills', 'Botanical Gardens Road', 'Ooty Botanical Garden (400m) • Nilgiri Mountain Railway (8 min)', 'Ooty Botanical Garden (400m) • Nilgiri Mountain Railway (8 min)', 'India', '31 Coonoor Hill Crest Road, Ooty, Nilgiris', 4.6, TRUE, 0.1200)
ON CONFLICT (hotel_id) DO NOTHING;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
GRANT SELECT ON public.hotels TO anon, authenticated;
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT ON public.reservations, public.waitlist_entries TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.saved_stays TO authenticated;
