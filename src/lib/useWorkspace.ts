import { useCallback, useEffect, useRef, useState } from 'react';
import type { Workspace } from '../../shared/types';
import { seedWorkspace } from '../../shared/seed';
import { validateWorkspace } from '../../shared/schema';
import { ApiError, getWorkspace, putWorkspace } from './api';

const DEMO_KEY = 'curbside:demo:v1';
type Mode = 'demo' | 'cloud';
type Update = Workspace | ((state: Workspace) => Workspace);
function initialDemo(): Workspace {
  try { const raw = localStorage.getItem(DEMO_KEY); if (raw) return validateWorkspace(JSON.parse(raw)); } catch { /* A damaged demo cache safely resets to explicitly sample data. */ }
  return seedWorkspace(true);
}
export default function useWorkspace(mode: Mode, userId?: string) {
  const [state, setInternal] = useState<Workspace>(initialDemo);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [revision, setRevision] = useState(0);
  const stateRef = useRef(state), revisionRef = useRef(0), generation = useRef(0);
  const dirty = useRef(false), replacing = useRef(false), busy = useRef(false), blocked = useRef(false), loaded = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveRef = useRef<() => Promise<void>>(async () => {});
  const modeRef = useRef(mode); modeRef.current = mode;
  const publish = (next: Workspace) => { stateRef.current = next; setInternal(next); };
  const schedule = useCallback(() => { clearTimeout(timer.current); timer.current = setTimeout(() => void saveRef.current(), 450); }, []);

  saveRef.current = async () => {
    if (modeRef.current !== 'cloud' || !loaded.current || blocked.current || busy.current || !dirty.current) return;
    const epoch = generation.current, snapshot = stateRef.current, replacingNow = replacing.current;
    dirty.current = false; replacing.current = false; busy.current = true; setSaving(true);
    let succeeded = false;
    try {
      const result = await putWorkspace(snapshot, revisionRef.current, replacingNow);
      if (generation.current !== epoch) return;
      revisionRef.current = result.revision; setRevision(result.revision); setError(null); succeeded = true;
    } catch (problem) {
      if (generation.current !== epoch) return;
      dirty.current = true; replacing.current ||= replacingNow;
      if (problem instanceof ApiError && problem.status === 409) {
        blocked.current = true; setConflict(true); setError('This workspace changed in another tab. Autosave is paused. Download your pending backup, then reload the cloud version.');
      } else setError(problem instanceof Error ? problem.message : 'Your changes could not be saved. Download a backup before leaving.');
    } finally {
      if (generation.current === epoch) {
        busy.current = false; setSaving(false);
        if (succeeded && dirty.current && !blocked.current) schedule();
      }
    }
  };

  const reload = useCallback(async () => {
    const epoch = ++generation.current; clearTimeout(timer.current); loaded.current = false; busy.current = false;
    dirty.current = false; replacing.current = false; blocked.current = false;
    setConflict(false); setError(null); setSaving(false);
    if (mode === 'demo') { publish(initialDemo()); revisionRef.current = 0; setRevision(0); setLoading(false); loaded.current = true; return; }
    // No account document is persisted in browser storage.
    publish(seedWorkspace(false)); setLoading(true);
    try {
      const response = await getWorkspace();
      if (generation.current !== epoch) return;
      const next = validateWorkspace(response.workspace);
      publish(next); revisionRef.current = response.revision; setRevision(response.revision); loaded.current = true;
    } catch (problem) {
      if (generation.current === epoch) setError(problem instanceof Error ? problem.message : 'Could not open your workspace.');
    } finally { if (generation.current === epoch) setLoading(false); }
  }, [mode, userId]);

  useEffect(() => { void reload(); return () => { generation.current++; clearTimeout(timer.current); loaded.current = false; }; }, [reload]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (modeRef.current === 'cloud' && (dirty.current || busy.current)) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const update = useCallback((value: Update, replace: boolean) => {
    if (mode === 'cloud' && (!loaded.current || blocked.current)) { setError('Reload the cloud version before making more changes. Download your pending backup first.'); return; }
    try {
      const next = validateWorkspace(typeof value === 'function' ? value(stateRef.current) : value);
      publish(next); setError(null);
      if (mode === 'demo') {
        try { localStorage.setItem(DEMO_KEY, JSON.stringify(next)); } catch { setError('Browser storage is full or unavailable. Keep this page open and download a backup.'); }
      } else { dirty.current = true; replacing.current ||= replace; schedule(); }
    } catch (problem) {
      setError(problem instanceof Error ? 'Please check your entries: ' + problem.message : 'The workspace data is invalid.');
    }
  }, [mode, schedule]);
  const setState = useCallback((value: Update) => update(value, false), [update]);
  const replaceState = useCallback((next: Workspace) => update(next, true), [update]);
  const resetDemo = useCallback(() => { if (mode !== 'demo') return; const next = seedWorkspace(true); publish(next); try { localStorage.setItem(DEMO_KEY, JSON.stringify(next)); setError(null); } catch { setError('Demo reset is on this screen only; browser storage is unavailable.'); } }, [mode]);
  return { mode, state, setState, replaceState, loading, saving, error, conflict, revision, reload, resetDemo };
}
