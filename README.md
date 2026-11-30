# Smart Fleet & Store Transportation Management System

A full-stack fleet logistics and inter-store transportation platform built with **React (Vite)**, **Node.js / Express**, **MongoDB**, **Leaflet**, and **Socket.IO**. It connects central dispatch administrators (**Admin Web**) with branch managers (**Store Web**) to manage booking approvals, route planning, smart vehicle allocation, loading-slot schedules, live GPS tracking, and delivery confirmation.

---

## Project Structure

```text
-Smart-Fleet-and-Store-Transportation-Management-System/
├── backend/                # Node.js + Express REST API, Socket.IO & MongoDB (Mongoose)
│   └── src/
│       ├── config/
│       ├── middleware/
│       ├── modules/        # audit, auth, bookings, confirmation, dashboard, items,
│       │                   # notifications, reports, schedule, stores, tracking,
│       │                   # trips, users, vehicles
│       └── routes/
├── admin-web frontend/     # Admin Operations & Dispatch Dashboard (React + Vite)
└── store-web frontend/     # Store Manager Portal (React + Vite)
```

---

## Core Modules & Features

### Admin Web (`admin-web frontend`)
- **Operations & Dispatch:** Bookings management & approval, Unified Trip Planner (multi-stop routes, drafts, dispatch date/time locking, quick time presets), Smart Vehicle Allocation (capacity scoring, ±2-hour vehicle conflict detection, manual override), Trip History (status transitions, scheduled trip cancellation with booking release), Schedules & Timelines, and Live Map.
- **Master Data & Analytics:** Vehicles & Vehicle Dashboard, Stores & Stores Dashboard, Items & Items Dashboard, Users & RBAC, Reports, Audit Log, and Real-Time Notifications.

### Store Web (`store-web frontend`)
- **Bookings & Operations:** Store Dashboard, Create & Track Bookings, Store Schedule & Loading Slots, Inbound Shipments & Trip Progress (store-scoped view with Leaflet live map), Goods Confirmation, and Click-to-Navigate Notifications.

### Backend (`backend`)
- Modular REST API with JWT authentication and Role-Based Access Control (RBAC).
- Atomic Trip ID (`TR-xxxx`) generation, double-booking prevention, ±2-hour vehicle schedule conflict guard, store operating-hours & loading-slot capacity checks, and live store notifications.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React, Vite, React Router, Tailwind CSS, Lucide Icons, Leaflet |
| **Backend** | Node.js, Express.js, Mongoose, Socket.IO, JWT |
| **Database** | MongoDB / MongoDB Atlas |

---

## Prerequisites

- **Node.js** v18+ (recommended v20 or v22)
- **npm** v9+
- **MongoDB** (local instance or MongoDB Atlas cluster)

---

## Environment Setup

Copy each `.env.example` file into a `.env` file in its respective folder. **Never commit `.env` files to Git.**

### 1. Backend (`backend/.env`)
```env
NODE_ENV=development
PORT=5000

# MongoDB Connection String
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/smart_fleet_dev?retryWrites=true&w=majority

# Security & Authentication
JWT_SECRET=your_jwt_secret_here
JWT_EXPIRES_IN=1d

# Allowed Frontend Origin(s)
CORS_ORIGIN=http://localhost:5173
```

### 2. Admin Web (`admin-web frontend/.env`)
```env
VITE_API_URL=http://localhost:5000/api
VITE_API_BASE_URL=http://localhost:5000/api
VITE_SOCKET_URL=http://localhost:5000

# false = real backend API | true = local mock data
VITE_USE_MOCK=false
```

### 3. Store Web (`store-web frontend/.env`)
```env
VITE_API_URL=http://localhost:5000/api
VITE_API_BASE_URL=http://localhost:5000/api
VITE_SOCKET_URL=http://localhost:5000

# false = real backend API | true = local mock data
VITE_USE_MOCK=false
```

> **Note:** After changing any `.env` file, stop (`Ctrl + C`) and restart that server so the new values take effect.

---

## Running the Project Locally

Open **3 separate terminals** from the repository root:

### Terminal 1 — Backend API (`http://localhost:5000`)
```bash
cd backend
npm install
npm run dev
```

### Terminal 2 — Admin Web (`http://localhost:5173`)
```bash
cd "admin-web frontend"
npm install
npm run dev
```

### Terminal 3 — Store Web (`http://localhost:5174`)
```bash
cd "store-web frontend"
npm install
npm run dev
```

*(Because the frontend folders contain spaces in their names, keep the quotes around `"admin-web frontend"` and `"store-web frontend"`.)*

---

## Troubleshooting

| Issue | Fix |
| :--- | :--- |
| Pages show dummy/sample data | Confirm `VITE_USE_MOCK=false` in `.env` and restart Vite. |
| Frontend cannot reach API / CORS error | Verify backend is running on port `5000` and `CORS_ORIGIN` matches your Vite port. |
| MongoDB connection error | Check `MONGODB_URI` in `backend/.env` and ensure your IP is whitelisted in MongoDB Atlas. |