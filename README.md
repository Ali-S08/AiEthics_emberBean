# Ember & Bean Cafe

A cafe ordering system built with plain HTML, CSS and JavaScript in a single file. No backend and no build step.

## Features
**Customers**
- Menu with search, price slider, sorting and combinable filters (diet, category, quick bites)
- Mood-based recommendations
- Cart with quantity controls, 5% tax and live total
- Dine-in, takeaway or pickup with 10-minute slots and per-slot capacity limits
- Order tracking with a progress bar and estimated ready time
- Reviews and ratings after an order is completed (edit and delete your own)
- Today and next 7 days events with live status

**Admin** (demo password: `admin123`)
- Kanban order board (Received, Preparing, Ready, Completed)
- Revenue dashboard: daily, weekly and monthly totals, best sellers, revenue by category, profit estimate
- CSV export of orders
- Menu, event and review management (reply, hide)
- Wait-time and slot-capacity settings

## Run it
Open `index.html` in a browser. To host it, enable GitHub Pages on the repo (Settings, Pages, deploy from the main branch).

## How it works
All data lives in one JavaScript `state` object. A user action calls a function, which updates `state` and then re-renders the affected part of the page. Customer tracking and the admin board read the same `state.orders`.

Wait time = active orders x average prep time (configurable).

## Known limitations
- Data is in memory only, so a refresh resets orders and changes.
- The admin password is in the client-side code. This is for demo use only.
- Edit and delete use browser dialogs, and CSV export downloads a file, so it works best when opened locally.

## Next steps
Rebuild the logic as a Python backend (REST API, PostgreSQL, real admin authentication, Docker) and keep this page as the frontend.
