/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { apiClient } from '../../services/apiClient';
import { loginAdmin as loginAdminUser } from '../../services/adminAuthService';
import {
  acknowledgeVerification as acknowledgeVerificationRecord,
  loginUser,
  registerUser,
  resendRegistrationOtp,
  verifyRegistrationOtp,
} from '../../services/authService';
import {
  disablePushNotifications,
  syncPushSubscriptionForUser,
} from '../../services/pushNotificationService';
import { classifyAuthError, shouldSignOutOnAuthError } from '../../utils/authSession';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUserState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionStatus, setSessionStatus] = useState('loading');
  const [sessionNotice, setSessionNotice] = useState(null);
  const currentUserRef = useRef(null);
  const hydratePromiseRef = useRef(null);
  const outageWarnedRef = useRef(false);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  const hydrateProfile = useCallback(async () => {
    if (hydratePromiseRef.current) return hydratePromiseRef.current;

    const promise = (async () => {
      try {
        const profile = await apiClient.get('/profiles/me', { fresh: true });
        outageWarnedRef.current = false;
        setCurrentUserState(profile);
        setSessionStatus('authenticated');
        setSessionNotice(null);
        return profile;
      } catch (error) {
        const kind = classifyAuthError(error);
        if (shouldSignOutOnAuthError(error)) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          setCurrentUserState(null);
          setSessionStatus('unauthenticated');
          setSessionNotice({
            kind,
            message: error.message || 'Your session ended. Please sign in again.',
            ...(kind === 'concurrent' ? { confirmed: true } : {}),
          });
          return null;
        }

        if (kind === 'network') {
          if (!outageWarnedRef.current) {
            outageWarnedRef.current = true;
            console.warn('Unable to reach authentication server; preserving current session.');
          }
          setSessionNotice({
            kind: 'network',
            message: 'Unable to verify your session right now. Please try again.',
          });
          setSessionStatus(currentUserRef.current ? 'authenticated' : 'unverified_network');
          return currentUserRef.current;
        }

        console.error('Unable to refresh the current profile:', error);
        return currentUserRef.current;
      } finally {
        hydratePromiseRef.current = null;
      }
    })();

    hydratePromiseRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (cancelled) return;
        if (session) {
          await hydrateProfile();
        } else {
          setSessionStatus('unauthenticated');
        }
      } catch (error) {
        if (cancelled) return;
        if (classifyAuthError(error) === 'network') {
          setSessionStatus('unverified_network');
          setSessionNotice({
            kind: 'network',
            message: 'Unable to verify your session right now. Please try again.',
          });
        } else {
          console.error('Unable to restore the saved session:', error);
          setCurrentUserState(null);
          setSessionStatus('unauthenticated');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    const { data: subscription } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setCurrentUserState(null);
        setSessionStatus('unauthenticated');
      }
    });
    return () => {
      cancelled = true;
      subscription.subscription.unsubscribe();
    };
  }, [hydrateProfile]);

  useEffect(() => {
    const handleOnline = () => {
      if (sessionStatus === 'unverified_network' || sessionNotice?.kind === 'network') {
        void hydrateProfile();
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [hydrateProfile, sessionStatus, sessionNotice?.kind]);

  const value = useMemo(() => ({
    currentUser,
    loading,
    sessionStatus,
    sessionNotice,
    clearSessionNotice() {
      setSessionNotice(null);
    },
    async login(email, password, captchaToken) {
      const user = await loginUser(email, password, captchaToken);
      setCurrentUserState(user);
      setSessionStatus('authenticated');
      setSessionNotice(null);
      return user;
    },
    async loginAdmin(email, password, captchaToken) {
      const user = await loginAdminUser(email, password, captchaToken);
      setCurrentUserState(user);
      setSessionStatus('authenticated');
      setSessionNotice(null);
      return user;
    },
    async register(values) {
      const result = await registerUser(values);
      if (result.pendingVerification) return result;
      setCurrentUserState(result);
      setSessionStatus('authenticated');
      setSessionNotice(null);
      return result;
    },
    async verifyOtp(email, token, password, pendingFiles) {
      const user = await verifyRegistrationOtp(email, token, password, pendingFiles);
      setCurrentUserState(user);
      setSessionStatus('authenticated');
      setSessionNotice(null);
      return user;
    },
    async resendOtp(email) {
      await resendRegistrationOtp(email);
    },
    async logout() {
      await disablePushNotifications().catch(() => {});
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setCurrentUserState(null);
      setSessionStatus('unauthenticated');
      setSessionNotice(null);
    },
    async refreshUser() {
      await hydrateProfile();
    },
    async acknowledgeVerification() {
      const user = await acknowledgeVerificationRecord();
      setCurrentUserState(user);
    },
  }), [currentUser, loading, sessionStatus, sessionNotice, hydrateProfile]);

  useEffect(() => {
    if (!currentUser?.id) return;
    syncPushSubscriptionForUser(currentUser.id);
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser || currentUser.role === 'admin') return undefined;
    const interval = setInterval(() => { void hydrateProfile(); }, 20000);
    return () => clearInterval(interval);
  }, [currentUser, hydrateProfile]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider.');
  return context;
}
