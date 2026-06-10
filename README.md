# Craft Faces

An interactive web experience: browse culturally-rooted craft "faces" with hand
gestures, try one on as a live AR mask, and snap a photo to share.

**Live Demo:** [craft-faces.vercel.app](https://craft-faces.vercel.app)

## Status: Phase 1.5 + Phase 2 — full gesture flow + photo capture

Flow: Welcome → onboarding (teaches each gesture + meaning) → gallery → try-on → photo.

Gestures:
- **Point + slide** left/right = browse faces (steps one at a time, starts at first)
- **Bend index finger** = choose the highlighted face
- **Wave open palm over your face** = put the mask on (only after a face is chosen)
- **Thumbs-up** or voice **"cheese" / "take photo"** = capture
- Every action also has an on-screen button.

Photo: captured to a canvas with a baked watermark, then Download (→ Downloads folder),
Share (Web Share API), Retake, or New face. Voice works in Chrome/Edge only.

## How to run it on your laptop

1. Open the **Terminal** app.
2. Go to the project folder (copy-paste this and press Enter):
   ```
   cd craft-faces
   ```
3. Start it (only the first time, run `npm install` first):
   ```
   npm run dev
   ```
4. Open **Google Chrome** and go to: http://localhost:5173
5. Click **Start camera** and choose **Allow** when Chrome asks for the camera.

You should see yourself (mirrored), with:
- a glowing **face mesh** over your face,
- **dots and lines** on your hand when it's in frame,
- the chips at the bottom lighting up cyan when you **Point**, **Pinch**, or give a
  **Thumbs-up**.

To stop the server: click the Terminal window and press `Ctrl + C`.

## Tech
React + Vite + TypeScript, MediaPipe Tasks Vision (hand + face landmarkers).
Everything runs in the browser — your video never leaves your device.
