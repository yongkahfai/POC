import { useCallback, useMemo, useState } from 'react';
import { getDesktopBridge, SAMPLE_DISK_CATEGORIES } from './storeUtils';
import { DiskCategory } from '../types/performance';

type DiskSummary = {
  totalGB: number;
  usedGB: number;
  freeGB: number;
  cleanableGB: number;
};

export function useDiskStore() {
  const isDesktop = Boolean(getDesktopBridge()?.isDesktop);

  const [diskCategories, setDiskCategories] = useState<DiskCategory[]>(() =>
    isDesktop ? [] : SAMPLE_DISK_CATEGORIES
  );
  const [diskTotalGB, setDiskTotalGB] = useState<number>(isDesktop ? 0 : 512);
  const [diskUsedGB, setDiskUsedGB] = useState<number>(isDesktop ? 0 : 250);
  const [diskFreeGB, setDiskFreeGB] = useState<number>(isDesktop ? 0 : 262);
  const [largeFiles, setLargeFiles] = useState<{
    id: string;
    name: string;
    path: string;
    folderLabel: string;
    sizeMB: number;
    modifiedAt: string;
    extension?: string;
  }[]>(() => (isDesktop ? [] : []));
  const [largeFilesScanning, setLargeFilesScanning] = useState(false);

  const diskSummary = useMemo<DiskSummary>(() => {
    const cleanableGB = diskCategories
      .flatMap((c) => c.folders)
      .filter((f) => f.cleanable && !f.cleaned)
      .reduce((sum, f) => sum + f.sizeGB, 0);
    return {
      totalGB: diskTotalGB,
      usedGB: diskUsedGB,
      freeGB: diskFreeGB,
      cleanableGB: Number(cleanableGB.toFixed(2)),
    };
  }, [diskCategories, diskTotalGB, diskUsedGB, diskFreeGB]);

  const hydrateDiskFromDesktop = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (!desktop?.isDesktop) return;
    const disk = await desktop.getDiskInfo().catch(() => null);
    if (!disk) return;

    const tempCombined = Number((disk.userTempGB + disk.crashGB).toFixed(2));
    const cleanableTotal = Number((tempCombined + disk.browserGB + disk.recycleGB).toFixed(2));
    const otherUsed = Number(Math.max(0, disk.usedGB - cleanableTotal).toFixed(1));

    setDiskTotalGB(disk.totalGB);
    setDiskUsedGB(disk.usedGB);
    setDiskFreeGB(disk.freeGB);

    setDiskCategories([
      {
        id: 'disk-temp',
        name: 'Measured Cleanable Temp & Cache',
        sizeGB: cleanableTotal,
        color: '#F59E0B',
        description:
          'Enumerated files in %TEMP%, CrashDumps/Windows Temp, Chromium caches, and Recycle Bin.',
        folders: [
          {
            id: 'f-temp-win',
            name: 'User Temp & Crash Dumps',
            path: '%TEMP% & C:\\Windows\\Temp',
            sizeGB: tempCombined,
            cleanable: true,
            cleaned: tempCombined <= 0,
            capHit: Boolean(disk.tempCapHit),
          },
          {
            id: 'f-temp-shader',
            name: 'Browser Local Caches',
            path: 'Edge / Chrome / Brave Cache',
            sizeGB: disk.browserGB,
            cleanable: true,
            cleaned: disk.browserGB <= 0,
            capHit: Boolean(disk.browserCapHit),
          },
          {
            id: 'f-temp-recycle',
            name: 'Windows Recycle Bin',
            path: 'C:\\$Recycle.Bin',
            sizeGB: disk.recycleGB,
            cleanable: true,
            cleaned: disk.recycleGB <= 0,
          },
        ],
      },
      {
        id: 'disk-other',
        name: 'Other Used Space (Not Broken Down)',
        sizeGB: otherUsed,
        color: '#38BDF8',
        description:
          'Remaining Drive C:\\ space (Windows OS, installed programs, user files, and system data).',
        folders: [
          {
            id: 'f-other-used',
            name: 'All Other Drive C:\\ Data',
            path: 'C:\\ (Measured from Get-PSDrive)',
            sizeGB: otherUsed,
            cleanable: false,
          },
        ],
      },
    ]);
  }, []);

  return {
    isDesktop,
    diskCategories,
    setDiskCategories,
    diskTotalGB,
    setDiskTotalGB,
    diskUsedGB,
    setDiskUsedGB,
    diskFreeGB,
    setDiskFreeGB,
    diskSummary,
    largeFiles,
    setLargeFiles,
    largeFilesScanning,
    setLargeFilesScanning,
    hydrateDiskFromDesktop,
  };
}
