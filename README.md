# Universal File Type Converter

A secure full-stack web application for converting common document and image formats. It includes authentication, drag-and-drop uploads, live status feedback, conversion history, protected downloads, upload limits, and automatic deletion of temporary files.

## Supported Conversions

| Source | Targets | Notes |
| --- | --- | --- |
| JPG / JPEG | PNG, PDF | Raster conversion uses Sharp. PDF output places the image on a PDF page. |
| PNG | JPG, PDF | JPG output uses quality 90. PDF output places the image on a PDF page. |
| TXT | PDF, DOCX | Text is wrapped into a readable PDF or Word document. |
| DOCX | TXT, PDF | Extracts readable text from the DOCX body. Complex styling is not preserved. |
| PDF | TXT, DOCX | Extracts selectable PDF text. Scanned PDFs need OCR, which is listed as a future extension. |

## Libraries Used

- `sharp` for JPG, JPEG, and PNG conversion.
- `pdf-lib` for creating PDF files from text and images.
- `pdfjs-dist` for extracting text from PDF files.
- `docx` for generating DOCX files.
- Node.js `http`, `fs`, `crypto`, and `path` modules for the backend server, storage, authentication, and file cleanup.

## Requirements

- Node.js 20 or newer.
- npm 10 or newer.

## Local Setup

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`.

Use a regular browser such as Chrome, Edge, or Firefox when testing file downloads. Some embedded preview browsers do not support saving downloaded files.

On Windows PowerShell, use this instead of `cp`:

```powershell
Copy-Item .env.example .env
npm install
npm run dev
```

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Local server port. |
| `MAX_UPLOAD_MB` | `15` | Strict server-side upload size limit. |
| `FILE_TTL_MINUTES` | `30` | How long uploaded and converted files remain before deletion. |
| `TOKEN_TTL_HOURS` | `8` | Login token lifetime. |

## Security Model

- Uploaded files are stored in `storage/uploads`, and converted files are stored in `storage/converted`.
- Storage folders are not served as public static folders.
- Downloads require authentication and ownership of the conversion record.
- Direct download links are authorized with an HTTP-only same-site cookie.
- User passwords are hashed with PBKDF2 and unique salts.
- Login tokens are HMAC-signed and expire automatically.
- File names used on disk are random UUIDs, not user-provided names.
- The backend enforces the upload size limit even if the frontend is bypassed.
- A cleanup job runs at startup and every five minutes, deleting uploaded and converted files older than `FILE_TTL_MINUTES`.
- `storage/*` is ignored by Git so private uploaded files and generated files are not committed.

## Project Structure

```text
frontend/
  index.html      Drag-and-drop UI, auth form, converter, history dashboard
  styles.css      Responsive application styling
  app.js          Browser-side API, upload progress, downloads
server/
  server.js       HTTP routes, static serving, auth-protected APIs
  conversions.js  Format validation and conversion engine
  auth.js         Password hashing and signed token handling
  store.js        Local JSON persistence for users and history
  multipart.js    Upload parser with size protection
  cleanup.js      Timed deletion of temporary files
storage/
  uploads/        Private uploaded files
  converted/      Private converted files
  data/           Local users and conversion history
```

## Requirement Checklist

| Requirement | Status |
| --- | --- |
| Responsive drag-and-drop frontend | Complete |
| Real-time status updates | Complete: Uploading -> Processing -> Ready |
| Document and image conversions | Complete for the matrix above |
| Server-side file size limits | Complete |
| Secure temporary storage | Complete |
| Automatic deletion after 30 minutes | Complete |
| Email/password authentication | Complete |
| Personalized conversion history | Complete |
| Graceful unsupported-type errors | Complete |
| README with setup and formats | Complete |

## Deployment

This project can be hosted on Node-friendly platforms such as Render, Railway, Fly.io, or a VPS.

Recommended deployment settings:

- Run command: `npm start`
- Node version: `20+`
- Persistent disk: mount the `storage` directory if you want user accounts and history to survive redeploys.
- Environment variables: configure `PORT`, `MAX_UPLOAD_MB`, `FILE_TTL_MINUTES`, and `TOKEN_TTL_HOURS` as needed.

For production, use HTTPS and a managed database instead of the local JSON store.

## Future Extensions

- Bulk conversion with ZIP download.
- OCR for scanned PDFs and flattened images.
- WebAssembly-powered offline image conversion.
- Admin analytics for conversion volume and failed conversion types.
