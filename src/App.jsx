import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { WifiOff } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { ToastProvider, useToast } from './context/ToastContext.jsx';
import { RouterProvider, useRouter } from './router/RouterContext.jsx';
import { apiRequest } from './services/apiClient.js';
import { isPartnerRole, resolvePersonaRoute } from './utils/personaRouting.js';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';
import { InteractiveAura } from './components/InteractiveAura.jsx';
import { Navbar } from './components/Navbar.jsx';
import { AuthPage } from './pages/AuthPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { BookingsPage } from './pages/BookingsPage.jsx';
import { OperationsPage } from './pages/OperationsPage.jsx';
import { AnalyticsPage } from './pages/AnalyticsPage.jsx';

function offsetIsoDate(daysFromToday) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysFromToday);
  return date.toISOString().slice(0, 10);
}

const DEFAULT_FILTERS = {
  hotelId: 'ALL',
  zone: 'ALL',
  stayCategory: 'ALL',
  cityArea: 'ALL',
  search: '',
  checkIn: offsetIsoDate(1),
  checkOut: offsetIsoDate(4),
  roomType: 'ALL',
  minCapacity: '',
  minPrice: '',
  maxPrice: '',
  facilities: [],
  availableOnly: false,
  sortBy: 'recommended'
};

function AppContent() {
  const { user, loading: authLoading, refreshSession, sessionExpiredNotice, clearSessionExpiredNotice } = useAuth();
  const { addToast } = useToast();
  const { pathname, search, navigate } = useRouter();

  const [hotels, setHotels] = useState([]);
  const [ownedHotels, setOwnedHotels] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [reservations, setReservations] = useState([]);
  const [waitlist, setWaitlist] = useState([]);
  const [savedStays, setSavedStays] = useState([]);
  const [staysLoading, setStaysLoading] = useState(false);
  const [prefillBooking, setPrefillBooking] = useState(null);
  const [isOffline, setIsOffline] = useState(typeof navigator !== 'undefined' ? !navigator.onLine : false);
  const [networkError, setNetworkError] = useState('');

  const isPartner = isPartnerRole(user?.role);

  useEffect(() => {
    const goOnline = () => setIsOffline(false);
    const goOffline = () => setIsOffline(true);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  useEffect(() => {
    if (sessionExpiredNotice) {
      addToast('Your session expired. Please sign in again.', { type: 'warning', title: 'Session Expired' });
      clearSessionExpiredNotice();
    }
  }, [sessionExpiredNotice, addToast, clearSessionExpiredNotice]);

  useEffect(() => {
    if (authLoading) return;
    const redirectTarget = resolvePersonaRoute(user?.role, pathname, search);
    if (redirectTarget && redirectTarget !== `${pathname}${search}`) {
      navigate(redirectTarget, { replace: true });
    }
  }, [authLoading, user, pathname, search, navigate]);

  const loadHotelsAndRooms = useCallback(async (activeFilters) => {
    if (!user) return;
    setRoomsLoading(true);
    setNetworkError('');
    try {
      if (isPartner) {
        const ownedRes = await apiRequest('/api/hotels/mine');
        setOwnedHotels(ownedRes?.hotels || []);
        setHotels(ownedRes?.hotels || []);
        setRooms([]);
      } else {
        const params = new URLSearchParams();
        if (activeFilters.hotelId && activeFilters.hotelId !== 'ALL') params.set('hotelId', activeFilters.hotelId);
        if (activeFilters.zone && activeFilters.zone !== 'ALL') params.set('zone', activeFilters.zone);
        if (activeFilters.stayCategory && activeFilters.stayCategory !== 'ALL') params.set('stayCategory', activeFilters.stayCategory);
        if (activeFilters.cityArea && activeFilters.cityArea !== 'ALL') params.set('cityArea', activeFilters.cityArea);
        if (activeFilters.search) params.set('search', activeFilters.search);
        if (activeFilters.checkIn && activeFilters.checkOut && activeFilters.checkOut > activeFilters.checkIn) {
          params.set('checkIn', activeFilters.checkIn);
          params.set('checkOut', activeFilters.checkOut);
        }
        if (activeFilters.roomType && activeFilters.roomType !== 'ALL') params.set('roomType', activeFilters.roomType);
        if (activeFilters.minCapacity) params.set('minCapacity', activeFilters.minCapacity);
        if (activeFilters.minPrice) params.set('minPrice', activeFilters.minPrice);
        if (activeFilters.maxPrice) params.set('maxPrice', activeFilters.maxPrice);
        if (activeFilters.facilities.length > 0) params.set('facilities', activeFilters.facilities.join(','));
        if (activeFilters.availableOnly) params.set('includeUnavailable', 'false');
        if (activeFilters.sortBy && activeFilters.sortBy !== 'recommended') params.set('sortBy', activeFilters.sortBy);

        const [hotelsRes, roomsRes] = await Promise.all([
          apiRequest('/api/hotels'),
          apiRequest(`/api/rooms?${params.toString()}`)
        ]);
        setHotels(hotelsRes.hotels || []);
        setRooms(roomsRes.rooms || []);
      }
    } catch (err) {
      if (err.isNetwork) {
        setNetworkError(err.message);
      }
      addToast(err.message, { type: 'error', title: 'Failed to Load Inventory' });
    } finally {
      setRoomsLoading(false);
    }
  }, [user, isPartner, addToast]);

  const loadUserStays = useCallback(async () => {
    if (!user || isPartner) {
      setReservations([]);
      setWaitlist([]);
      setSavedStays([]);
      return;
    }
    setStaysLoading(true);
    try {
      const [resData, waitData, savedData] = await Promise.all([
        apiRequest('/api/reservations'),
        apiRequest('/api/waitlist'),
        apiRequest('/api/saved-stays')
      ]);
      setReservations(resData.reservations || []);
      setWaitlist(waitData.waitlist || []);
      setSavedStays(savedData.savedStays || []);
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Unable to Load Stays' });
    } finally {
      setStaysLoading(false);
    }
  }, [user, isPartner, addToast]);

  useEffect(() => {
    if (user) {
      loadHotelsAndRooms(filters);
    }
  }, [user, filters, loadHotelsAndRooms]);

  useEffect(() => {
    if (user) {
      loadUserStays();
    }
  }, [user, loadUserStays]);

  const handleUpdateFilters = (patch) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  };

  const handleResetFilters = () => {
    setFilters(DEFAULT_FILTERS);
    navigate('/dashboard', { replace: true });
  };

  const handleBookFromWaitlist = (entry) => {
    setFilters((prev) => ({
      ...prev,
      hotelId: entry.hotelId,
      zone: 'ALL',
      search: '',
      checkIn: entry.checkInDate,
      checkOut: entry.checkOutDate,
      roomType: entry.roomType || 'ALL',
      availableOnly: false
    }));
    navigate(`/dashboard?hotelId=${encodeURIComponent(entry.hotelId)}`);
  };

  const handleBookAgain = (stay) => {
    setFilters((prev) => ({
      ...prev,
      hotelId: stay.hotelId,
      zone: 'ALL',
      stayCategory: 'ALL',
      cityArea: 'ALL',
      roomType: 'ALL',
      minCapacity: '',
      minPrice: '',
      maxPrice: '',
      facilities: [],
      availableOnly: false,
      search: '',
      ...(stay.checkIn && stay.checkOut && stay.checkOut > stay.checkIn
        ? { checkIn: stay.checkIn, checkOut: stay.checkOut }
        : {})
    }));
    setPrefillBooking({
      hotelId: stay.hotelId,
      roomId: stay.roomId,
      guestsCount: stay.guestsCount || 2,
      specialRequests: stay.specialRequests || ''
    });
    navigate(`/dashboard?hotelId=${encodeURIComponent(stay.hotelId)}`);
  };

  const handleMutated = () => {
    loadHotelsAndRooms(filters);
    loadUserStays();
    refreshSession();
  };

  if (authLoading) {
    return (
      <div className="auth-shell" style={{ alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
        <div className="card" style={{ width: '100%', maxWidth: '420px', padding: '28px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="skeleton" style={{ width: '55%', height: '24px' }} />
          <div className="skeleton" style={{ width: '90%', height: '16px' }} />
          <div className="skeleton" style={{ width: '100%', height: '42px', marginTop: '8px' }} />
          <div className="skeleton" style={{ width: '100%', height: '42px' }} />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthPage
        onAuthenticated={(loggedUser) =>
          navigate(isPartnerRole(loggedUser?.role) ? '/operations' : '/dashboard', { replace: true })
        }
      />
    );
  }

  const pendingRedirect = resolvePersonaRoute(user.role, pathname, search);
  if (pendingRedirect) {
    return null;
  }

  const waitlistNotifiedCount = waitlist.filter(
    (w) => w.status === 'Notified' || w.status === 'promoted'
  ).length;

  const renderPage = () => {
    if (isPartner) {
      if (pathname === '/analytics') {
        return <AnalyticsPage hotels={ownedHotels} onDataMutated={handleMutated} />;
      }
      return <OperationsPage hotels={ownedHotels} onDataMutated={handleMutated} />;
    }

    if (pathname === '/my-stays' || pathname === '/bookings') {
      return (
        <BookingsPage
          reservations={reservations}
          waitlist={waitlist}
          savedStays={savedStays}
          loading={staysLoading}
          onRefresh={handleMutated}
          onBookFromWaitlist={handleBookFromWaitlist}
          onBookAgain={handleBookAgain}
        />
      );
    }

    return (
      <DashboardPage
        hotels={hotels}
        rooms={rooms}
        reservations={reservations}
        savedStays={savedStays}
        filters={filters}
        prefillBooking={prefillBooking}
        onClearPrefillBooking={() => setPrefillBooking(null)}
        onUpdateFilters={handleUpdateFilters}
        onResetFilters={handleResetFilters}
        onSelectRecommendation={handleBookAgain}
        onBookingChanged={handleMutated}
        loading={roomsLoading}
      />
    );
  };

  return (
    <div className="app-shell">
      <Navbar waitlistNotifiedCount={waitlistNotifiedCount} />

      {(isOffline || networkError) && (
        <div
          role="status"
          style={{
            background: '#fff1f2',
            borderBottom: '1px solid #fecdd3',
            color: '#9f1239',
            padding: '10px 16px',
            fontSize: '0.84rem',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <WifiOff size={15} />
          <span>{isOffline ? 'You appear offline. Actions require an active connection.' : networkError}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadHotelsAndRooms(filters)}>
            Retry
          </button>
        </div>
      )}

      <main className="container main-content">
        <AnimatePresence mode="wait">
          <motion.div
            key={`${user.role}:${pathname}${isPartner ? search : ''}`}
            initial={{ opacity: 0, y: 12, scale: 0.994 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.994 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            {renderPage()}
          </motion.div>
        </AnimatePresence>
      </main>

      <footer className="footer">
        <div
          className="container"
          style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '10px' }}
        >
          <span>AetherStay Cloud • Multi-Tenant SaaS Hospitality Platform</span>
          <span>Strict Tenant Isolation • Supabase + MongoDB Atlas Hybrid Cloud</span>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <RouterProvider>
        <InteractiveAura />
        <ToastProvider>
          <ErrorBoundary>
            <AuthProvider>
              <AppContent />
            </AuthProvider>
          </ErrorBoundary>
        </ToastProvider>
      </RouterProvider>
    </MotionConfig>
  );
}
