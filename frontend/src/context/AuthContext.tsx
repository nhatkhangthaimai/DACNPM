import React, { createContext, useContext, useEffect, useState } from 'react';
import axios from 'axios';
import { API_BASE_URL, warmupBackend } from '../services/api';
import { User, UserRole } from '../types';

export const IS_DEMO_ALLOWED = import.meta.env.VITE_ENABLE_DEMO_MODE !== 'false';

interface AuthContextType {
  user: User | null;
  token: string | null;
  role: UserRole;
  isAuthenticated: boolean;
  isDemoMode: boolean;
  isDemoAllowed: boolean;
  authError: string | null;
  clearAuthError: () => void;
  login: (email: string, password: string, selectedRole?: UserRole, allowDemoFallback?: boolean) => Promise<boolean>;
  registerUser: (data: {
    email: string;
    fullName: string;
    phone?: string;
    password?: string;
  }) => Promise<boolean>;
  registerCandidate: (data: {
    email: string;
    fullName: string;
    phone?: string;
    title?: string;
    password?: string;
  }) => Promise<boolean>;
  registerRecruiter: (data: {
    email: string;
    fullName: string;
    companyName: string;
    phone?: string;
    password?: string;
  }) => Promise<boolean>;
  forgotPassword: (email: string) => Promise<{ success: boolean; message: string }>;
  resetPassword: (token: string, newPassword: string) => Promise<{ success: boolean; message: string }>;
  updateCurrentUser: (patch: Partial<User>) => void;
  logout: () => void;
  switchDemoRole: (role: UserRole) => void;
}

export const DEMO_USERS: Record<UserRole, User> = {
  user: {
    id: 'user-general-1',
    email: 'user.demo@hiresense.ai',
    fullName: 'Lê Minh Tâm (Người dùng)',
    phone: '0903 456 789',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: '2026-10-15T10:00:00Z',
  },
  candidate: {
    id: 'user-cand-1',
    email: 'nguyenvanan.ai@gmail.com',
    fullName: 'Nguyễn Văn An',
    phone: '0908 123 456',
    role: 'candidate',
    isActive: true,
    isVerified: true,
    createdAt: '2026-10-15T10:00:00Z',
  },
  recruiter: {
    id: 'user-rec-1',
    email: 'hr.lead@vng.com.vn',
    fullName: 'Trần Minh Thu (VNG HR)',
    phone: '0912 345 678',
    role: 'recruiter',
    isActive: true,
    isVerified: true,
    createdAt: '2026-10-10T09:00:00Z',
  },
  admin: {
    id: 'user-adm-1',
    email: 'admin@hiresense.ai',
    fullName: 'Lê Hoàng Long (Quản trị viên)',
    phone: '0988 888 888',
    role: 'admin',
    isActive: true,
    isVerified: true,
    createdAt: '2026-10-01T00:00:00Z',
  },
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => {
    const savedToken = localStorage.getItem('hiresense_token');
    const saved = localStorage.getItem('hiresense_user');
    if (savedToken && saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return null;
      }
    }
    return null;
  });

  const [token, setToken] = useState<string | null>(() => localStorage.getItem('hiresense_token') || null);

  const [isDemoMode, setIsDemoMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('hiresense_demo_mode');
    return saved !== null ? saved === 'true' : false;
  });

  const [authError, setAuthError] = useState<string | null>(null);
  const clearAuthError = () => setAuthError(null);

  useEffect(() => {
    if (user) {
      localStorage.setItem('hiresense_user', JSON.stringify(user));
    } else {
      localStorage.removeItem('hiresense_user');
    }
  }, [user]);

  useEffect(() => {
    if (token) {
      localStorage.setItem('hiresense_token', token);
    } else {
      localStorage.removeItem('hiresense_token');
    }
  }, [token]);

  useEffect(() => {
    localStorage.setItem('hiresense_demo_mode', String(isDemoMode));
  }, [isDemoMode]);

  useEffect(() => {
    warmupBackend();
    const handleAuthExpired = () => {
      setUser(null);
      setToken(null);
      setIsDemoMode(false);
      setAuthError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    };
    window.addEventListener('hiresense:auth-expired', handleAuthExpired);
    return () => window.removeEventListener('hiresense:auth-expired', handleAuthExpired);
  }, []);

  const isTransientColdStartError = (err: any): boolean => {
    const status = err?.response?.status;
    return !err?.response || err?.code === 'ECONNABORTED' || [502, 503, 504].includes(status);
  };

  const formatAuthError = (err: any, fallbackMsg: string): string => {
    if (isTransientColdStartError(err)) {
      return 'Không thể kết nối máy chủ Backend (nếu đang dùng Render Free, máy chủ có thể cần 30–60 giây để khởi động lại). Vui lòng đợi vài giây rồi thử lại.';
    }
    const detail = err?.response?.data?.detail;
    return typeof detail === 'string' && detail.trim() ? detail : fallbackMsg;
  };

  const postAuthWithRetry = async (path: string, payload: Record<string, any>) => {
    try {
      return await axios.post(`${API_BASE_URL}${path}`, payload, { timeout: 45000 });
    } catch (err: any) {
      if (isTransientColdStartError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        return await axios.post(`${API_BASE_URL}${path}`, payload, { timeout: 45000 });
      }
      throw err;
    }
  };

  const login = async (
    email: string,
    password: string,
    selectedRole?: UserRole,
    allowDemoFallback = false
  ): Promise<boolean> => {
    setAuthError(null);
    const cleanEmail = email.trim().toLowerCase();
    try {
      const res = await postAuthWithRetry('/auth/login', { email: cleanEmail, password });

      if (res.data && res.data.access_token) {
        const data = res.data;
        const loggedUser: User = {
          id: data.user_id,
          email: data.email,
          fullName: data.full_name,
          role: data.role as UserRole,
          isActive: true,
          isVerified: true,
          createdAt: new Date().toISOString(),
        };
        setUser(loggedUser);
        setToken(data.access_token);
        setIsDemoMode(false);
        return true;
      }
    } catch (err: any) {
      // Fall back to offline Demo mode only when explicitly triggered (1-Click Demo) and backend is unreachable.
      if (allowDemoFallback && !err.response && IS_DEMO_ALLOWED) {
        const roleToUse: UserRole =
          selectedRole ||
          (cleanEmail.includes('admin')
            ? 'admin'
            : cleanEmail.includes('vng') || cleanEmail.includes('recruiter') || cleanEmail.includes('hr')
            ? 'recruiter'
            : cleanEmail.includes('user.demo')
            ? 'user'
            : 'candidate');
        const targetUser = DEMO_USERS[roleToUse] || DEMO_USERS.candidate;
        const loggedUser: User = {
          ...targetUser,
          email: email.trim() || targetUser.email,
        };
        setUser(loggedUser);
        setToken(`jwt_${loggedUser.role}_${Date.now()}`);
        setIsDemoMode(true);
        return true;
      }
      setAuthError(formatAuthError(err, 'Email hoặc mật khẩu không chính xác.'));
      return false;
    }

    setAuthError('Đăng nhập không thành công.');
    return false;
  };

  const registerUser = async (data: {
    email: string;
    fullName: string;
    phone?: string;
    password?: string;
  }): Promise<boolean> => {
    setAuthError(null);
    try {
      const res = await postAuthWithRetry('/auth/register/user', {
        email: data.email.trim(),
        password: data.password || 'password123',
        full_name: data.fullName.trim(),
        phone: data.phone?.trim() || null,
      });

      if (res.data && res.data.access_token) {
        const ret = res.data;
        const newUser: User = {
          id: ret.user_id,
          email: ret.email,
          fullName: ret.full_name,
          phone: data.phone,
          role: 'user',
          isActive: true,
          isVerified: true,
          createdAt: new Date().toISOString(),
        };
        setUser(newUser);
        setToken(ret.access_token);
        setIsDemoMode(false);
        return true;
      }
    } catch (err: any) {
      setAuthError(formatAuthError(err, 'Đăng ký tài khoản người dùng thất bại.'));
      return false;
    }
    return false;
  };

  const registerCandidate = async (data: {
    email: string;
    fullName: string;
    phone?: string;
    title?: string;
    password?: string;
  }): Promise<boolean> => {
    setAuthError(null);
    try {
      const res = await postAuthWithRetry('/auth/register/candidate', {
        email: data.email.trim(),
        password: data.password || 'password123',
        full_name: data.fullName.trim(),
        phone: data.phone?.trim() || null,
        title: data.title?.trim() || null,
      });

      if (res.data && res.data.access_token) {
        const ret = res.data;
        const newUser: User = {
          id: ret.user_id,
          email: ret.email,
          fullName: ret.full_name,
          phone: data.phone,
          role: 'candidate',
          isActive: true,
          isVerified: true,
          createdAt: new Date().toISOString(),
        };
        setUser(newUser);
        setToken(ret.access_token);
        setIsDemoMode(false);
        return true;
      }
    } catch (err: any) {
      setAuthError(formatAuthError(err, 'Đăng ký tài khoản ứng viên thất bại.'));
      return false;
    }
    return false;
  };

  const registerRecruiter = async (data: {
    email: string;
    fullName: string;
    companyName: string;
    phone?: string;
    password?: string;
  }): Promise<boolean> => {
    setAuthError(null);
    try {
      const res = await postAuthWithRetry('/auth/register/recruiter', {
        email: data.email.trim(),
        password: data.password || 'password123',
        full_name: data.fullName.trim(),
        company_name: data.companyName.trim(),
        phone: data.phone?.trim() || null,
      });

      if (res.data && res.data.access_token) {
        const ret = res.data;
        const newUser: User = {
          id: ret.user_id,
          email: ret.email,
          fullName: `${ret.full_name} (${data.companyName})`,
          phone: data.phone,
          role: 'recruiter',
          isActive: true,
          isVerified: true,
          createdAt: new Date().toISOString(),
        };
        setUser(newUser);
        setToken(ret.access_token);
        setIsDemoMode(false);
        return true;
      }
    } catch (err: any) {
      setAuthError(formatAuthError(err, 'Đăng ký tài khoản nhà tuyển dụng thất bại.'));
      return false;
    }
    return false;
  };

  const forgotPassword = async (email: string): Promise<{ success: boolean; message: string }> => {
    try {
      const res = await postAuthWithRetry('/auth/forgot-password', { email });
      return { success: true, message: res.data?.message || 'Yêu cầu đặt lại mật khẩu đã được xử lý.' };
    } catch (err: any) {
      return { success: false, message: formatAuthError(err, 'Không thể gửi yêu cầu đặt lại mật khẩu.') };
    }
  };

  const resetPassword = async (resetToken: string, newPassword: string): Promise<{ success: boolean; message: string }> => {
    try {
      const res = await postAuthWithRetry('/auth/reset-password', {
        token: resetToken,
        new_password: newPassword,
      });
      return { success: true, message: res.data?.message || 'Mật khẩu đã được cập nhật thành công.' };
    } catch (err: any) {
      return { success: false, message: formatAuthError(err, 'Mã xác nhận không hợp lệ hoặc đã hết hạn.') };
    }
  };

  const updateCurrentUser = (patch: Partial<User>) => {
    setUser((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const logout = () => {
    try {
      if (token && !token.startsWith('jwt_')) {
        axios
          .post(
            `${API_BASE_URL}/auth/logout`,
            {},
            { headers: { Authorization: `Bearer ${token}` } }
          )
          .catch(() => {});
      }
    } finally {
      setUser(null);
      setToken(null);
      setIsDemoMode(false);
      setAuthError(null);
      localStorage.removeItem('hiresense_user');
      localStorage.removeItem('hiresense_token');
      localStorage.removeItem('hiresense_demo_mode');
    }
  };

  const switchDemoRole = (nextRole: UserRole) => {
    const nextUser = DEMO_USERS[nextRole] || DEMO_USERS.candidate;
    const demoToken = `jwt_${nextRole}_${Date.now()}`;
    setUser(nextUser);
    setToken(demoToken);
    setIsDemoMode(true);
    localStorage.setItem('hiresense_user', JSON.stringify(nextUser));
    localStorage.setItem('hiresense_token', demoToken);
    localStorage.setItem('hiresense_demo_mode', 'true');
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        role: user?.role || 'candidate',
        isAuthenticated: !!user,
        isDemoMode,
        isDemoAllowed: IS_DEMO_ALLOWED,
        authError,
        clearAuthError,
        login,
        registerUser,
        registerCandidate,
        registerRecruiter,
        forgotPassword,
        resetPassword,
        updateCurrentUser,
        logout,
        switchDemoRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
