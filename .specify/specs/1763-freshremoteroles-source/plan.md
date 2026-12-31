# Implementation plan

| Field | Value |
| --- | --- |
| Spec ID | 1763 |
| Slug | freshremoteroles-source |
| Status | Implemented |
| Date | 2026-12-30 |

1. Register the Nest source through the models, plugin registry, CLI, MCP, aliases, category defaults and manifest.
2. Use the shared client with a 2.1 second minimum start interval. Verify the next path and snapshot token before following a link. Stop on errors.
3. Map validated cards to JobPostDto. Keep the supplied location label and use board publication time for age.
4. Test with mocked pages and a bounded public read. Verify registry discovery and run the repository checks.
