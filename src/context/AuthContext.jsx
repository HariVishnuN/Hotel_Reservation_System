import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../services/apiClient.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [cloudMode, setCloudMode] = useState('emulator');
  const [cloudHealth, setCloudHealth] = useState(null);
  const [loyalty, setLoyalty] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);

  const refreshSession = useCallback(async () => {
    try {
      const [meData, healthData] = await Promise.all([
        apiRequest('/api/auth/me'),
        apiRequest('/api/health').catch(() => null)
      ]);
      setUser(meData.user || null);
      setCloudMode(healthData?.mode || meData.cloudMode || 'emulator');
      setCloudHealth(healthData);
      setLoyalty(meData.loyalty || null);
      if (!meData.authenticated) {
        localStorage.removeItem('aetherstay_token');
      }
    } catch {
      setUser(null);
      setLoyalty(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    const onUnauthorized = () => {
      localStorage.removeItem('aetherstay_token');
      setUser(null);
      setLoyalty(null);
      setSessionExpiredNotice(true);
    };
    window.addEventListener('aetherstay:unauthorized', onUnauthorized);
    return () => window.removeEventListener('aetherstay:unauthorized', onUnauthorized);
  }, []);

  const login = useCallback(async ({ email, password }) => {
    const res = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email, password }
    });
    if (res.accessToken) {
      localStorage.setItem('aetherstay_token', res.accessToken);
    }
    setUser(res.user);
    refreshSession();
    return res;
  }, [refreshSession]);

  const requestLoginOtp = useCallback(async ({ email }) => {
    return apiRequest('/api/auth/login-otp', {
      method: 'POST',
      body: { email }
    });
  }, []);

  const signup = useCallback(async ({ email, password, fullName, role, accessCode }) => {
    return apiRequest('/api/auth/signup', {
      method: 'POST',
      body: { email, password, fullName, role, ...(accessCode ? { accessCode } : {}) }
    });
  }, []);

  const verifyOtp = useCallback(async ({ email, token, purpose = 'signup' }) => {
    const res = await apiRequest('/api/auth/verify-otp', {
      method: 'POST',
      body: { email, token, purpose }
    });
    if (res.accessToken) {
      localStorage.setItem('aetherstay_token', res.accessToken);
    }
    setUser(res.user);
    refreshSession();
    return res;
  }, [refreshSession]);

  const resendOtp = useCallback(async ({ email, purpose = 'signup' }) => {
    return apiRequest('/api/auth/resend-otp', {
      method: 'POST',
      body: { email, purpose }
    });
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem('aetherstay_token');
    setUser(null);
    setLoyalty(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        cloudMode,
        cloudHealth,
        loyalty,
        loading,
        sessionExpiredNotice,
        clearSessionExpiredNotice: () => setSessionExpiredNotice(false),
        isStaffOrAdmin: user?.role === 'staff' || user?.role === 'admin',
        isAdmin: user?.role === 'admin',
        login,
        requestLoginOtp,
        signup,
        verifyOtp,
        resendOtp,
        logout,
        refreshSession
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
