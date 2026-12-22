import { useCallback, useState } from 'react';
import { PendingConfirmation } from '../types/performance';

export function useRepairStore() {
  const [fixProgress, setFixProgress] = useState(0);
  const [currentFixLabel, setCurrentFixLabel] = useState('');
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);

  return {
    fixProgress,
    setFixProgress,
    currentFixLabel,
    setCurrentFixLabel,
    pendingConfirmation,
    setPendingConfirmation,
  };
}
