import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiService } from '../services/api';
import { Application, CV, InAppNotification, Job } from '../types';

export const QUERY_KEYS = {
  jobs: (filters?: any) => ['jobs', filters ?? 'all'] as const,
  jobDetail: (id: string) => ['job', id] as const,
  cvs: (candidateId: string) => ['cvs', candidateId] as const,
  applications: (role: string, userId?: string) => ['applications', role, userId ?? 'default'] as const,
  matchResult: (cvId: string, jobId: string) => ['match', cvId, jobId] as const,
  notifications: (userId?: string) => ['notifications', userId ?? 'default'] as const,
};

export function useJobs(filters?: Parameters<typeof apiService.getJobs>[0]) {
  return useQuery<Job[], Error>({
    queryKey: QUERY_KEYS.jobs(filters),
    queryFn: ({ signal }) => apiService.getJobs(filters, signal),
    staleTime: 3 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

export function useJob(id: string | undefined) {
  return useQuery<Job | null, Error>({
    queryKey: QUERY_KEYS.jobDetail(id || ''),
    queryFn: () => (id ? apiService.getJobById(id) : Promise.resolve(null)),
    enabled: Boolean(id),
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

export function useCandidateCVs(candidateId: string | undefined) {
  return useQuery<CV[], Error>({
    queryKey: QUERY_KEYS.cvs(candidateId || ''),
    queryFn: ({ signal }) => apiService.getCandidateCVs(candidateId!, signal),
    enabled: Boolean(candidateId),
    staleTime: 30 * 1000,
    gcTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

export function useApplications(role: 'candidate' | 'recruiter' | 'admin' = 'candidate', userId?: string) {
  return useQuery<Application[], Error>({
    queryKey: QUERY_KEYS.applications(role, userId),
    queryFn: ({ signal }) => apiService.getApplications(role, signal),
    enabled: Boolean(userId),
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

export function useNotifications(userId?: string) {
  return useQuery<InAppNotification[], Error>({
    queryKey: QUERY_KEYS.notifications(userId),
    queryFn: () => apiService.getNotifications(),
    enabled: Boolean(userId),
    staleTime: 30 * 1000,
    refetchOnWindowFocus: false,
  });
}

export function useInvalidateQueries() {
  const queryClient = useQueryClient();

  return {
    invalidateJobs: () => queryClient.invalidateQueries({ queryKey: ['jobs'] }),
    invalidateCVs: (candidateId?: string) =>
      queryClient.invalidateQueries({
        queryKey: candidateId ? QUERY_KEYS.cvs(candidateId) : ['cvs'],
      }),
    invalidateApplications: () => queryClient.invalidateQueries({ queryKey: ['applications'] }),
    invalidateNotifications: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  };
}
