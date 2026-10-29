import { createAuthClient } from 'better-auth/react';
import type { Location, WeatherSnapshot, Workspace, WorkspaceResponse } from '../../shared/types';

export const authClient = createAuthClient();
export class ApiError extends Error {
  constructor(message: string, public status: number, public details?: unknown) { super(message); this.name = 'ApiError'; }
}
export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { ...options, credentials: 'same-origin', headers: (() => { const headers = new Headers(options.headers); if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json'); return headers; })() });
  } catch { throw new ApiError('Connection lost. Your pending changes are still on this screen. Download a backup before leaving.', 0); }
  const text = await response.text();
  let data: any = {};
  try { data = text ? JSON.parse(text) : {}; } catch { throw new ApiError('The server returned an unexpected response. Please try again.', response.status); }
  if (!response.ok) { const message = typeof data.error?.message === 'string' ? data.error.message : typeof data.error === 'string' ? data.error : typeof data.message === 'string' ? data.message : 'The request could not be completed.'; throw new ApiError(message, response.status, data); }
  return data as T;
}
export const getWorkspace = () => request<WorkspaceResponse>('/api/workspace');
export const putWorkspace = (workspace: Workspace, revision: number, replace = false) => request<WorkspaceResponse>('/api/workspace', { method: 'PUT', body: JSON.stringify({ workspace, revision, ...(replace ? { replace: true, confirmation: 'REPLACE' } : {}) }) });
export const fetchWeather = (location: Location) => request<WeatherSnapshot>('/api/weather?' + new URLSearchParams({ locationId: location.id, lat: String(location.lat), lon: String(location.lon) }));
export async function deleteAccount(password?: string): Promise<void> { await request('/api/account', { method: 'DELETE', body: JSON.stringify({ confirmation: 'DELETE', password }) }); }
export async function resetCloud(revision: number): Promise<void> { await request('/api/workspace/reset', { method: 'POST', body: JSON.stringify({ revision, confirmation: 'RESET' }) }); }
export async function restorePrevious(revision: number): Promise<void> { await request('/api/workspace/restore', { method: 'POST', body: JSON.stringify({ revision }) }); }
export function downloadFile(name: string, text: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
}
export const money = (cents: number): string => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);
export const id = (): string => crypto.randomUUID();
