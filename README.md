# Backend MusiKu (Vercel Serverless)

Backend untuk menyembunyikan API key YouTube dan menyediakan cache & rate limit sesuai PRD.

## Setup & Deploy ke Vercel

1. Buat project baru di Vercel atau push folder ini ke GitHub.
2. Tambahkan **Environment Variable** di Vercel:
   - `YOUTUBE_API_KEY`: API key dari Google Cloud Console (YouTube Data API v3).
3. Deploy! URL Vercel kamu akan seperti `https://musicku-api.vercel.app`.
4. Update `lib/constants.dart` di Flutter dengan URL Vercel tersebut.

## Endpoint

- `GET /api/home` - 5 baris konten beranda (cache 1 jam)
- `GET /api/search?q={query}` - Pencarian musik (cache 10 menit)
- `GET /api/health` - Health check

## Mengapa Backend Dibutuhkan?

Sesuai PRD Section 8 & 9:
- **API key tidak boleh ada di APK** (mencegah pencurian kuota).
- **Cache di backend** menghemat kuota YouTube Data API (10.000 unit/hari).
- **Rate limiting** melindungi dari penyalahgunaan.
