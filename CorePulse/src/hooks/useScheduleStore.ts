import { useCallback, useState } from 'react';
import { INITIAL_SCHEDULE } from './storeUtils';
import { ScanSchedule, ScheduledScanHistoryEntry } from '../types/performance';

export function useScheduleStore() {
  const [schedule, setSchedule] = useState<ScanSchedule>(INITIAL_SCHEDULE);
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduledHistory, setScheduledHistory] = useState<ScheduledScanHistoryEntry[]>([]);

  return {
    schedule,
    setSchedule,
    scheduleBusy,
    setScheduleBusy,
    scheduledHistory,
    setScheduledHistory,
  };
}
