# CorePulse Smart Performance

CorePulse Smart Performance lives in [`CorePulse/`](CorePulse/).

## Run Locally (Browser Preview)

```bash
cd CorePulse
npm install
npm run dev
```

## Note for Testers — Compile the Windows Installer & Portable `.exe`

Prerequisites on Windows 10/11 (x64): **Node.js LTS** and **PowerShell**.

```powershell
cd CorePulse
npm install
npm run build:exe
```

This script generates Windows icon assets, builds the production React bundle, and packages both executables into `CorePulse\release\`:

- **Installer (NSIS):** `CorePulse Smart Performance Setup 1.0.0.exe` (creates Desktop & Start Menu shortcuts; requests Administrator on launch)
- **Portable `.exe`:** `CorePulse-Smart-Performance-Portable.exe` (single file, no installation required; requests Administrator on launch)

### Optional: Build the Microsoft Store Package (`.appx`)

```powershell
cd CorePulse
npm run build:msix
```

Outputs an `asInvoker` `.appx` package under `CorePulse\release\`. Store submission steps are in [`CorePulse/MICROSOFT_STORE_CHECKLIST.md`](CorePulse/MICROSOFT_STORE_CHECKLIST.md).

### Unit Tests

```powershell
cd CorePulse
npm test
```

> **Note:** Local test builds are unsigned, so Windows SmartScreen may show an "Unknown publisher" warning. Select **More info → Run anyway** only for executables you compiled yourself.
