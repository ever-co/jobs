# Plan — The Jobs API

| Field | Value |
| --- | --- |
| Spec ID | 1764 |
| Slug | thejobsapi-source |
| Status | Implemented |
| Date | 2026-12-30 |

1. Add a job-board source and register it in the API, CLI, MCP, aliases, merge defaults and manifest.
2. Fetch only the public feed with the shared HTTP client. Limit the loop to five pages. Stop at the requested count or end of feed and report incomplete reads.
3. Validate each card with Zod. Use existing salary, job type and timestamp helpers. Test using local fixtures and verify a live search.
4. Run source and discovery tests, documentation checks, TypeScript and workspace builds.
