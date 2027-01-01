import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../api/client';
import { emitToast } from './ToastContext';
import type { SessionPayload } from '../api/types';
import { useI18n } from '../i18n/I18nContext';
import type { LanguageCode } from '../i18n/types';
import { syncCompanyPrintCache } from '../utils/printRenderer';

interface AuthContextValue {
  session: SessionPayload | null;
  loading: boolean;
  login: (email: string, password: string, rememberMe: boolean) => Promise<SessionPayload>;
  logout: () => Promise<void>;
  selectCompany: (companyId: string) => Promise<SessionPayload>;
  switchBranch: (branchId: string) => Promise<SessionPayload>;
  changeLanguage: (lang: LanguageCode) => Promise<void>;
  refreshSession: () => Promise<void>;
  hasPermission: (perm: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { setLanguage } = useI18n();
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const syncUserLanguage = useCallback(
    (payload: SessionPayload | null) => {
      const userLang = payload?.user?.preferred_language;
      if (userLang === 'ar' || userLang === 'en' || userLang === 'ckb') {
        setLanguage(userLang);
      }
      if (payload?.active_company) {
        syncCompanyPrintCache(payload.active_company);
      }
    },
    [setLanguage]
  );

  const refreshSession = useCallback(async () => {
    try {
      const data = await apiRequest<SessionPayload>('/api/v1/auth/session/');
      setSession(data);
      if (data.authenticated) {
        syncUserLanguage(data);
      }
    } catch {
      setSession({ authenticated: false });
    } finally {
      setLoading(false);
    }
  }, [syncUserLanguage]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  // Immediately pick up permission/scope changes made by an admin without logout/login
  useEffect(() => {
    const onFocus = () => {
      if (session?.authenticated) {
        void refreshSession();
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshSession, session?.authenticated]);

  const login = useCallback(
    async (email: string, password: string, rememberMe: boolean) => {
      const data = await apiRequest<SessionPayload>('/api/v1/auth/login/', {
        method: 'POST',
        body: { email, password, remember_me: rememberMe },
      });
      setSession(data);
      syncUserLanguage(data);
      return data;
    },
    [syncUserLanguage]
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/v1/auth/logout/', { method: 'POST' });
    } finally {
      setSession({ authenticated: false });
    }
  }, []);

  const selectCompany = useCallback(async (companyId: string) => {
    const data = await apiRequest<SessionPayload>('/api/v1/auth/select-company/', {
      method: 'POST',
      body: { company_id: companyId },
    });
    setSession(data);
    if (data.active_company) {
      syncCompanyPrintCache(data.active_company);
    }
    return data;
  }, []);

  const switchBranch = useCallback(async (branchId: string) => {
    const data = await apiRequest<SessionPayload>('/api/v1/auth/switch-branch/', {
      method: 'POST',
      body: { branch_id: branchId },
    });
    setSession(data);
    return data;
  }, []);

  const changeLanguage = useCallback(
    async (lang: LanguageCode) => {
      setLanguage(lang);
      const langNames: Record<LanguageCode, string> = {
        ar: 'العربية',
        en: 'English',
        ckb: 'کوردی (سۆرانی)',
      };
      const langTitles: Record<LanguageCode, string> = {
        ar: 'تم تغيير اللغة بنجاح',
        en: 'Language Changed Successfully',
        ckb: 'زمان بە سەرکەوتوویی گۆڕدرا',
      };
      if (session?.authenticated) {
        try {
          await apiRequest('/api/v1/auth/language/', {
            method: 'PATCH',
            body: { language: lang },
            silentToast: true,
          });
          setSession((prev) =>
            prev && prev.user
              ? { ...prev, user: { ...prev.user, preferred_language: lang } }
              : prev
          );
        } catch {
          // Keep UI language updated even if background save fails transiently
        }
      }
      emitToast({
        kind: 'success',
        title: langTitles[lang],
        message: langNames[lang],
      });
    },
    [session?.authenticated, setLanguage]
  );

  const hasPermission = useCallback(
    (perm: string) => {
      return Boolean(session?.permissions?.includes(perm));
    },
    [session?.permissions]
  );

  const value = useMemo(
    () => ({
      session,
      loading,
      login,
      logout,
      selectCompany,
      switchBranch,
      changeLanguage,
      refreshSession,
      hasPermission,
    }),
    [session, loading, login, logout, selectCompany, switchBranch, changeLanguage, refreshSession, hasPermission]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
