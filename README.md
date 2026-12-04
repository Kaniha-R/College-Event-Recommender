# CampusPulse AI — Static (Netlify) Edition

The CampusPulse AI college-event recommender, converted from Flask/Jinja/MySQL into a
**100% static website** (HTML5 + CSS3 + vanilla JavaScript + Bootstrap 5). All data lives in the
browser's **LocalStorage**. No Python, Node, PHP, SQL, Firebase or API keys are needed.

```
campuspulse-netlify/
├── index.html          ← app shell (navbar, modals, footer)
├── styles.css          ← original CampusPulse styles + small additions
├── app.js              ← router, pages, forms, all portal logic
├── js/
│   ├── store.js        ← LocalStorage "database" + demo-data seeding
│   └── recommender.js  ← TF-IDF + cosine-similarity recommendation engine
├── assets/
│   ├── images/poster.webp   ← your original event poster
│   └── vendor/              ← Bootstrap 5.3.3 CSS/JS (bundled, works offline)
├── _redirects          ← Netlify: any path falls back to index.html (no 404 on refresh)
└── netlify.toml        ← Netlify publish + basic headers
```

---

## 1. Deploy with Netlify Drop (no install, ~1 minute)

1. Go to **https://app.netlify.com/drop** (sign in or create a free account).
2. **Drag the whole `campuspulse-netlify` folder** (the folder itself, with `index.html` directly inside it)
   onto the Drop zone. If you have the ZIP, unzip it first and drag the extracted folder.
3. Netlify gives you a live `https://something.netlify.app` URL. Open it — done.
4. Optional: *Site configuration → Change site name* for a nicer URL.

To update later: open the site → **Deploys** → drag the updated folder onto the deploy area.

Run locally without Netlify: just double-click `index.html`, or run `python3 -m http.server` in the folder.

---

## 2. Demo logins (created automatically on first visit)

| Portal | Login | Password |
|---|---|---|
| **Student** | `student@campuspulse.demo` | `student123` |
| Student (2nd) | `priya@campuspulse.demo` | `student123` |
| **Institution** | `institution@campuspulse.demo` | `inst123` |
| Institution (2nd) | `events@nitc-demo.edu` | `inst123` |
| **Admin** (name, not email) | `System Admin` | `admin123` |

Each login page also has a **"Fill demo credentials"** button. Footer link **"Reset demo data"** restores the originals.

---

## 3. Important: LocalStorage limitations

LocalStorage is storage **inside one browser on one device**. That means:

- **Not shared.** A student who registers on their phone will *not* appear to an institution or admin using another
  device or even another browser. Each browser has its own private copy of users, events and registrations.
- **Everyone starts with the same demo data**, and then diverges: events you create exist only in your browser.
- **Cleared when site data is cleared** (clearing cookies/site data, private/incognito windows closing, some browsers'
  automatic cleanup). Export is not built in, so treat it as demo/prototype data.
- **Per-origin.** `localhost`, `yoursite.netlify.app` and a custom domain each have separate data.
- **~5 MB limit.** Uploaded posters are auto-resized/compressed (≤900 px JPEG) to stay small; if storage fills up the app
  shows an error instead of failing silently.
- **Not secure.** Passwords are only lightly hashed and anyone with access to the browser can read the data
  (DevTools → Application → Local Storage). Do not enter real passwords or personal data.

If you need real multi-user data (students and institutions on different devices), you will need a hosted backend/database;
that was intentionally out of scope for this static version.

---

## 4. What was converted

Your ZIP contained 8 Jinja templates (`base`, `login`, `register`, `dashboard`, `institute_dashboard`, `create_event`,
`profile`, `admin_panel`), `style.css` and one uploaded poster. **It did not include the Flask `app.py` or the SQL schema**,
so the server logic was reconstructed from what the templates reveal (routes, form fields, statuses, tables, roles). Things
I had to define myself because they were not in the ZIP: the list of interest options, the category list (taken from the
create-event form), demo accounts/sample events, and the exact recommendation weighting.

| Original (Flask/MySQL) | Static version |
|---|---|
| Jinja templates + `url_for` | Hash-routed pages rendered by `app.js` (`#/dashboard`, `#/admin` …) |
| MySQL `users`, `events`, registrations | LocalStorage keys `cp_users`, `cp_events`, `cp_registrations`, `cp_session` |
| Flask sessions | `cp_session` key in LocalStorage |
| `flash()` messages | Bootstrap dismissible alerts |
| File upload to `static/uploads` | Poster resized in-browser and stored as a data-URL |
| Server-side TF-IDF recommender | `js/recommender.js` (TF-IDF + cosine similarity) |

Hash routing means refreshing any page, or opening a deep link, never gives a 404 on Netlify.

### Features
- **Student:** register/login, dashboard, search + category filter + sort, AI recommendations with match %,
  enrollment form (roll no., phone, team, notes), view/cancel enrollments, edit profile and interests.
- **Institution:** register/login, dashboard KPIs, create / edit / delete events (poster, capacity, dates, link),
  change status inline (Draft / Published / Completed / Cancelled), registration list with per-event filter and counts.
- **Admin:** login, stats, manage all events (edit, status, delete), remove students/institutions (cascading),
  view/remove enrollments, live table search.
- **Validation:** email format, password length, unique emails, duplicate enrollment and duplicate roll-number blocking,
  capacity limits, date ordering, URL checks, image type/size, role-based route guards, empty states everywhere.

### AI recommendation algorithm
Each event becomes a weighted text document (tags ×3, title ×2, category ×2, description ×1). A student's interests are
expanded with related vocabulary (e.g. *AI/ML* → machine learning, python, neural…). If a student has no interests, their
past enrollments are used instead. Both are turned into **TF-IDF vectors** and ranked by **cosine similarity**; the score
is scaled to a 0–99 % match and weak matches (< 10 %) are hidden. Already-enrolled and full events are excluded.
It runs entirely in the browser — no API, no key, no cost.

---

## 5. Pre-deployment test checklist

Use a fresh browser profile or click **Reset demo data** first.

**General**
- [ ] Site opens; refresh on every page (`#/dashboard`, `#/admin` …) does not break
- [ ] Layout works at desktop, tablet and ~375 px mobile widths; no sideways scrolling
- [ ] Opening `#/admin` while logged out redirects to login with a message
- [ ] Logout works and returns to the login page; unknown URL hash shows a friendly "not found"

**Student**
- [ ] Register a new student (duplicate email is rejected; password < 6 chars rejected)
- [ ] Login with demo student; wrong password shows an error; using the wrong portal tab shows a hint
- [ ] "Recommended For You" shows events with match %; changing interests in Profile changes the results
- [ ] Search (try `cyber`), category buttons, sort dropdown, "Clear filters"
- [ ] Enroll: empty/invalid roll no. or phone blocked; success shows "Enrolled ✓"; same event cannot be enrolled twice
- [ ] Profile → enrollment appears; Cancel enrollment works; edit profile saves and survives refresh

**Institution**
- [ ] Register institution; login with demo institution
- [ ] Create event (try: short description, end date before start, bad URL — all rejected), with and without poster
- [ ] Edit event, remove poster, change capacity (cannot go below current registrations)
- [ ] Change status from the table dropdown; Draft/Completed/Cancelled events disappear from the student list
- [ ] "Registrations" button/filter shows enrolled students and counts; Delete event asks for confirmation
- [ ] Cannot open another institution's event edit page

**Admin**
- [ ] Login with `System Admin` / `admin123`; stat cards show correct totals
- [ ] Search boxes filter events/users/enrollments; edit/delete any event; change status
- [ ] Remove a student (their enrollments vanish) and an institution (its events vanish); cannot remove yourself
- [ ] Remove an individual enrollment

**Persistence**
- [ ] Refresh and close/reopen the tab: accounts, events, enrollments and the login session remain
- [ ] "Reset demo data" in the footer restores the original data
