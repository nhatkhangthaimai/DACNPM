import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useInvalidateQueries, useNotifications } from '../../hooks/useQueries';
import { apiService } from '../../services/api';
import {
  Sparkles,
  Bell,
  LogOut,
  Menu,
  X,
  User as UserIcon,
  Briefcase,
  FileText,
  Send,
  Home,
} from 'lucide-react';

/**
 * Consumer-style top-navbar layout (inspired by ITviec) for general 'user' accounts.
 * Removes the technical left-sidebar Dashboard chrome so anyone can use it immediately.
 */
export const UserPortalLayout: React.FC = () => {
  const { user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showNotifs, setShowNotifs] = useState(false);

  const { data: notifications = [] } = useNotifications(user?.id);
  const { invalidateNotifications } = useInvalidateQueries();
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const navItems = [
    { label: 'Tìm việc làm', path: '/user/home', icon: Home },
    { label: 'Tất cả việc làm', path: '/user/jobs', icon: Briefcase },
    { label: 'CV của tôi', path: '/user/cvs', icon: FileText },
    { label: 'Kiểm tra hợp việc', path: '/user/matching', icon: Sparkles },
    { label: 'Việc đã nộp', path: '/user/applications', icon: Send },
  ];

  const handleMarkAllRead = async () => {
    await apiService.markAllNotificationsRead();
    invalidateNotifications();
  };

  const handleNotificationClick = async (id: string, link?: string) => {
    await apiService.markNotificationRead(id);
    invalidateNotifications();
    setShowNotifs(false);
    if (link) navigate(link);
  };

  return (
    <div className="min-h-screen bg-signal-offwhite text-signal-navy flex flex-col">
      {/* Top Horizontal Consumer Header (ITviec style) */}
      <header className="sticky top-0 z-40 bg-signal-navy text-white border-b border-signal-navy-border shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Left: Brand + Horizontal Nav */}
          <div className="flex items-center gap-6 lg:gap-8">
            <NavLink to="/user/home" className="flex items-center gap-2.5 shrink-0">
              <div className="w-9 h-9 rounded-xl bg-signal-navy-light border border-signal-lime/40 flex items-center justify-center text-signal-lime">
                <Sparkles className="w-5 h-5" />
              </div>
              <span className="font-heading font-bold text-lg tracking-tight text-white">
                HireSense<span className="text-signal-lime font-mono">.AI</span>
              </span>
            </NavLink>

            <nav className="hidden md:flex items-center gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    className={({ isActive }) =>
                      `inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium transition-colors ${
                        isActive
                          ? 'bg-signal-lime text-signal-navy font-semibold'
                          : 'text-slate-200 hover:text-white hover:bg-signal-navy-light'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>

          {/* Right: Auth controls or Guest Login/Register */}
          <div className="flex items-center gap-2 sm:gap-3">
            {isAuthenticated ? (
              <>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowNotifs((prev) => !prev)}
                    aria-label="Thông báo"
                    className="p-2 rounded-xl text-slate-200 hover:text-white hover:bg-signal-navy-light transition-colors relative"
                  >
                    <Bell className="w-5 h-5" />
                    {unreadCount > 0 && (
                      <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 bg-signal-coral text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                        {unreadCount > 9 ? '9+' : unreadCount}
                      </span>
                    )}
                  </button>

                  {showNotifs && (
                    <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white text-signal-navy rounded-2xl shadow-2xl border border-slate-200 p-4 z-50">
                      <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100">
                        <span className="font-heading font-bold text-sm">
                          Thông báo ({unreadCount} mới)
                        </span>
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={handleMarkAllRead}
                            className="text-xs font-semibold text-signal-navy hover:underline"
                          >
                            Đánh dấu đã đọc
                          </button>
                        )}
                      </div>
                      <div className="space-y-2 max-h-72 overflow-y-auto">
                        {notifications.length > 0 ? (
                          notifications.slice(0, 8).map((n) => (
                            <button
                              key={n.id}
                              type="button"
                              onClick={() => handleNotificationClick(n.id, n.link)}
                              className={`w-full text-left p-3 rounded-xl border text-xs space-y-1 ${
                                n.isRead
                                  ? 'bg-signal-offwhite border-slate-100'
                                  : 'bg-signal-lime/15 border-signal-lime/40'
                              }`}
                            >
                              <div className="font-semibold text-signal-navy">{n.title}</div>
                              <p className="text-slate-600">{n.message}</p>
                            </button>
                          ))
                        ) : (
                          <p className="text-xs text-slate-400 text-center py-4">
                            Chưa có thông báo nào.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => navigate('/user/profile')}
                  className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-signal-navy-light border border-signal-navy-border hover:border-signal-lime/60 text-xs font-medium text-white transition-colors"
                >
                  <UserIcon className="w-3.5 h-3.5 text-signal-lime" />
                  <span className="max-w-[140px] truncate">{user?.fullName || 'Tài khoản'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    logout();
                    navigate('/user/home');
                  }}
                  title="Đăng xuất"
                  className="p-2 rounded-xl text-slate-300 hover:text-signal-coral hover:bg-signal-navy-light transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </>
            ) : (
              <div className="hidden sm:flex items-center gap-2">
                <NavLink
                  to="/register/recruiter"
                  className="px-3 py-1.5 rounded-xl text-xs font-medium text-slate-300 hover:text-white hover:bg-signal-navy-light transition-colors"
                >
                  Dành cho Nhà tuyển dụng
                </NavLink>
                <NavLink
                  to="/register/user"
                  className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white border border-signal-navy-border hover:border-signal-lime/60 transition-colors"
                >
                  Đăng ký
                </NavLink>
                <NavLink
                  to="/login"
                  className="px-4 py-1.5 rounded-xl text-xs font-bold bg-signal-lime text-signal-navy hover:bg-signal-lime-hover transition-colors"
                >
                  Đăng nhập
                </NavLink>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="md:hidden p-2 rounded-xl text-slate-200 hover:bg-signal-navy-light"
              aria-label="Menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-signal-navy-border bg-signal-navy-dark px-4 py-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  onClick={() => setMobileMenuOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium ${
                      isActive ? 'bg-signal-lime text-signal-navy font-semibold' : 'text-slate-200'
                    }`
                  }
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
            {isAuthenticated ? (
              <NavLink
                to="/user/profile"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium text-slate-200"
              >
                <UserIcon className="w-4 h-4" />
                <span>Thông tin cá nhân</span>
              </NavLink>
            ) : (
              <div className="pt-2 mt-2 border-t border-signal-navy-border flex flex-col gap-2">
                <NavLink
                  to="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className="text-center px-4 py-2.5 rounded-xl text-sm font-bold bg-signal-lime text-signal-navy"
                >
                  Đăng nhập
                </NavLink>
                <NavLink
                  to="/register/user"
                  onClick={() => setMobileMenuOpen(false)}
                  className="text-center px-4 py-2.5 rounded-xl text-sm font-medium text-white border border-signal-navy-border"
                >
                  Đăng ký tài khoản
                </NavLink>
                <NavLink
                  to="/register/recruiter"
                  onClick={() => setMobileMenuOpen(false)}
                  className="text-center px-4 py-2 rounded-xl text-xs text-slate-300"
                >
                  Dành cho Nhà tuyển dụng
                </NavLink>
              </div>
            )}
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full">
        <Outlet />
      </main>

      {/* Simple Footer */}
      <footer className="bg-white border-t border-slate-200 py-5 mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-wrap items-center justify-between gap-4 text-xs text-signal-slate">
          <span>© 2026 HireSense AI — Cổng tìm việc thông minh, đơn giản cho mọi người</span>
          <div className="flex items-center gap-4">
            <NavLink to="/privacy" className="hover:text-signal-navy">Quyền riêng tư</NavLink>
            <NavLink to="/terms" className="hover:text-signal-navy">Điều khoản</NavLink>
          </div>
        </div>
      </footer>
    </div>
  );
};
