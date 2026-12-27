# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite, React and TypeScript. The listening, the arranging, every instrument and the video clip are this project's own code on top of what browsers have built in (Web Audio, WebCodecs, canvas), with the slow parts in a worker. No other libraries, no server, no paid service. A static site for Vercel Hobby.

## Users

People who have always wanted to make a beat and never did, because the software asks for months of learning first. They have a tune in their head and a desk to knock on. First of all college students at a laptop with its built-in microphone, then the friends they send the beat to, who open it on a phone.

## Product Purpose

Cadence makes a beat out of anything you can hum or hit. You record up to eight seconds. It finds the taps, the tune, the tempo and the key, snaps them into time while you watch, and plays chords, bass and drums around them. What you recorded is what plays: the knock is the kick, the hum sings the tune. It has worked when someone who has never made music sends a beat to a friend minutes after opening the page.

## Positioning

Your own sounds, as notes you can move. Tools that generate songs hand back finished audio that can't be changed. Music software can do everything, and shows all of it at once. Cadence keeps what you performed as single hits and notes, so it answers in a second, changes style without another recording, and can be edited by hand.

## Operating Context

- A recording is up to 8 seconds long, a loop two to eight bars.
- Four styles: Lofi, Trap, House and Boom bap. What is yours comes along into each of them. What Cadence added belongs to the style.
- The score is the editor. Tap steps in and out, drag notes, pick chords, turn a row up, down or off, change the tempo and the key. Small screens go closer before they edit.
- More sounds can be recorded later, up to eight, each with its own row and name. The tune can be hummed again.
- "Only my sounds" plays all of it, chords and bass too, on nothing but what was recorded.
- The last forty beats are kept in the browser they were made in. Nothing is uploaded.
- An example recording shows everything to people without a microphone.

## What People Pass On

- **A clip** for TikTok, Reels and Shorts. "Made out of a knock, a snap and a hum." Each blank in that sentence fills in when the thing is heard, the recording snaps into time, and the beat drops.
- **A link** that opens the beat, ready to play and change. The whole beat is in the address itself, a few hundred letters long. It carries a sketch of each sound instead of the recording, so there is nothing to store and nothing to pay for.
- **Files** for other music software: a WAV that loops without a gap, and MIDI.

## Capabilities and Constraints

- Free to make and free to run: no server, no paid API, the limits of Vercel Hobby.
- A link has to open forever. The format carries a version, and is never changed, only joined by a newer one. The tests hold two links from the first day.
- Needs the microphone, and says in plain words what to do when it is blocked, missing or busy.
- Solo for now. A place to find other people's beats would need a database and is not planned yet.

## Brand Commitments

- Name: Cadence. In music, the turn that makes a phrase feel finished. In everyday use, rhythm and flow.
- A hum is a line and a tap is a dot. The mark, the score and the clip are all made of the two.
- White is yours, black is what Cadence added.
- Black until the beat drops, then one flat colour for the style: Lofi `#ff4f8b`, Trap `#2e86ff`, House `#00a65a`, Boom bap `#ff5a1f`.
- One typeface, Google Sans Flex, rounded.
- No maker credits on the site.

## Evidence on Hand

No users, testimonials or usage numbers yet. Do not invent any.

## Product Principles

1. One thing to press. Making a sound is the interface, and there is nothing to learn before the first beat.
2. It stays yours. A style changes what is around the rhythm and the tune, never the rhythm and the tune.
3. Show what was heard. Every tap and note is seen on its way into the beat, so the result feels earned.
4. Easy first, deep when asked. Editing is there for anyone who wants it, and in nobody's way.
5. Every beat ends in something worth sending.

## Accessibility & Inclusion

Everything works with the keyboard alone. With reduced motion nothing flies, flashes or plays by itself. The example gives the full experience without a microphone.

White on a style's colour only has a contrast of 3.1 to 3.5, so white words are at least 19 px and bold (or 24 px and up). Anything smaller is black, which is above 5. `src/score/palette.test.ts` checks both numbers for every style.
