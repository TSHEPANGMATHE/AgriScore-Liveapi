# AgriScore (demo)

Static HTML5 / CSS3 / vanilla JavaScript prototype. No build step, no libraries.
Open `index.html` in a browser (or run `python3 -m http.server` in this folder).
Fonts load from Google Fonts when online; the site works with fallback fonts offline.

## Weather and the score
The weather part of the score (100 of 850 points) is now a blend, calculated in `weather.js`:
- **40%** the farm profile indicator (`weatherRisk` in `data.js`, a fictional demo value),
- **45%** a **5-month rainfall record**: rain over the last ~150 days compared with the average for the same dates in the previous 5 years, plus a dry last month and days at 35°C+. Source: [Open-Meteo](https://open-meteo.com) historical weather API (free, no key, CC BY 4.0 attribution, non-commercial use),
- **15%** the **live 5-day outlook** from OpenWeatherMap (rain, heat, frost).
If one source is unavailable the others are used; if all fail, the profile indicator alone is used. The blended value replaces `weatherRisk` at run time (the original is kept as `baseWeatherRisk`), so every page and the Lender Portal use it. The Weather Risk page shows the monthly rainfall bars and the exact weights. Weights and window lengths are in `CLIMATE_CONFIG` (`weather.js`); set `enabled:false` to go back to the fixed profile value.
Because the score now depends on real weather, the example scores in this README (about 773 / 467 / 280) will move by a few points, and a severe drought could push a borderline farmer (e.g. Thabo) across a category line. Results are cached (24 h for rainfall history, 30 min for the live outlook).

## Live weather (OpenWeatherMap)
The **Weather Risk** page loads live conditions and a 5-day outlook from OpenWeatherMap's free plan using each farm's `lat`/`lng` (`weather.js`). Farmers who signed up with a town and/or province are located automatically: the town is looked up with OpenWeatherMap geocoding (South Africa); if only a province is typed, or the town is not found, the province's central point is used and the page says the location is approximate.
- **Recommended:** deploy `worker/weather-proxy.js` (Cloudflare Worker), store your key as the secret `OWM_KEY`, set `ALLOWED_ORIGIN`, and put the worker URL in `WEATHER_CONFIG.proxyUrl`. The key never appears in the page.
- **Quick test only:** put the key in `WEATHER_CONFIG.apiKey`. OpenWeatherMap keys cannot be restricted to a domain, so anyone can read and reuse it from a public site. Never commit a real key; regenerate any key that has been shared. New keys can take a couple of hours to activate.
The 5-month rainfall record needs no key. Without an OpenWeatherMap key the score uses the rainfall record and the profile indicator. New weather labels are English only; other languages fall back to English.

## Files
| File | Purpose |
|---|---|
| `index.html` | Sign in, single-page signup, consent screen, farmer portal shell, lender portal container |
| `portal.css` | Styles for the signup page and the Lender Portal (farmer styles are inline in `index.html`) |
| `weather.js` | Live weather (OpenWeatherMap), 5-month rainfall record (Open-Meteo) and the blended weather risk used in the score |
| `worker/weather-proxy.js` | Optional Cloudflare Worker that keeps the API key off the page |
| `data.js` | Fictional demo farmers and records (Lerato, Thabo, Nomsa) |
| `translations.js` | English, isiZulu, Sepedi, Setswana text for the original app |
| `i18n-extra.js` | Four-language text for signup, Lender Portal and fixes (zu/nso/tn need native review) |
| `store.js` | Accounts, sessions, loan applications (browser `localStorage`) |
| `auth.js` | Sign in + one-click demos |
| `app.js` | Farmer portal, language handling, routing |
| `records.js` | "Upload records" page for registered farmers: CSV upload + manual entry, validation |
| `signup.js` | Single-page signup form: validation, consent, role |
| `lender.js` | Lender Portal: overview, farmers, assessments, applications, reports, settings |

Load order matters (see the `<script>` tags at the end of `index.html`).

## Roles
- **Farmer Portal** (`#dashboard`, ...) and **Lender Portal** (`#l-overview`, ...) are separate screens
  with their own navigation. The session role decides which one opens.
- Demo logins: `lerato@demo.agr`, `thabo@demo.agr`, `nomsa@demo.agr` / `farmer123`;
  `lender@demo.agr` / `lender123`; or the one-click "Try as Farmer / Lender" buttons.
- Sign up at `index.html#signup` (farmer or lender).

## Uploading records (new farmers)
After signing up, a farmer lands on **Upload records** (`#records`). Three record types can be added by CSV
(use the "Download CSV template" button) or by hand: mobile money, cooperative repayments, harvests.
Files must be `.csv`, max 1 MB / 500 rows. Comma or semicolon separated, dates as `YYYY-MM-DD`, not in the
future. A file is **all-or-nothing**: if any row is invalid nothing is imported and the bad rows are listed.
Uploaded records feed the same scoring as the demo data, so the score, category and loan eligibility update
immediately. They are stored in the browser, are **self-reported and unverified**, and lenders see them flagged.
Demo farmers have fixed fictional records and cannot upload.

## Consent
Signup records two separate choices (neither pre-ticked): agreement to the privacy information (required)
and, for farmers, optional sharing with lenders. Lenders only see registered farmers who ticked sharing.

## Important limits
Demo only. Accounts, a salted SHA-256 password hash, consent and application decisions are stored in this
browser's `localStorage`. There is no server, so this is **not real authentication or security**, and
nothing syncs between browsers. All farmer records and sample applications are fictional.
