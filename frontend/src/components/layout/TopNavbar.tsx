import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCircle, Menu, Plus, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useInvalidateQueries, useNotifications } from '../../hooks/useQueries';
import { apiService } from '../../services/api';
import { Button } from '../ui/Button';

interface TopNavbarProps {
  onToggleSidebar: () => void;
}

export const TopNavbar: React.FC<TopNavbarProps> = ({ onToggleSidebar }) => {
  const { user, role } = useAuth();
  const navigate = useNavigate();
  const [showNotifications, setShowNotifications] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const { data: notifications = [] } = useNotifications(user?.id);
  const { invalidateNotifications } = useInvalidateQueries();

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowNotifications(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleMarkAllRead = async () => {
    await apiService.markAllNotificationsRead();
    invalidateNotifications();
  };

  const handleNotificationClick = async (notifId: string, link?: string) => {
    await apiService.markNotificationRead(notifId);
    invalidateNotifications();
    setShowNotifications(false);
    if (link) {
      navigate(link);
    }
  };

  return (
    <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-8 py-3.5 flex items-center justify-between">
      {/* Left: Mobile hamburger & breadcrumbs */}
      <div className="flex items-center gap-3">
        <button
          onClick={onToggleSidebar}
          className="lg:hidden p-2 rounded-xl text-signal-navy hover:bg-slate-100 transition-colors"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="hidden sm:flex items-center gap-2 text-xs text-signal-slate font-medium">
          <span className="font-heading font-semibold text-signal-navy">HireSense AI</span>
          <span>/</span>
          <span className="capitalize">
            {role === 'user' ? 'Không gian Người dùng' : `${role} Portal`}
          </span>
        </div>
      </div>

      {/* Right: AI Engine status, Notifications, Role-based action */}
      <div className="flex items-center gap-3 sm:gap-4">
        <div className="hidden md:inline-flex items-center gap-2 px-3 py-1 rounded-full bg-signal-offwhite border border-slate-200 text-xs text-signal-navy">
          <span className="w-2 h-2 rounded-full bg-signal-lime animate-pulse" />
          <span className="font-mono text-[11px] text-signal-slate">AI:</span>
          <span className="font-semibold">Gemini + pgvector</span>
        </div>

        {/* Notification Bell */}
        <div className="relative" ref={dropdownRef}>
          <button
            onClick={() => setShowNotifications(!showNotifications)}
            className="p-2.5 rounded-full text-signal-navy hover:bg-slate-100 transition-colors relative"
            aria-label="Thông báo"
          >
            <Bell className="w-5 h-5" />
            {unreadCount > 0 && (
              <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 bg-signal-coral text-white text-[10px] font-bold rounded-full flex items-center justify-center ring-2 ring-white">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          {showNotifications && (
            <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-2xl shadow-xl border border-slate-100 p-4 z-50">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3">
                <span className="font-heading font-bold text-sm text-signal-navy">
                  Thông báo ({unreadCount} chưa đọc)
                </span>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="text-xs text-signal-navy font-semibold hover:underline"
                  >
                    Đánh dấu đã đọc
                  </button>
                )}
              </div>
              <div className="space-y-2.5 max-h-80 overflow-y-auto">
                {notifications.length > 0 ? (
                  notifications.slice(0, 10).map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => handleNotificationClick(n.id, n.link)}
                      className={`w-full text-left p-3 rounded-xl border text-xs space-y-1 transition-colors ${
                        n.isRead
                          ? 'bg-signal-offwhite/60 border-slate-100 opacity-80'
                          : 'bg-signal-lime/10 border-signal-lime/40 hover:bg-signal-lime/20'
                      }`}
                    >
                      <div className="flex items-center justify-between font-semibold text-signal-navy gap-2">
                        <span className="truncate">{n.title}</span>
                        <span className="text-[10px] text-slate-400 font-normal shrink-0">
                          {new Date(n.createdAt).toLocaleDateString('vi-VN')}
                        </span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{n.message}</p>
                    </button>
                  ))
                ) : (
                  <p className="text-xs text-slate-400 text-center py-6">
                    Chưa có thông báo mới nào.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Quick Action Button */}
        {(role === 'candidate' || role === 'user') && (
          <Button
            variant="lime"
            size="sm"
            icon={<Sparkles className="w-4 h-4 text-signal-navy" />}
            onClick={() => navigate(role === 'user' ? '/user/cvs' : '/candidate/cvs')}
          >
            Tải lên CV
          </Button>
        )}

        {role === 'recruiter' && (
          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="w-4 h-4 text-signal-lime" />}
            onClick={() => navigate('/recruiter/jobs/new')}
          >
            Đăng tin JD mới
          </Button>
        )}

        {role === 'admin' && (
          <Button
            variant="lime"
            size="sm"
            icon={<CheckCircle className="w-4 h-4 text-signal-navy" />}
            onClick={() => navigate('/admin/moderation')}
          >
            Kiểm duyệt tin
          </Button>
        )}
      </div>
    </header>
  );
};
