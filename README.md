# AetherStay Cloud — Smart Hotel Reservation System

**Course:** CSA1502 – Cloud Computing and Big Data Analytics For Web Based Applications  
**Deployment:** **Vercel** (React Frontend) + **Render** (Cloud Gateway API) + **Supabase** (PostgreSQL + Email OTP Auth) + **MongoDB Atlas** (Room Inventory)

---

## Multi-Zone Dataset (9 Properties • 27 Rooms)

Canonical JSON dataset: [`mongodb/dataset.json`](mongodb/dataset.json)

| Hotel ID | Property Name | Stay Category | Zone | City & Area |
| --- | --- | --- | --- | --- |
| `HTL-CHN-01` | AetherStay Shoreline ECR & OMR | Hotel | South Zone | Chennai — ECR & Neelankarai |
| `INN-CHN-02` | Marina Breeze Bay Inn | Inn | South Zone | Chennai — OMR Thoraipakkam |
| `HTL-BLR-01` | AetherStay Crest Indiranagar | Hotel | Central & East | Bengaluru — Indiranagar |
| `INN-BLR-02` | Whitefield Courtyard Tech Inn | Inn | Central & East | Bengaluru — Whitefield |
| `HTL-GOA-02` | AetherStay Azure Shores Candolim | Hotel | North Goa | Candolim, Goa — Candolim Beachfront |
| `HER-GOA-03` | Casa Veranda Portuguese Heritage | Heritage Hotel | North Goa | Assagao, Goa — Assagao Heritage Village |
| `HTL-MUM-03` | AetherStay Harborview Marine Drive | Hotel | Western Coast | Mumbai — Marine Drive & Churchgate |
| `HER-MYS-04` | Lalitha Palace Courtyard Heritage | Heritage Hotel | Heritage & Hills | Mysuru — Lalitha Mahal Heritage |
| `INN-OTY-05` | Nilgiri Mist Tea Estate Inn | Inn | Heritage & Hills | Ooty — Botanical Gardens Road |

---

## Production Cloud Deployment (Render + Vercel)

### 1. Supabase (Database & Email OTP Auth)
1. Run [`supabase/schema.sql`](supabase/schema.sql) in the **Supabase SQL Editor**.
2. In **Authentication → Providers → Email**, enable **Confirm email**.
3. In **Authentication → Email Templates** (**Confirm signup** and **Magic Link**), include `{{ .Token }}` so Supabase emails a 6-digit OTP code.

### 2. MongoDB Atlas (Room Inventory)
1. Set `MONGODB_URI` and `SUPABASE_*` in `.env` and run:
   ```bash
   npm run seed:mongo
   ```

### 3. Render (Cloud Gateway API)
- Uses [`render.yaml`](render.yaml) (`buildCommand: npm install`, `startCommand: npm start`, `healthCheckPath: /api/health`).
- Configure environment variables on Render:
  - `NODE_ENV=production`
  - `DATA_STORE_MODE=cloud`
  - `FRONTEND_URL=https://<your-vercel-app>.vercel.app`
  - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
  - `MONGODB_URI`, `MONGODB_DB_NAME=smart_hotel_cloud`

### 4. Vercel (React Frontend)
- Uses [`vercel.json`](vercel.json) with React Router SPA rewrites.
- Configure environment variables on Vercel:
  - `VITE_API_BASE_URL=https://<your-render-gateway>.onrender.com`
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`

---

## Local Development & Verification

For local dev without cloud keys, set `DATA_STORE_MODE=auto` in `.env` (or omit `.env` completely) and run:

```bash
npm install
npm run dev
npm test
npm run build
```
