# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite + React + TypeScript, Tone.js for audio, pitchy for pitch detection. Static site on Vercel (Hobby). All audio analysis and synthesis run in the browser; there is no server and no paid API.

## Users

College students who like music and have always wanted to make beats but have no production skills or software. They have a melody or rhythm in their head and want to hear it as a real beat in seconds. Primary setting: at a desk with a laptop, using its built-in mic, tapping the desk and humming.

## Product Purpose

Kitchen turns about eight seconds of humming, singing, desk tapping or beatboxing into a looping beat. The user makes sounds, Kitchen works out the drum hits, the melody, the tempo and the key, then builds chords, bass and drums around them in a chosen style. Success: someone with zero music experience gets a beat they like within a minute of opening the page, and downloads it.

## Positioning

Kitchen reads the notes and hits you performed and rebuilds them as an editable arrangement. Generative music tools return finished audio you cannot edit. Because Kitchen keeps your idea as notes, it is instant, restyles without re-recording, and runs free in the browser.

## Operating Context

- One take of up to 8 seconds per idea; the loop is 2 or 4 bars.
- Styles: Lofi, Trap, House, Boom bap. Switching style keeps the user's rhythm and melody.
- Controls after a take: play/stop, tempo, layer on/off (drums, bass, chords, melody), click the drum grid, undo, download WAV, record again.
- Beats are kept in the browser (localStorage) and listed in the sidebar.
- Pantry: the user can save one short sound (a cup hit, a knock, a hum) and use it as a drum lane or as the melody instrument. Kept in the browser (IndexedDB).
- An example take lets people try it without a microphone.
- Desk tapping with one sound is mapped onto a beat by position; distinct sounds (thud, clap, click) map to kick, snare, hat.

## Capabilities and Constraints

- Must stay free to run: no server compute, no paid APIs, Vercel Hobby limits.
- Needs microphone permission; must explain clearly when it is denied or missing.
- v1 is solo: make a beat and download it. Share links and a feed of other people's beats are planned for v2 (would need a free database such as Supabase).
- Undecided: editing individual notes, MIDI export, more styles.

## Brand Commitments

- Name: Kitchen. Producers say they are "in the kitchen" when making beats; "cook up" is the verb in copy. Recorded sounds live in the "Pantry"; styles are "Recipes".
- Look: the user asked for Linear meets Apple meets YC polish: futuristic, easy, fun. Dark, precise workspace; one flame accent for recording.
- No maker credits on the site; the repo link is enough.

## Evidence on Hand

No users, testimonials or usage numbers yet. Do not invent any.

## Product Principles

1. One action to start. Making sound is the interface; nothing to learn before the first beat.
2. Your idea stays yours. Restyling changes the sound around the user's rhythm and melody, never replaces them.
3. Show what it heard. The user should see their taps and hums turned into the beat, so the result feels earned, not random.
4. Instant over impressive. Fast feedback beats more features.

## Accessibility & Inclusion

Keyboard operable throughout (record, play and style switching without a mouse). Respect reduced motion. Recording depends on a microphone, so the example take must offer the full experience without one.
