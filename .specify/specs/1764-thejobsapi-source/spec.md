# Spec 1764 — The Jobs API

| Field | Value |
| --- | --- |
| Spec ID | 1764 |
| Slug | thejobsapi-source |
| Status | Implemented |
| Date | 2026-12-30 |

People testing an employer search need to see source links, original dates and pay intervals without setting up credentials. Add a US job-board plugin using the free daily feed from The [Jobs API](https://thejobsapi.com/). The feed covers up to 500 listings and is unsuitable for exhaustive searches.

Use the standard IScraper contract. Request 100 jobs at a time using the opaque continuation cursor. Match title and employer words, city, state, remote, type and age locally. Count unique matches before offset and result limits. Keep every listed location, employer URL and employer-reported pay. Preserve missing dates. Do not send search terms, call paid endpoints or fetch additional detail pages.

Tests exercise filtered pagination, duplicate IDs, missing pay and dates, employer pay intervals, remote roles, multiple locations, erroneous continuations, partial responses and discovery.
