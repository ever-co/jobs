# 1763 · FreshRemoteRoles

| Field | Value |
| --- | --- |
| Spec ID | 1763 |
| Slug | freshremoteroles-source |
| Status | Implemented |
| Date | 2026-12-30 |

[Issue #187](https://github.com/ever-co/jobs/issues/187) asks how a board that links to its own listings should fit the remote search interface. Provide a remote source that uses the public [job cards](https://freshremoteroles.com/developers/api). Preserve each card URL as jobUrl. The employer destination is absent from cards, so leave jobUrlDirect empty.

Consume at most five 100-card pages, in order, using the board's snapshot links. Apply word, location, type and age filters before counting the offset. Expose a partial result if the cap prevents completing a search. Deduplicate by board ID within the snapshot and leave cross-source comparisons to the configured merge plugin.

No paid services, listing detail requests, caching changes or global merge changes. Tests cover snapshot continuity, pacing, malformed cards, partial responses, duplicate IDs, filter ordering, discovery and off-origin next links.
