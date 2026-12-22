import { useCallback, useState } from 'react';
import { UndoLogEntry } from '../types/performance';
import { loadJson, nowStamp, STORAGE_KEYS } from './storeUtils';

export function useUndoStore() {
  const [undoLog, setUndoLog] = useState<UndoLogEntry[]>(() =>
    loadJson<UndoLogEntry[]>(STORAGE_KEYS.undo, [])
  );

  const recordUndoEntry = useCallback(
    (entry: Omit<UndoLogEntry, 'id' | 'timestamp'>) => {
      setUndoLog((prev) => [
        {
          ...entry,
          id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: nowStamp(),
        },
        ...prev.slice(0, 29),
      ]);
    },
    []
  );

  const clearUndoLog = useCallback(() => {
    setUndoLog([]);
  }, []);

  return { undoLog, setUndoLog, recordUndoEntry, clearUndoLog };
}
