# next4rcade (game editor)

NextBoxIT's game editor. Projects: **Sexxtopia City** (first), **Dpiz/KDot movie game**; more can be added from the project menu. Every editor table row carries `project_id` (`city_ed_projects`). Per-project settings turn time-of-day and weather on or off.

## Original notes (Sexxtopia City)

Staff tool at **editor.sexxtopia.city** for building Sexxtopia City's video-driven scenes.

- **Videos:** upload (resumable, up to 50 MB: the Supabase free-plan cap; long cinematics go in as consecutive parts), tagged with map point, region, time of day (Dawn, Morning, Noon, Afternoon, Dusk, Night or any) and weather.
- **Cut & merge:** split, trim, reorder and join library videos or local files; save as one new video or one per clip. Originals are never changed. Encodes in the browser (Mediabunny, WebCodecs); output is sized under 50 MB.
- **Undo/redo:** 25 levels in Cut & merge and in Sequences (Ctrl+Z / Ctrl+Shift+Z). Deletes in the library and on other tabs are not covered.
- **Sequences:** what plays, in order, when a cue fires: *when a player arrives at / leaves / interacts with map point X, during time slot Y, in weather Z*. Steps are videos (with timed dialogue points, optional loop) or dialogue (speaker, line, choices that jump to steps).
- **Map points:** the cue variables (`sx-03.lobby`, `sx-11` …), grouped by region.
- **Staff:** owner adds editors or viewers by account email.

## Data (Supabase PlexstormEvolved)
Tables `city_ed_map_points`, `city_ed_videos`, `city_ed_sequences`, `city_ed_steps`, `city_ed_staff`. Private bucket `city-editor`. Row-level security: superadmins plus `city_ed_staff`. RPCs: `city_ed_me`, `city_ed_staff_list/add/remove`.

The game runtime should pick the active sequence for (map point, trigger) where time_slot/weather match the current Eastern slot and weather (or `any`), highest priority first, and play steps by `position`.

## Develop
Static site, no build step. `config.js` holds the public Supabase URL and publishable key only. Never commit secrets.
