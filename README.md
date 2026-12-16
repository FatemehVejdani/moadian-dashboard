# Moadian Agent Dashboard | داشبورد ایجنت مودیان

**Moadian (سامانه مودیان) automation and invoice dashboard for Iranian businesses.** Fetches buy, sell and export invoices and tax notices (ابلاغیه) from the Iranian tax authority portal, stores them in SQLite, and shows them in a Persian (RTL) web dashboard with Excel export and Shayegan (شایگان) accounting sync.

دریافت خودکار صورتحساب‌های خرید و فروش از سامانه مودیان، ذخیره در پایگاه داده، داشبورد فارسی، خروجی اکسل و ارتباط با نرم‌افزار حسابداری شایگان.

Keywords: Moadian, سامانه مودیان, tax.gov.ir, صورتحساب الکترونیکی, e-invoice Iran, کارپوشه, ابلاغیه مالیاتی, Shayegan, شایگان, Playwright, captcha OCR, Node.js, SQLite, Express.

## Features | قابلیت‌ها

- **Invoices (صورتحساب‌ها)**: purchases, domestic sales, export sales; filters, line items, payments, change history, Excel export
- **Notices (ابلاغیه‌ها)**: notice list and full text, read/unread tracking
- **Runs (اجراها)**: agent run history, 18-step progress path, success statistics
- **Captcha collection**: store and label captchas for OCR training
- **Accounting summary (خلاصه حسابداری)** and sync with Shayegan accounting software
- Roles: admin and viewer

> Intended for use on your own account only. Complying with the portal's terms of use is the user's responsibility.

## Repository layout

| Folder | Description |
|---|---|
| `dashbord/` | Express + SQLite server and web UI (main component) |
| `movadian/extract/` | Data-fetching scripts (Playwright) |
| `movadian/login/` | Automated login, OTP handling and captcha OCR (Node + Python) |
| `portal-app/` | Small Django portal that serves the dashboard to viewers |

## Quick start (dashboard with demo data)

Requires **Node.js 22** (see `.nvmrc`).

```bash
cd dashbord
npm install
cp ../.env.example .env      # Windows: copy ..\.env.example .env
npm run seed                 # generate fake demo data
npm start
```

Open `http://127.0.0.1:3000` and sign in with the credentials from your `.env`.

The demo data is entirely fake (invoices, notices, runs, captchas). It is generated into `dashbord/data/` and `dashbord/dataset/`, which are git-ignored.

## Configuration (`.env`)

| Variable | Description |
|---|---|
| `ADMIN_USER` / `ADMIN_PASS` | Admin account (required) |
| `VIEWER_USER` / `VIEWER_PASS` | Viewer account |
| `PORT` | Listen port (default `3000`) |
| `HOST` | Listen address (default `127.0.0.1`; do not change without a reason) |
| `LOGIN_DIR` | Path to `movadian/login` |
| `OCR_BASE` | OCR server URL (default `http://127.0.0.1:8765`) |

Secrets are never committed: `.env` is git-ignored. Use strong passwords anywhere the dashboard is reachable from a network.

## Automated login and OCR (separate setup)

The automated login and the captcha OCR server (`movadian/login`) need Python and extra dependencies (including PyTorch and EasyOCR) and are not started by `npm start`. Until set up, the dashboard shows "OCR server: off"; everything else works with the demo data. A `requirements.txt` has not been added yet.

## Portal (`portal-app`)

A small Django app that signs in to the dashboard with the viewer account. Copy `portal-app/viewer.conf.example` to `portal-app/viewer.conf` and fill in the values (the real file is git-ignored).

## License

[PolyForm Internal Use 1.0.0](LICENSE): free to use and modify for your own internal purposes; redistribution and resale are not permitted.