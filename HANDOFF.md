# Handoff: Kitchen UI

Picked up Dec 17, 2026. Nothing from the session before was pushed
beyond `main` at `149589b Rename to Kitchen`, so this work was inferred from the repo: the engine was done,
`design/mockup.html` was done, and `src/App.tsx` was still the "Temporary test harness: no design yet".
The next step was building the real UI from the mockup. That is what this branch does.

**Branch:** `kitchen-ui`, cut from `main` at `149589b`. `main` is untouched, so nothing deploys from this.

**If your Mac has unpushed work on kitchen**, it predates this branch. Compare before merging:
`git fetch && git log --oneline main..origin/kitchen-ui`.

## Status: not built or run yet

The cloud machine this was written on had no `node_modules` (installing packages needed your ok), so
**`npm run build`, `npm test` and a browser run have not happened.** A typecheck against stub types found
no errors in the new code, but real Tone.js and React types may still flag something. First thing to do:

```
npm ci
npm run typecheck
npm test
npm run dev
```

## What was done

- `src/App.tsx`: the real app, wired to everything below. Replaces the test harness.
- `src/styles.css`: dark theme from the mockup's tokens, fluid grid (sidebar, board, inspector), breakpoints
  at 1180px and 760px, reduced-motion rules. Imported in `src/main.tsx`.
- `src/ui/Sidebar.tsx`: Beats (with delete), Pantry (draggable sounds), Recipes (style per key 1 to 4, shows tempo).
- `src/ui/Header.tsx`: editable beat name, tempo pill (type or arrow keys), key, loop, play/stop, position, undo, export.
- `src/ui/Lanes.tsx`: "Your take" waveform, melody piano roll, chords, bass, drum step grid (click to toggle),
  per-lane mute, per-lane Pantry sound, add lane, drop a Pantry sound on the board, smooth playhead.
- `src/ui/Dock.tsx`: capture dock. Hold R (or tap R twice), level ring, progress bar, "Make a beat" / "Save as sound".
- `src/ui/Inspector.tsx`: sound editor (trim handles, guess, use as, pitch, room, instrument mode with a keyboard,
  re-record, delete) or "What it heard" when no sound is selected.
- `src/app/beat.ts`: the Beat model (analysis kept as heard, per recipe tempo and grid edits, mutes, sounds), undo history.
- `src/app/pantry.ts`, `src/app/storage.ts`: Pantry sounds, localStorage for beats, IndexedDB for sounds.
- `src/engine/sound.ts`: trims a recorded sound and guesses kick, snare, hat, open hat or tone (with root note).
- `src/audio/voices.ts`, changes to `src/audio/kit.ts` and `src/audio/player.ts`: Pantry sounds play through
  `Tone.Sampler` in the live player and in the WAV export; `LivePlayer.position()` for the playhead.
- Tests: `src/engine/sound.test.ts`, `src/app/beat.test.ts`.
- `PRODUCT.md`: controls list updated for the grid, undo, saved beats and the Pantry.

Shortcuts: R record, Space play/stop, N new beat, E export, 1 to 4 recipes, Cmd/Ctrl+Z undo, Esc cancel or close.

## Differences from the mockup

- Drum lanes are Kick, Snare, Hat, Open hat, since the engine has no "Perc" kind.
- The mockup's "Make a bass" button became "Use as …" in the inspector; a sound can be a drum lane or the melody.

## What's left

1. Install, typecheck, test, run, and fix whatever turns up (see above).
2. Try it with a real mic: hold-R timing (`HOLD_MS` in `App.tsx`), the sound guesser thresholds in `sound.ts`
   (centroid 900 Hz and 4500 Hz, ring 0.22 s) were tuned on synthetic sounds only.
3. Holding R while the mic permission prompt is open: the key-up can land before recording starts, so the take
   then runs until R is pressed again or the 8 seconds end. Probably fine, worth a look.
4. Check the layout at phone width (760px breakpoint) and with a long beat name.
5. Merge to `main` when happy; that will deploy if Vercel is hooked to `main`.
