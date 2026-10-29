import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Workspace } from '../../shared/types';
import { seedWorkspace } from '../../shared/seed';
import { validateWorkspace } from '../../shared/schema';
import { ApiError, getWorkspace, putWorkspace, resetCloud, restorePrevious, downloadFile } from './api';

const DEMO_KEY = 'curbside:demo:v1';
type Mode = 'demo' | 'cloud';
type Update = Workspace | ((state: Workspace) => Workspace);
function initialDemo(): Workspace {
  try { const raw = localStorage.getItem(DEMO_KEY); if (raw) return validateWorkspace({ ...JSON.parse(raw), provenance: 'demo' }); } catch { /* Invalid sample cache can be replaced with a clearly labeled sample. */ }
  return seedWorkspace(true);
}
export default function useWorkspace(mode: Mode, userId?: string) {
  const identity = mode + ':' + (userId || '');
  const [state, setInternal] = useState<Workspace>(() => mode === 'demo' ? initialDemo() : seedWorkspace(false));
  const [loading, setLoading] = useState(mode === 'cloud');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const errorKind = useRef<'save' | 'validation' | 'auth' | 'load' | 'conflict' | null>(null);
  const [hasPendingChanges, setPending] = useState(false);
  const [revision, setRevision] = useState(0);
  const stateRef = useRef(state), revisionRef = useRef(0), generation = useRef(0);
  const dirty = useRef(false), replacing = useRef(false), blocked = useRef(false), loaded = useRef(false);
  const loadedIdentity = useRef(''), currentIdentity = useRef(identity), retries = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inFlight = useRef<Promise<void> | null>(null);
  const saveRef = useRef<() => Promise<void>>(async () => {});
  const reloadRef = useRef<() => Promise<void>>(async () => {});
  const modeRef = useRef(mode); modeRef.current = mode;
  const publish = (next: Workspace) => { stateRef.current = next; setInternal(next); };
  const schedule = useCallback((delay = 450) => { clearTimeout(timer.current); timer.current = setTimeout(() => void saveRef.current(), delay); }, []);

  saveRef.current = async () => {
    if (inFlight.current) return inFlight.current;
    if (modeRef.current !== 'cloud' || !loaded.current || blocked.current || !dirty.current) return;
    const epoch = generation.current, snapshot = stateRef.current, oldRevision = revisionRef.current, replacingNow = replacing.current;
    dirty.current = false; replacing.current = false; setSaving(true); setPending(true);
    let succeeded = false, retry = false;
    const task = (async () => {
      try {
        let result;
        try { result = await putWorkspace(snapshot, oldRevision, replacingNow); }
        catch (problem) {
          // A response can be lost after a commit. Reconcile before retrying an already successful save.
          if (problem instanceof ApiError && problem.status === 0) {
            const current = await getWorkspace();
            if (JSON.stringify(validateWorkspace(current.workspace)) === JSON.stringify(snapshot)) result = current;
            else if (current.revision !== oldRevision) throw new ApiError('The cloud changed while the response was lost.', 409, current);
            else throw problem;
          } else throw problem;
        }
        if (generation.current !== epoch) return;
        revisionRef.current = result.revision; setRevision(result.revision); retries.current = 0; setError(null); errorKind.current = null; setSaveFailed(false); setSessionExpired(false); succeeded = true;
      } catch (problem) {
        if (generation.current !== epoch) return;
        dirty.current = true; replacing.current ||= replacingNow;
        if (problem instanceof ApiError && problem.status === 409) {
          blocked.current = true; errorKind.current = 'conflict'; setSaveFailed(false); setConflict(true); setError('This workspace changed in another tab, or a saved forecast was modified. Autosave is paused. Download your pending backup, then reload the cloud version.');
        } else if (problem instanceof ApiError && problem.status === 401) {
          blocked.current = true; errorKind.current = 'auth'; setSessionExpired(true); setSaveFailed(false); setError('Your session expired. Download a pending backup before signing in again.');
        } else {
          const status = problem instanceof ApiError ? problem.status : 0;
          errorKind.current = 'save'; setSaveFailed(true);
          retry = (status === 0 || status >= 500 || status === 429) && retries.current < 3;
          setError((problem instanceof Error ? problem.message : 'Your changes could not be saved.') + (retry ? ' Retrying automatically.' : ' Use Retry saving, or download a pending backup.'));
        }
      } finally {
        if (generation.current === epoch) {
          setSaving(false); setPending(dirty.current);
          if (succeeded && dirty.current && !blocked.current) schedule();
          else if (retry) { retries.current++; schedule([0, 1500, 4000, 10000][retries.current]); }
        }
      }
    })();
    inFlight.current = task;
    try { await task; } finally { if (inFlight.current === task) inFlight.current = null; }
  };

  const reload = useCallback(async () => {
    clearTimeout(timer.current);
    // Wait for an already submitted save before reading its new revision.
    await inFlight.current; clearTimeout(timer.current);
    if (mode === 'cloud' && dirty.current && loadedIdentity.current === identity) downloadFile('curbside-pending-before-reload.json', JSON.stringify(stateRef.current, null, 2));
    const epoch = ++generation.current, changingIdentity = loadedIdentity.current !== identity;
    loaded.current = false; setLoadFailed(false); setLoading(mode === 'cloud');
    if (mode === 'demo') {
      publish(initialDemo()); dirty.current = false; replacing.current = false; blocked.current = false;
      revisionRef.current = 0; setRevision(0); setConflict(false); setError(null); errorKind.current = null; setSaveFailed(false); setSessionExpired(false); setSaving(false); setPending(false);
      loadedIdentity.current = identity; loaded.current = true; setLoading(false); return;
    }
    // A different account gets no prior account or sample data. Reload of the same account preserves pending backup until success.
    if (changingIdentity) publish(seedWorkspace(false));
    try {
      const response = await getWorkspace();
      if (generation.current !== epoch || currentIdentity.current !== identity) return;
      publish(validateWorkspace(response.workspace)); revisionRef.current = response.revision; setRevision(response.revision);
      dirty.current = false; replacing.current = false; blocked.current = false; retries.current = 0;
      setPending(false); setConflict(false); setError(null); errorKind.current = null; setSaveFailed(false); setSessionExpired(false); loaded.current = true; loadedIdentity.current = identity;
    } catch (problem) {
      if (generation.current === epoch) { setLoadFailed(true); errorKind.current = problem instanceof ApiError && problem.status === 401 ? 'auth' : 'load'; setSessionExpired(errorKind.current === 'auth'); setError(problem instanceof Error ? problem.message : 'Could not open your workspace.'); }
    } finally { if (generation.current === epoch) setLoading(false); }
  }, [identity, mode]);
  reloadRef.current = reload;

  useLayoutEffect(() => {
    currentIdentity.current = identity; loaded.current = false; generation.current++; clearTimeout(timer.current);
    // Prevent a frame of another account or demo appearing in the cloud.
    if (loadedIdentity.current !== identity) publish(mode === 'demo' ? initialDemo() : seedWorkspace(false));
    void reload();
    return () => { generation.current++; clearTimeout(timer.current); loaded.current = false; };
  }, [identity, mode, reload]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (modeRef.current === 'cloud' && (dirty.current || inFlight.current)) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, []);
  const update = useCallback((value: Update, replace: boolean) => {
    if (mode === 'cloud' && (!loaded.current || blocked.current)) { if (!blocked.current) { errorKind.current = 'load'; setError('Wait for the cloud workspace to load before editing.'); } return false; }
    try {
      const candidate = typeof value === 'function' ? value(stateRef.current) : value;
      const next = validateWorkspace(mode === 'demo' ? { ...candidate, provenance: 'demo' } : candidate);
      publish(next);
      if (errorKind.current === 'validation') { errorKind.current = null; setError(null); }
      if (mode === 'demo') {
        try { localStorage.setItem(DEMO_KEY, JSON.stringify(next)); setError(null); } catch { setError('Browser storage is unavailable. Download a backup before leaving.'); }
      } else { dirty.current = true; replacing.current ||= replace; setPending(true); schedule(); }
      return true;
    } catch (problem) {
      errorKind.current = 'validation'; setSaveFailed(false);
      const issues = problem && typeof problem === 'object' && 'issues' in problem ? (problem as { issues: { path: unknown[]; message: string }[] }).issues : [];
      setError(issues.length ? issues.slice(0, 3).map(issue => issue.path.join('.') + ': ' + issue.message).join('; ') : problem instanceof Error ? problem.message : 'Please check your entries. The workspace data is invalid.');
      return false;
    }
  }, [mode, schedule]);
  const setState = useCallback((value: Update) => update(value, false), [update]);
  const replaceState = useCallback((next: Workspace) => update(next, true), [update]);
  const retrySave = useCallback(async () => { retries.current = 0; await saveRef.current(); }, []);
  const exclusive = useCallback(async (operation: (revision: number) => Promise<void>) => {
    const operationIdentity = currentIdentity.current, initialEpoch = generation.current;
    clearTimeout(timer.current); await saveRef.current(); await inFlight.current; clearTimeout(timer.current);
    if (initialEpoch !== generation.current || operationIdentity !== currentIdentity.current) return;
    if (dirty.current || blocked.current || !loaded.current) { setError('Resolve pending saves before resetting or restoring. Download a backup first.'); return; }
    const operationEpoch = generation.current;
    loaded.current = false; setLoading(true);
    try {
      await operation(revisionRef.current);
      if (operationEpoch !== generation.current || operationIdentity !== currentIdentity.current) return;
      await reloadRef.current();
    } catch (problem) {
      if (operationEpoch !== generation.current || operationIdentity !== currentIdentity.current) return;
      setError(problem instanceof Error ? problem.message : 'The operation could not be confirmed. Reload to check the cloud version.');
      loaded.current = true; setLoading(false);
    }
  }, []);
  const resetWorkspace = useCallback(() => exclusive(resetCloud), [exclusive]);
  const restoreWorkspace = useCallback(() => exclusive(restorePrevious), [exclusive]);
  const resetDemo = useCallback(() => {
    if (mode !== 'demo') return;
    const next = seedWorkspace(true); publish(next);
    try { localStorage.setItem(DEMO_KEY, JSON.stringify(next)); setError(null); } catch { setError('Demo reset is on this screen only; browser storage is unavailable.'); }
  }, [mode]);
  return { mode, state, setState, replaceState, loading, saving, error, conflict, revision, reload, resetDemo, hasPendingChanges, loadFailed, sessionExpired, saveFailed, retrySave, resetWorkspace, restoreWorkspace };
}
