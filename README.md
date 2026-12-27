# Cadence

**Hum a tune and knock on your desk for eight seconds, and get a beat you can edit. Your knock is the kick drum and your hum sings the melody.**

**[Try it → cadence.bhanusadhu.com](https://cadence.bhanusadhu.com)** in your browser. Free, no sign-up, and there's an example to play if you can't record right now.

![Cadence's start page is black and says you can make a beat out of anything. The example plays: a hum draws itself as a white line with dots for each knock and snap, then everything slides into time at 81 bpm in E flat major and the screen turns pink. A long note is dragged up and a few drums are tapped in, white for the user's own and black for what Cadence added. The style changes to Trap in blue and House in green. With Only my sounds on, all of it turns white. Last, the share sheet shows a vertical clip of how the beat was made and copies a link.](docs/screenshots/demo.gif)

This is a GIF, so it's silent. **[Hear a beat made this way](https://cadence.bhanusadhu.com/#1188dZmjc9waKpembBKrOTs3Au0kcHJA4D5Lc1spmwFlgXiclcgydUOnELF9MI2yzIMQCNrXy03GMid8UtDJJCznKP7acvLVAN0lrYSPB1hna5LxvEBFi3vgSDIVV7swFDiAdypedRevQcjte3IF88zEpt0DXxbqmniWejFIhlUb2RCB7lO4ERxLYl8sFMZqkIQ6C2QUuWzuDWWGaRlCWLDEFpuDyqG81Y8vfouBqnngice2QkT1RJ42nBGgbnWx6FMmhvqPP08PJ0H1ljUPcZHiV15DCMrPRDxtMrOcFWy2gqWcbiKOZPCmJPT7U8miaa6kzYfAKQa62X)**: there's no file behind that link, the whole beat is inside it.

## The problem

Plenty of people have a tune in their head and a desk to knock on, and that's as far as it gets. Music software wants them to learn a timeline, a piano roll and a mixer first. Song generators skip all of that and the person too: you type a sentence and get a recording you had no part in.

Cadence is for a college student at a laptop who always wanted to make a beat and never has. The next person it has to work for is the friend they send it to, who opens it on a phone.

**It has done its job when someone who has never made music sends a beat to a friend minutes after opening the page.**

## How it works

1. **Make a sound.** Press the one button, then hum, knock, snap or beatbox for up to eight seconds.
2. **Watch it get heard.** A hum is a line and a tap is a dot. Cadence finds the tempo and the key, and slides everything into time in front of you.
3. **The beat drops.** Chords, bass and more drums come in around what you played, in the style that fits its tempo.
4. **Change anything.** Tap drums in and out, drag notes, pick chords, or switch between Lofi, Trap, House and Boom bap. Your rhythm and your tune come along into every style.
5. **Send it.** The clip for TikTok and Reels says "Made out of a \_\_\_, a \_\_\_ and a \_\_\_." and fills in each blank the moment you hear it, then the beat drops. The link opens the beat itself, ready to remix. There's a WAV loop and MIDI for other music software.

![Four phones with the same recording in four styles: Lofi on pink at 81 bpm, Trap on blue at 80, House on green at 128 and Boom bap on orange at 84. What the user played is white and comes along into all four. What Cadence added is black and different in each.](docs/screenshots/styles.png)

Turn on **Only my sounds** and there is nothing else in it: copies of your voice sing the chords and the bass, and your taps are the whole drum kit.

## Product decisions

| Decision | Trade-off |
| --- | --- |
| **What you recorded is what plays** | Nobody else has your beat. But a knock on a desk has no low end, so a drum from the style plays under each tap unless you ask for only your own. |
| **One button and eight seconds** | There's nothing to learn before the first beat. The price is a loop of two to eight bars, not a whole song. |
| **Show what was heard before playing it** | You see your own taps land in the beat, so it feels earned and a mistake is easy to spot. The drop waits one to two seconds for it. |
| **White is yours, black is Cadence's** | One look says which part you made. It leaves each style a single flat color to be recognized by. |
| **A beat lives in its link, not in an account** | No sign-up, no database, no bill. A friend hears a sketch of your sounds instead of the recording, and a beat you never send stays in the browser it was made in. |
| **Nothing is uploaded** | Nobody has to trust anyone with their voice. It also leaves nothing to learn from: how well Cadence listens can only be measured on public recordings. |

## Architecture

```mermaid
flowchart TD
  subgraph sound["You make a sound"]
    direction LR
    mic["Microphone"] --> draw["Drawn live<br/>a line and dots"] --> take["Recording<br/>up to 8 seconds"]
  end
  subgraph listen["Cadence listens"]
    direction LR
    split["Tune and taps<br/>told apart"] --> grid["Tempo and beat<br/>found together"] --> loop["Key and loop<br/>2 or 4 bars"]
  end
  subgraph beat["The beat"]
    direction LR
    arrange["Arranger<br/>chords, bass, drums"] --> play["Instruments<br/>your voice and taps"] --> score["Score<br/>play and edit"]
  end
  subgraph send["What you send"]
    direction LR
    clip["Clip<br/>MP4"] ~~~ link["Link<br/>the whole beat"] ~~~ files["Files<br/>WAV and MIDI"]
  end
  sound --> listen
  listen --> beat
  beat --> send
```

All of it runs in the browser tab. The site is a folder of static files, and its content policy lets the page talk to its own address and nowhere else. Listening, singing and the instruments run in a [worker](src/sound/jobs.ts), so the picture never stutters while they compute.

[`src/engine`](src/engine) uses nothing that only a browser has. That's why the tests, and the grading below, can run the real thing in Node.

## Hard problems

**A hum can start as suddenly as a knock.** The first engine looked for sudden jumps in the sound, and put drums into 116 of 118 recordings of people singing with nobody tapping. Now a hit has to arrive suddenly, leave again and be more than the voice can explain. The best clue is the click: a voice is regular enough to guess its next moment from the last few milliseconds, a knock isn't. **115 of the same 118 now come back without a single drum.** [`src/engine/hits.ts`](src/engine/hits.ts)

**The room was playing drums too.** A fan or a road behind a hum flickers, and between two notes a flicker looks like a soft kick. With that kind of rumble mixed in, only 140 of 236 takes stayed clean. The engine now uses the pauses between notes to learn how loud the room is, from low to high, and a hit has to stand out from that: **229 of 236**.

**Eight seconds is very little to find a tempo in.** The first engine guessed a tempo, then took the first sound for the beat, and got 83 of 320 beatboxed takes wrong. Now every tempo from 62 to 176 bpm is weighed together with every place the beat could start. Taps count for more than hums, because people place them more precisely, and a fast tempo has to earn its extra grid lines. **4 of the same 320 are wrong.** [`src/engine/grid.ts`](src/engine/grid.ts)

**A whole beat in 366 characters.** With no server, a link has to carry the song and the sounds it's played on. Eight seconds of sound is about 770 KB, so a description travels instead: a tap as a few ringing tones and some hiss, a voice as the strength of its overtones. An arithmetic coder packs the numbers and learns on the way which ones come often.

The beat linked at the top is **366 characters, address included**. Links have to open forever, so the format has a version and the tests hold two links from the first day. [`src/share/link.ts`](src/share/link.ts), [`src/sound/sketch.ts`](src/sound/sketch.ts)

**A video with no server to make it.** The clip is drawn picture by picture, encoded by the browser and put into an MP4 by [272 lines of this repo](src/share/mp4.ts). On an M3 MacBook Air the example's 21 seconds in 1080 × 1920 are ready **4 seconds** after the share sheet opens. One bug only showed in Safari's engine. It describes its sound in a longer form than Chrome does, and until the writer unwrapped that, its clips had a broken sound track.

## Results

How well it listens, on recordings that aren't part of the app:

| Recordings | What was counted | First engine | Now |
| --- | --- | --- | --- |
| 118 of people singing, nobody tapping | No drums heard | 2 | **115** |
| 320 beatboxed beats | Right tempo, within 3.5% | 210 | **296** |
| | Half or double the tempo | 27 | **20** |
| | Wrong tempo | 83 | **4** |
| | Heard as the right drum, of 5,824 | 4,176 | **5,152** |
| | Drums nobody played | 359 | **166** |
| 246 hums with taps mixed in | Taps found when as loud as the voice | 80% | **94%** |
| | Taps found at 0.6 of its loudness | 71% | **77%** |
| | Drums nobody played | 1,242 | **140** |

The singing is [MTG-QBH](https://zenodo.org/record/1290712), 17 people at a laptop microphone. The beats are put together from 3,026 sounds of a [public beatbox set](https://huggingface.co/datasets/maxardito/beatbox), a bit off time the way people are. Both engines notice the same 95.5% of those drums. The gain is in telling which drum it was and in not hearing others.

82 of the 118 recordings and all 3,026 sounds were kept away until the engine was finished. On that first try 79 of the 82 came back clean and 7 tempos were wrong. The last two fixes came out of it, so the table is slightly kinder than a new voice would be.

- **116 tests in 3 seconds.** The [engine](src/engine/engine.test.ts) has to find the tempo, all ten taps and the tune in a real recording, then again as a 16 kHz headset would hear it. Changing the style must keep every hit you played, and going to another key and back must leave no trace. MIDI has to hold every note where it's heard.
- **Quick to answer.** Listening to eight seconds of sound takes about **80 ms** on an M3 MacBook Air, 138 at worst.
- **Light.** The first visit loads **262 KB** and shows the page in 0.3 seconds, with nothing jumping around. Trying all four styles and saving a clip brings it to 567 KB, all from one address.
- **Accessibility: axe finds 0 problems** on the start page, a shared link, the editor with its panels and the share sheet, at 1440 and 390 px. Axe can't judge words that lie over a canvas, so their contrast was worked out separately. That turned up white names too small to read, since fixed. Everything works from the keyboard, and with reduced motion nothing flies or plays by itself.

**Not measured yet:** whether people who have never made music get to a beat they want to send. There are no usage numbers. It hasn't been tested by hand on a phone, and in Safari's engine only off screen, with a stand-in microphone.

## How it was built

1. **A test page.** Record, guess, play it back through a synth library. Fine with clean taps, hopeless with a real hum.
2. **An engine graded on people.** Listening was rebuilt against recordings of singing and beatboxing, not against tones made to be easy.
3. **From demo to instrument.** Cadence got its own sound engine, so the recording itself could be the drum and the singer. The picture of the recording became the score you edit.
4. **Something worth sending.** First the clip, then WAV and MIDI, then the link that needs no server.
5. **Smaller screens.** The score folds onto a phone and comes closer when a finger wants to edit.
6. **Recordings it had never met.** They showed two last mistakes: the rumble of a room, and a mouth snare that goes "pf-t" and was counted twice.

## Tech stack

| Layer | Technology |
| --- | --- |
| Page | React 19, TypeScript 7, Vite 8. The score is Canvas 2D |
| Listening | This repo's own code, from the Fourier transform up. No audio library, no model |
| Sound | Web Audio, an AudioWorklet to record, hand-written synths, strings and a singing voice, free drum samples |
| Clip | WebCodecs and this repo's MP4 writer, MediaRecorder where a browser has no encoder |
| Storage | IndexedDB in your browser, and the link itself. No database |
| Testing | Vitest 5, axe |
| Hosting | Static files on Vercel's free plan |

React is the only library that ships. Making and running Cadence costs nothing.

## Run it locally

```sh
git clone https://github.com/bhnsadhu/cadence && cd cadence
npm install
npm run dev          # http://localhost:5173
npm test             # 116 tests, no browser needed
npm run build        # check the types and build into dist/
npm run preview      # look at the built site
```

It needs Node 22.12 or newer and no environment variables. Browsers allow the microphone on `localhost`, so recording works right away. A push to `main` deploys the site.

## Project structure

```
src/engine/       listening and arranging: pitch, notes, taps, tempo, key, styles
src/sound/        instruments, the singing voice, sounds cut from a recording, sketches of them
src/audio/        recording, playing and mixing
src/score/        everything drawn: the recording, the snap, the score
src/share/        clip, link, WAV and MIDI
src/app/          the pages, and what happens when you press something
public/kits/      drum samples for the four styles
scripts/          how the samples and the example were made
```

## What's next

Known limits:

- Singing words in a room with a loud rumble can still leave drums nobody played. That's what the last 3 of 118 are.
- A dull knock gets lost under a loud hum. At the same loudness 38% are found, against 99% or more for a snap, a clap or a tap on a desk. The first engine found 81% of them, along with five drums per take that nobody played. This one would rather miss a knock than make one up.
- One beatboxed take in 16 is read at half or double its tempo. It still plays the way it was tapped, but the drums around it feel too slow or too busy.
- A loop is two to eight bars. There's no way to put loops together into a song.

Next:

- Sit five people down who have never made a beat, and time how long it takes until they send one.
- Try it by hand on iPhones and Android phones.
- Show who added what. A friend can already put their own sound into a beat and pass it on, but nothing says whose is whose.

---

[Product](PRODUCT.md) · [Credits and licenses of sounds and type](CREDITS.md) · [MIT license](LICENSE)
