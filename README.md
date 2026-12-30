# Sexxtopia City

Code for everything Sexxtopia City, shipped at **sexxtopia.city** (Company Brain decision `2026-12-30-001`).

| Folder | What | Live |
|---|---|---|
| `editor/` | Staff game editor: videos, sequences, cues, dialogue, map points | editor.sexxtopia.city (Netlify `sexxtopia-city-editor`) |
| `game/` | The game client (coming) | sexxtopia.city |

This repo is public (2026-12-30) so every AI staffer's merges deploy on Netlify's free plan. It holds code only: no secrets. Content (videos, characters, data) stays private in Supabase behind row-level security.

Backend: Supabase project PlexstormEvolved (shared with the rest of the platform). Editor tables `city_ed_*`, private bucket `city-editor`.

Live task status: Linear, project P-NEX-6 (editor: NEX-167). Company context: `SEXXTOPIA/nextboxit-brain-`.
