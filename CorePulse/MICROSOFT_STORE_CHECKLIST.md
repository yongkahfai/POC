# Microsoft Store Publishing Checklist — CorePulse Smart Performance

Follow these steps on your Windows PC to package and submit **CorePulse Smart Performance** to the Microsoft Store for free usage:

## 1. Reserve Your App Name in Microsoft Partner Center
1. Sign in to [Microsoft Partner Center](https://partner.microsoft.com/dashboard) with a Windows developer account.
2. Create a new app and reserve your chosen product name (e.g., `CorePulse Smart Performance`).
3. Open **Product management → Product identity** and copy these three values:
   - `Package/Identity/Name`
   - `Package/Identity/Publisher` (starts with `CN=...`)
   - `Package/Properties/PublisherDisplayName`

## 2. Update `electron-builder.yml`
Paste those three exact values under the `appx:` section in `electron-builder.yml`:
```yaml
appx:
  identityName: YOUR_IDENTITY_NAME
  publisher: CN=YOUR_PUBLISHER_GUID
  publisherDisplayName: YOUR_DISPLAY_NAME
```

## 3. Build the Microsoft Store Package (`.appx`)
Open PowerShell in the `CorePulse/` directory (this folder) and run:
```powershell
npm run build:msix
```
This script automatically generates `build/icon.ico` and all required Microsoft Store PNG tile sizes (`build/appx/*.png`), compiles the React bundle, and outputs the `.appx` package in the `release/` folder. (Microsoft automatically signs the package when you upload it to Partner Center—no paid code-signing certificate is required.)

## 4. Host Your Privacy Policy URL
Upload `CorePulse/docs/privacy-policy.html` to GitHub Pages (or any public HTTPS URL) and paste that link into the **Properties → Privacy policy URL** field in Partner Center.

## 5. Reviewer Notes for Microsoft Store Certification
In Partner Center's **Notes for certification** box, include a brief explanation:
> *CorePulse Smart Performance is a free local Windows PC maintenance utility. All diagnostic scans, temp/cache cleanups, Recycle Bin emptying, DNS cache flushes, and user startup toggles are strictly user-initiated and run 100% locally with zero network telemetry. `runFullTrust` is required to read local Windows performance counters, inspect temporary directories, and run user-approved maintenance actions.*
