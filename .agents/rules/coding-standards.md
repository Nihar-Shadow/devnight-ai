---
description: Coding standards based on Ponytail minimalism, clarity, and maintainability.
---

# Coding Standards

1. **Ponytail Decision Ladder (stop at the first rung that works):**
   - Does this need to exist? (YAGNI — skip speculative features.)
   - Does the codebase already have it? (Reuse existing helpers and patterns.)
   - Does the standard library do it? (Prefer built-in Node/Python APIs.)
   - Is there an already-installed dependency? (Never add a heavy package for a few lines.)
   - Write the smallest, clearest implementation that satisfies the requirement.

2. **Code Structure:**
   - Keep functions small, single-purpose, and shallowly nested (use early returns).
   - Never duplicate logic across files; extract a shared helper only when genuinely repeated.
   - Handle variants uniformly (tables/mappings) instead of sprawling `if/else` chains.

3. **Documentation & Comments:**
   - Add concise docstrings to new public functions and classes.
   - Comment *why* for non-obvious invariants (e.g., idempotency keys, crash-recovery ordering), not *what*.
   - Preserve existing unrelated comments and docstrings.
