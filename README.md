# Greek Trade Fairs Scanner (Live Dashboard)

Dashboard + backend scraper that updates from web sources without Perplexity.

## Sources

- https://www.exposgreece.gr/index.php/ektheseis-ellada.html
- https://metropolitanexpo.gr/events
- https://sokee.gr/imerologio-ektheseon
- https://www.exposgreece.gr/index.php/synedria-ellada.html

## Run

```bash
npm install
npm start
```

Open: http://localhost:3000

## API

- `GET /api/dashboard-data` (cache-aware)
- `GET /api/dashboard-data?refresh=1` (force live scrape)
- `POST /api/dashboard-data/refresh` (force live scrape)
- `GET /api/health`

## Notes

- The scraper is heuristic-based because event page structures vary.
- Missing/unclear values are returned as `unknown` or `null`.
- Cache TTL defaults to 15 minutes (`CACHE_TTL_MS`).
