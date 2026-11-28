# Downbeat

A music studio you can use entirely from the keyboard, built first for screen reader users. You can make drum beats, bass lines, melodies and chord progressions, record them live, and export the song as audio.

Every sound is synthesized in the browser, so there are no downloads and it works offline after the first visit.

## Using it

Tab into the pattern editor. Each track is a row and each step is a cell.

- Left and Right arrows move one step. Control plus an arrow moves one beat. Page Up and Page Down move a bar.
- Up and Down arrows change track and keep your place in time.
- Enter turns a step on or off, and Shift Enter adds an accent.
- On melody tracks, the letter row (A S D F G H J K L ;) writes scale notes and moves forward one step.
- On chord tracks, the number keys 1 to 7 write chords. Typing 1 5 6 4 fills four bars.
- Space plays and stops. B reads the current bar, and T reads the transport status.

The full list is under "Keyboard commands" on the page. Empty steps are read as just their position, so you hear "e", "and", "a" as you move through a beat. The bar number is read only when it changes.

## Songs of any length

A song is made of sections, such as Intro, Verse, Chorus and Bridge. Each section is its own pattern, from 1 to 64 bars. The song order lists which sections play and how often. Each entry in the list can repeat a section up to 16 times, shift its key, or mute tracks, so a song can run hundreds of bars, and a fix to the chorus applies everywhere the chorus plays.

- Shift Page Up and Shift Page Down move between sections in the pattern editor.
- The Play setting chooses between looping the current section and playing the whole song. Shift Space always plays the whole song from the start.
- The grid builds 8 bars at a time around the cursor. Keyboard movement still covers the whole section.
- Export audio renders the whole song, or just the current section.

## Files

- `index.html`, `styles.css`: the page
- `js/app.js`: the editor, scheduler, recording, saving and export
- `js/audio.js`: the synthesized instruments, mixer, reverb and WAV export
- `js/theory.js`: scales, chords, time signatures and how positions are spoken
- `js/presets.js`: the starter styles
- `sw.js`, `manifest.webmanifest`: let it install as an app and work offline

## The iPhone version

### Now: install from Safari

Open the GitHub Pages link in Safari, tap Share, then tap Add to Home Screen. It opens full screen like an app, works offline, and plays sound even when the silent switch is on (iOS 17 and later). Every step cell is a button VoiceOver can reach. Double-tap toggles a step, and the Pads section is the touch-friendly way to play and record.

### Next: the App Store

Keep this web code and wrap it in a native shell with Capacitor:

1. `npm i @capacitor/core @capacitor/ios`, then `npx cap add ios`. This makes an Xcode project that runs the same code.
2. Set the audio session category to Playback so sound ignores the silent switch, keeps playing when the screen locks, and mixes correctly with other apps.
3. Add haptic ticks on beat 1 and on each step toggle. Feeling the beat helps a lot when you can't see the playhead.
4. Make VoiceOver work like an instrument. Each cell becomes an adjustable control: swipe up or down to change the note, and use custom rotor actions for accent, length and delete. Use a Direct Touch area for the pads so finger drumming doesn't need double taps.
5. Export through the iOS share sheet to Files, AirDrop, Messages or GarageBand. Add MIDI export so songs can move into other music apps.
6. Requirements: an Apple Developer account ($99 per year), a Mac with Xcode, TestFlight for beta testers, and a privacy label. Downbeat collects no data, so the label is simple.

A fully native SwiftUI rewrite with AVAudioEngine is possible later if performance ever requires it. Wrapping the web code first lets you ship much sooner.
