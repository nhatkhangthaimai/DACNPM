import React, { useEffect, useState } from 'react';
import { Lock, Search, Unlock } from 'lucide-react';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button } from '../../components/ui/Button';
import { DEMO_USERS } from '../../context/AuthContext';
import { apiService } from '../../services/api';
import { User } from '../../types';

export const UserManagement: React.FC = () => {
  const [users, setUsers] = useState<User[]>([]);
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    apiService
      .getAdminUsers()
      .then(setUsers)
      .catch(() => {
        setUsers(Object.values(DEMO_USERS));
      });
  }, []);

  const handleToggleLock = async (userId: string) => {
    setErrorMsg(null);
    try {
      const updated = await apiService.toggleUserActive(userId);
      setUsers((prev) => prev.map((u) => (u.id === userId ? updated : u)));
    } catch (err: any) {
      if (err?.response?.data?.detail) {
        setErrorMsg(err.response.data.detail);
      } else {
        setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, isActive: !u.isActive } : u)));
      }
    }
  };

  const filteredUsers = users.filter((u) => {
    if (roleFilter !== 'all' && u.role !== roleFilter) return false;
    if (search && !u.fullName.toLowerCase().includes(search.toLowerCase()) && !u.email.toLowerCase().includes(search.toLowerCase())) {
      return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quản lý Người dùng & Phân quyền"
        subtitle="Quản lý danh sách ứng viên, tài khoản nhà tuyển dụng và kiểm soát trạng thái hoạt động tài khoản."
      />

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
          {errorMsg}
        </div>
      )}

      {/* Search and Role Filter */}
      <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200/80 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
          <input
            type="text"
            placeholder="Tìm theo tên hoặc email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 text-xs bg-signal-offwhite rounded-xl border border-slate-200 focus:outline-none focus:border-signal-navy"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto w-full sm:w-auto">
          {['all', 'candidate', 'recruiter', 'admin'].map((r) => (
            <button
              key={r}
              onClick={() => setRoleFilter(r)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold capitalize whitespace-nowrap transition-all ${
                roleFilter === r
                  ? 'bg-signal-navy text-white'
                  : 'bg-signal-offwhite text-signal-slate hover:bg-slate-200/60'
              }`}
            >
              {r === 'all' ? 'Tất cả' : r === 'candidate' ? 'Ứng viên' : r === 'recruiter' ? 'Nhà tuyển dụng' : 'Admin'}
            </button>
          ))}
        </div>
      </div>

      {/* Users Table */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-signal-offwhite border-b border-slate-200/80 text-[11px] font-bold uppercase tracking-wider text-signal-slate">
                <th className="py-4 px-6">Người dùng</th>
                <th className="py-4 px-6">Vai trò</th>
                <th className="py-4 px-6">Trạng thái</th>
                <th className="py-4 px-6">Ngày tham gia</th>
                <th className="py-4 px-6 text-right">Hành động</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredUsers.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/50 transition-colors">
                  <td className="py-4 px-6">
                    <span className="font-heading font-bold text-signal-navy block">{u.fullName}</span>
                    <span className="text-xs text-signal-slate">{u.email}</span>
                  </td>
                  <td className="py-4 px-6">
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wide ${
                        u.role === 'admin'
                          ? 'bg-signal-navy text-signal-lime'
                          : u.role === 'recruiter'
                          ? 'bg-signal-lavender/25 text-[#5942be]'
                          : 'bg-signal-mint/20 text-[#1b7a66]'
                      }`}
                    >
                      {u.role}
                    </span>
                  </td>
                  <td className="py-4 px-6">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                        u.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${u.isActive ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                      {u.isActive ? 'Đang hoạt động' : 'Đã khóa tài khoản'}
                    </span>
                  </td>
                  <td className="py-4 px-6 text-xs text-slate-500">
                    {new Date(u.createdAt).toLocaleDateString('vi-VN')}
                  </td>
                  <td className="py-4 px-6 text-right">
                    {u.role !== 'admin' && (
                      <Button
                        variant={u.isActive ? 'danger' : 'lime'}
                        size="sm"
                        onClick={() => handleToggleLock(u.id)}
                        icon={u.isActive ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                      >
                        {u.isActive ? 'Khóa tài khoản' : 'Mở khóa'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
