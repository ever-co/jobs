# Acceptance checklist

- The API, CLI and MCP discover the source as thejobsapi.
- A match in a secondary city survives filtering. Duplicate jobs do not consume the offset twice.
- A missing timestamp fails a freshness filter. No pay appears for an estimated amount.
- A failed subsequent page retains earlier jobs with a partial diagnostic.
- Examples describe the daily US coverage limit and the keyless endpoint.
