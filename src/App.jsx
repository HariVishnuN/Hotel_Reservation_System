import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { ToastProvider, useToast } from './context/ToastContext.jsx';
import { RouterProvider, useRouter } from './router/RouterContext.jsx';
import { apiRequest } from './services/apiClient.js';
import { InteractiveAura } from './components/InteractiveAura.jsx';
import { Navbar } from './components/Navbar.jsx';
import { AuthPage } from './pages/AuthPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { RoomsPage } from './pages/RoomsPage.jsx';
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
  sortBy: 'price_asc'
};

function AppContent() {
  const { user, loading: authLoading, refreshSession } = useAuth();
  const { addToast } = useToast();
  const { pathname, navigate } = useRouter();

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

  const loadHotelsAndRooms = useCallback(async (activeFilters) => {
    if (!user) return;
    setRoomsLoading(true);
    try {
      const params = new URLSearchParams();
      if (activeFilters.hotelId && activeFilters.hotelId !== 'ALL') {
        params.set('hotelId', activeFilters.hotelId);
      }
      if (activeFilters.zone && activeFilters.zone !== 'ALL') {
        params.set('zone', activeFilters.zone);
      }
      if (activeFilters.stayCategory && activeFilters.stayCategory !== 'ALL') {
        params.set('stayCategory', activeFilters.stayCategory);
      }
      if (activeFilters.cityArea && activeFilters.cityArea !== 'ALL') {
        params.set('cityArea', activeFilters.cityArea);
      }
      if (activeFilters.search) {
        params.set('search', activeFilters.search);
      }
      if (activeFilters.checkIn && activeFilters.checkOut && activeFilters.checkOut > activeFilters.checkIn) {
        params.set('checkIn', activeFilters.checkIn);
        params.set('checkOut', activeFilters.checkOut);
      }
      if (activeFilters.roomType && activeFilters.roomType !== 'ALL') {
        params.set('roomType', activeFilters.roomType);
      }
      if (activeFilters.minCapacity) {
        params.set('minCapacity', activeFilters.minCapacity);
      }
      if (activeFilters.minPrice) {
        params.set('minPrice', activeFilters.minPrice);
      }
      if (activeFilters.maxPrice) {
        params.set('maxPrice', activeFilters.maxPrice);
      }
      if (activeFilters.facilities.length > 0) {
        params.set('facilities', activeFilters.facilities.join(','));
      }
      if (activeFilters.availableOnly) {
        params.set('includeUnavailable', 'false');
      }
      if (activeFilters.sortBy) {
        params.set('sortBy', activeFilters.sortBy);
      }

      const isElevated = user.role === 'staff' || user.role === 'admin';
      const [hotelsRes, roomsRes, ownedRes] = await Promise.all([
        apiRequest('/api/hotels'),
        apiRequest(`/api/rooms?${params.toString()}`),
        isElevated ? apiRequest('/api/hotels/mine') : Promise.resolve({ hotels: [] })
      ]);
      setHotels(hotelsRes.hotels || []);
      setRooms(roomsRes.rooms || []);
      setOwnedHotels(ownedRes?.hotels || []);
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Failed to Load Inventory' });
    } finally {
      setRoomsLoading(false);
    }
  }, [user, addToast]);

  const loadUserStays = useCallback(async () => {
    if (!user) {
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
  }, [user, addToast]);

  useEffect(() => {
    if (!authLoading && !user && pathname !== '/auth') {
      navigate('/auth', { replace: true });
    }
    if (!authLoading && user && (pathname === '/auth' || pathname === '/')) {
      navigate('/dashboard', { replace: true });
    }
  }, [authLoading, user, pathname, navigate]);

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
    navigate('/rooms', { replace: true });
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
    navigate(`/rooms?hotelId=${encodeURIComponent(entry.hotelId)}`);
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
    navigate(`/rooms?hotelId=${encodeURIComponent(stay.hotelId)}`);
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
    return <AuthPage onAuthenticated={() => navigate('/dashboard', { replace: true })} />;
  }

  const waitlistNotifiedCount = waitlist.filter(
    (w) => w.status === 'Notified' || w.status === 'promoted'
  ).length;

  const renderPage = () => {
    if (pathname === '/rooms') {
      return (
        <RoomsPage
          hotels={hotels}
          rooms={rooms}
          savedStays={savedStays}
          loading={roomsLoading}
          filters={filters}
          prefillBooking={prefillBooking}
          onClearPrefillBooking={() => setPrefillBooking(null)}
          onUpdateFilters={handleUpdateFilters}
          onResetFilters={handleResetFilters}
          onBookingChanged={handleMutated}
        />
      );
    }

    if (pathname === '/bookings') {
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

    if (pathname === '/operations') {
      return <OperationsPage hotels={user.role === 'admin' ? ownedHotels : hotels} onDataMutated={handleMutated} />;
    }

    if (pathname === '/analytics') {
      return <AnalyticsPage hotels={user.role === 'admin' ? ownedHotels : hotels} onDataMutated={handleMutated} />;
    }

    return (
      <DashboardPage
        hotels={hotels}
        rooms={rooms}
        reservations={reservations}
        savedStays={savedStays}
        filters={filters}
        onUpdateFilters={handleUpdateFilters}
        onSelectRecommendation={handleBookAgain}
        loading={roomsLoading}
      />
    );
  };

  return (
    <div className="app-shell">
      <Navbar waitlistNotifiedCount={waitlistNotifiedCount} />

      <main className="container main-content">
        <AnimatePresence mode="wait">
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 14, scale: 0.992 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.992 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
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
          <span>AetherStay Cloud • Smart Hotel Reservation System (CSA1502 Cloud Computing)</span>
          <span>React Multi-Page App + Cloud Functions + Supabase (Auth & PostgreSQL) + MongoDB Inventory</span>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <RouterProvider>
      <InteractiveAura />
      <ToastProvider>
        <AuthProvider>
          <AppContent />
        </AuthProvider>
      </ToastProvider>
    </RouterProvider>
  );
}
