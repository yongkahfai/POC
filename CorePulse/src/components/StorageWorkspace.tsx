import {
  Check,
  FolderOpen,
  HardDrive,
  Loader2,
  Search,
  Trash2,
} from 'lucide-react';
import { formatStorageMB } from '../hooks/usePerformanceStore';
import { DiskCategory, LargeFileItem } from '../types/performance';

interface StorageWorkspaceProps {
  diskCategories: DiskCategory[];
  diskSummary: {
    totalGB: number;
    usedGB: number;
    freeGB: number;
    cleanableGB: number;
  };
  largeFiles: LargeFileItem[];
  largeFilesScanning: boolean;
  onCleanDiskFolder: (categoryId: string, folderId: string) => void;
  onCleanAllTempDisk: () => void;
  onScanLargeFiles: () => void;
  onTrashLargeFile: (file: LargeFileItem) => void;
  onRevealLargeFile: (file: LargeFileItem) => void;
}

export function StorageWorkspace({
  diskCategories,
  diskSummary,
  largeFiles,
  largeFilesScanning,
  onCleanDiskFolder,
  onCleanAllTempDisk,
  onScanLargeFiles,
  onTrashLargeFile,
  onRevealLargeFile,
}: StorageWorkspaceProps) {
  const usedPercent =
    diskSummary.totalGB > 0
      ? Math.min(100, Math.round((diskSummary.usedGB / diskSummary.totalGB) * 100))
      : 0;

  return (
    <div className="space-y-6">
      {/* Drive C:\ Overview & Cleanup */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#161920] p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[#7DD3FC]">
              <HardDrive className="h-4 w-4" aria-hidden="true" />
              <span>Local Disk (C:\)</span>
            </div>
            <h2 className="mt-1 font-display text-xl font-semibold text-white">
              Storage Analyzer &amp; Cache Cleaner
            </h2>
            <p className="mt-1 font-mono text-xs text-[#94A3B8] tabular-nums">
              {diskSummary.totalGB > 0
                ? `${diskSummary.usedGB.toFixed(1)} GB used of ${diskSummary.totalGB.toFixed(1)} GB (${usedPercent}%) · ${diskSummary.freeGB.toFixed(1)} GB free`
                : 'Reading Drive C:\\ usage from Windows...'}
            </p>
          </div>

          <button
            type="button"
            disabled={diskSummary.cleanableGB <= 0}
            onClick={onCleanAllTempDisk}
            className="cursor-pointer inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#3B82F6] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {diskSummary.cleanableGB > 0
              ? `Clean All Temp (${diskSummary.cleanableGB.toFixed(2)} GB)`
              : 'Temp Folders Clean'}
          </button>
        </div>

        {/* Segmented Storage Allocation Bar */}
        <div
          className="mt-5 flex h-3 w-full overflow-hidden rounded-full bg-[#0F1218]"
          aria-label="Drive C storage distribution"
        >
          {diskCategories.map((cat) => {
            const pct =
              diskSummary.totalGB > 0
                ? (cat.sizeGB / diskSummary.totalGB) * 100
                : 0;
            if (pct <= 0) return null;
            return (
              <div
                key={cat.id}
                style={{ width: `${pct}%`, backgroundColor: cat.color }}
                title={`${cat.name}: ${cat.sizeGB.toFixed(2)} GB`}
              />
            );
          })}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {diskCategories.map((cat) => (
            <div
              key={cat.id}
              className="rounded-xl border border-white/[0.08] bg-[#12151C] p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: cat.color }}
                    aria-hidden="true"
                  />
                  <span className="font-display text-sm font-semibold text-white truncate">
                    {cat.name}
                  </span>
                </div>
                <span className="font-mono text-xs font-semibold text-white tabular-nums shrink-0">
                  {cat.sizeGB.toFixed(2)} GB
                </span>
              </div>
              <p className="mt-1 text-xs text-[#8B95A5]">{cat.description}</p>

              <div className="mt-3 space-y-2 border-t border-white/[0.06] pt-3">
                {cat.folders.map((folder) => (
                  <div
                    key={folder.id}
                    className="flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[#E2E8F0] truncate">
                        {folder.name}
                        {folder.capHit ? ' (capped at 8,000 files)' : ''}
                      </div>
                      <div className="font-mono text-[11px] text-[#788395] truncate">
                        {folder.path}
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="font-mono text-[#CBD5E1] tabular-nums">
                        {folder.sizeGB.toFixed(2)} GB
                      </span>
                      {folder.cleanable &&
                        (folder.cleaned ? (
                          <span className="inline-flex items-center gap-1 text-[#34D399]">
                            <Check className="h-3.5 w-3.5" />
                            Clean
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onCleanDiskFolder(cat.id, folder.id)}
                            className="cursor-pointer rounded-md border border-[#7DD3FC]/35 bg-[#7DD3FC]/10 px-2.5 py-1 text-[11px] font-semibold text-[#7DD3FC] whitespace-nowrap transition-colors hover:bg-[#7DD3FC]/20"
                          >
                            Clean
                          </button>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Large File Hunter (50 MB+) */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#161920] p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">
              Large File Hunter (50 MB+)
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
              Scans your user Downloads, Videos, Desktop, and Documents folders
              for files over 50 MB. Removed files are sent to the Windows
              Recycle Bin via{' '}
              <span className="font-mono text-[#CBD5E1]">shell.trashItem</span>.
            </p>
          </div>

          <button
            type="button"
            disabled={largeFilesScanning}
            onClick={onScanLargeFiles}
            className="cursor-pointer inline-flex items-center gap-2 rounded-lg bg-[#7DD3FC] px-4 py-2 text-xs font-semibold text-[#0B1120] whitespace-nowrap transition-colors hover:bg-[#BAE6FD] disabled:opacity-50"
          >
            {largeFilesScanning ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Scanning Folders...
              </>
            ) : (
              <>
                <Search className="h-3.5 w-3.5" />
                Scan Large Files
              </>
            )}
          </button>
        </div>

        <div className="mt-5 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#12151C]">
          {largeFiles.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-[#8B95A5]">
              Click <strong className="text-white">Scan Large Files</strong> to
              inspect your user folders for files over 50 MB.
            </div>
          ) : (
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#788395]">
                <tr>
                  <th className="px-4 py-3 font-medium">File Name</th>
                  <th className="px-4 py-3 font-medium">Folder</th>
                  <th className="px-4 py-3 font-medium">Modified</th>
                  <th className="px-4 py-3 font-medium text-right">Size</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {largeFiles.map((file) => (
                  <tr
                    key={file.id}
                    className="transition-colors hover:bg-white/[0.02]"
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium text-white max-w-[280px] truncate">
                        {file.name}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#788395] max-w-[300px] truncate">
                        {file.path}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[#CBD5E1] whitespace-nowrap">
                      {file.folderLabel}
                    </td>
                    <td className="px-4 py-3 font-mono text-[#94A3B8] whitespace-nowrap tabular-nums">
                      {file.modifiedAt}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-[#FBBF24] whitespace-nowrap tabular-nums">
                      {formatStorageMB(file.sizeMB)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onRevealLargeFile(file)}
                          className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/12 bg-[#1B202A] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] transition-colors hover:bg-[#252B39] hover:text-white"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          Locate
                        </button>
                        <button
                          type="button"
                          onClick={() => onTrashLargeFile(file)}
                          className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-[#F87171]/35 bg-[#F87171]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#FCA5A5] transition-colors hover:bg-[#F87171]/20"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Recycle Bin
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
