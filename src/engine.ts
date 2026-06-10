import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import {
  FilesetResolver,
  HandLandmarker,
  FaceLandmarker,
  ImageSegmenter,
  DrawingUtils,
} from "@mediapipe/tasks-vision";
import {
  detectGesture,
  emptyGesture,
  setHandAspect,
  type GestureState,
  type Landmark,
} from "./gestures";
import type { Anchor } from "./types";

const WASM_PATH =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm";
const HAND_MODEL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const SEGMENTER_MODEL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.task";

export type Status = "idle" | "loading" | "running" | "error";
export type RenderMode = "idle" | "onboarding" | "gallery" | "tryon";

export type RenderConfig = {
  mode: RenderMode;
  faceImg: HTMLImageElement | null;
  anchor: Anchor;
  opacity: number; // 1 = worn, <1 = faint preview
  darkBg: boolean; // replace video background with black (AI segmentation)
};

export type Frame = {
  gesture: GestureState;
  pointer: { x: number; y: number; visible: boolean }; // stage CSS pixels
  palmX: number | null; // palm center x (mirrored CSS px) when open palm detected
  faceFound: boolean;
  palmOverFace: boolean; // an open hand is covering the face (the "wear" gesture)
};

function faceBounds(L: Landmark[]) {
  const xs = [L[234].x, L[454].x, L[10].x, L[152].x];
  const ys = [L[10].y, L[152].y, L[234].y, L[454].y];
  const m = 0.06; // margin so a palm "near" the face still counts
  return {
    minX: Math.min(...xs) - m,
    maxX: Math.max(...xs) + m,
    minY: Math.min(...ys) - m,
    maxY: Math.max(...ys) + m,
  };
}

// ── 3D head-pose mask placement (Option A: flat plane oriented in 3D space) ──
//
// We estimate the head's true 3D orientation from MediaPipe's depth (z) values on
// several stable landmarks, build an orthonormal head frame (right / down axes that
// genuinely tilt in 3D), then project the flat mask PNG onto that frame. Because the
// projected axes carry the z-foreshortening, the mask now:
//   • narrows correctly when the head turns left/right (yaw)
//   • foreshortens vertically when the head tilts up/down (pitch)
//   • rotates when the head rolls
// It stays a SINGLE affine + drawImage (no shearing, no grid seams, fast). The PNGs and
// the existing 3-point (eyeL / eyeR / nose) calibration are used unchanged.
//
// A light temporal smoothing (EMA) on the head frame absorbs the natural jitter in the
// raw z-values so the mask sits steady instead of vibrating.

type V3 = { x: number; y: number; z: number };
const sub3 = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot3 = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len3 = (a: V3) => Math.hypot(a.x, a.y, a.z) || 1;
const norm3 = (a: V3): V3 => {
  const l = len3(a);
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};

// Persistent smoothing state for the head frame (module-level; reset on tracking loss).
const smooth = {
  has: false,
  rx: 0, ry: 0, rz: 0, // smoothed right-axis (unit)
  dx: 0, dy: 0, dz: 0, // smoothed down-axis (unit)
  mx: 0, my: 0,        // smoothed eye-midpoint (screen px)
  eye: 1,              // smoothed 3D eye distance (px)
};
const SMOOTH = 0.5; // 0 = frozen, 1 = no smoothing (responsive but jittery)
export function resetMaskSmoothing() {
  smooth.has = false;
}

function drawMask(
  ctx: CanvasRenderingContext2D,
  L: Landmark[],
  img: HTMLImageElement,
  anchor: Anchor,
  opacity: number,
  W: number,
  H: number
) {
  const iw = img.naturalWidth || 400;
  const ih = img.naturalHeight || 520;

  // ── Mask image frame (image pixels) ──
  const P1 = { x: anchor.eyeL.x * iw, y: anchor.eyeL.y * ih };
  const P2 = { x: anchor.eyeR.x * iw, y: anchor.eyeR.y * ih };
  const maskMid = { x: (P1.x + P2.x) / 2, y: (P1.y + P2.y) / 2 };
  const mEx = { x: P2.x - P1.x, y: P2.y - P1.y };
  const maskEyeDist = Math.hypot(mEx.x, mEx.y) || 1;
  const mExHat = { x: mEx.x / maskEyeDist, y: mEx.y / maskEyeDist };
  const mPerpHat = { x: -mExHat.y, y: mExHat.x }; // mask "down" unit (toward nose)

  // ── User head frame in 3D (pixel space; z scaled by W to match x's normalization) ──
  const p3 = (i: number): V3 => ({ x: L[i].x * W, y: L[i].y * H, z: L[i].z * W });
  const avg3 = (a: V3, b: V3): V3 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });

  const eyeL3 = avg3(p3(33), p3(133)); // left-eye center
  const eyeR3 = avg3(p3(263), p3(362)); // right-eye center
  const eyeMid3 = avg3(eyeL3, eyeR3);
  const forehead = p3(10);
  const chin = p3(152);

  // Right axis: along the eye line (its 3D length encodes face size).
  const right3 = sub3(eyeR3, eyeL3);
  const worldEyeDist = len3(right3);
  const rightHat = norm3(right3);

  // Down axis: forehead→chin, with the right-component removed so it is perpendicular
  // to the eye line, then normalized. (Gram–Schmidt → clean orthonormal face plane.)
  const vDown = sub3(chin, forehead);
  const proj = dot3(vDown, rightHat);
  const downHat = norm3({
    x: vDown.x - proj * rightHat.x,
    y: vDown.y - proj * rightHat.y,
    z: vDown.z - proj * rightHat.z,
  });

  // ── Temporal smoothing of the head frame (kills z jitter) ──
  if (!smooth.has) {
    smooth.has = true;
    smooth.rx = rightHat.x; smooth.ry = rightHat.y; smooth.rz = rightHat.z;
    smooth.dx = downHat.x; smooth.dy = downHat.y; smooth.dz = downHat.z;
    smooth.mx = eyeMid3.x; smooth.my = eyeMid3.y;
    smooth.eye = worldEyeDist;
  } else {
    const a = SMOOTH;
    smooth.rx += (rightHat.x - smooth.rx) * a;
    smooth.ry += (rightHat.y - smooth.ry) * a;
    smooth.rz += (rightHat.z - smooth.rz) * a;
    smooth.dx += (downHat.x - smooth.dx) * a;
    smooth.dy += (downHat.y - smooth.dy) * a;
    smooth.dz += (downHat.z - smooth.dz) * a;
    smooth.mx += (eyeMid3.x - smooth.mx) * a;
    smooth.my += (eyeMid3.y - smooth.my) * a;
    smooth.eye += (worldEyeDist - smooth.eye) * a;
  }
  const rHat = norm3({ x: smooth.rx, y: smooth.ry, z: smooth.rz });
  const dHat = norm3({ x: smooth.dx, y: smooth.dy, z: smooth.dz });

  // Uniform scale: screen-px per mask-image-px (keeps the artwork's aspect ratio).
  const k = (anchor.scale || 1) * (smooth.eye / maskEyeDist);

  // Optional vertical nudge along the down axis (admin "Vertical" slider).
  const off = (anchor.offsetY || 0) * smooth.eye;
  const cx = smooth.mx + dHat.x * off;
  const cy = smooth.my + dHat.y * off;

  // ── Build the affine: orthographic projection of the 3D face plane ──
  // mask eye-axis  (mExHat)  -> k * (rHat.x,  rHat.y)
  // mask down-axis (mPerpHat) -> k * (dHat.x,  dHat.y)
  // Because rHat/dHat carry z, their on-screen (x,y) lengths shrink with head rotation
  // — that is exactly the 3D foreshortening.
  const a11 = k * (rHat.x * mExHat.x + dHat.x * mPerpHat.x);
  const a12 = k * (rHat.x * mExHat.y + dHat.x * mPerpHat.y);
  const a21 = k * (rHat.y * mExHat.x + dHat.y * mPerpHat.x);
  const a22 = k * (rHat.y * mExHat.y + dHat.y * mPerpHat.y);
  const e = cx - (a11 * maskMid.x + a12 * maskMid.y);
  const f = cy - (a21 * maskMid.x + a22 * maskMid.y);

  ctx.save();
  ctx.globalAlpha = opacity;
  // Multiply (not replace) so this composes with the canvas's mirror transform.
  ctx.transform(a11, a21, a12, a22, e, f);
  ctx.drawImage(img, 0, 0, iw, ih);
  ctx.restore();
}

export function useEngine(
  renderConfigRef: MutableRefObject<RenderConfig>,
  onFrameRef: MutableRefObject<((f: Frame) => void) | null>
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef(0);
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState("");

  const start = useCallback(async () => {
    setStatus("loading");
    setErrorMsg("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720, facingMode: "user" },
        audio: false,
      });
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play();

      const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
      const handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: HAND_MODEL, delegate: "GPU" },
        runningMode: "VIDEO",
        numHands: 2,
      });
      const faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: FACE_MODEL, delegate: "GPU" },
        runningMode: "VIDEO",
        numFaces: 1,
      });

      // Initialize background segmenter (loads in parallel, fail gracefully).
      let segmenter: ImageSegmenter | null = null;
      try {
        segmenter = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: { modelAssetPath: SEGMENTER_MODEL, delegate: "GPU" },
          runningMode: "VIDEO",
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
      } catch (err) {
        console.warn("Selfie segmenter failed to load — dark background disabled.", err);
      }

      const canvas = canvasRef.current!;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      setHandAspect(canvas.height / canvas.width); // correct 16:9 distance skew
      const ctx = canvas.getContext("2d")!;
      const draw = new DrawingUtils(ctx);

      // Offscreen canvas + reusable ImageData for background compositing.
      const segCanvas = document.createElement("canvas");
      segCanvas.width = canvas.width;
      segCanvas.height = canvas.height;
      const segCtx = segCanvas.getContext("2d")!;

      setStatus("running");

      let lastT = -1;
      const loop = () => {
        rafRef.current = requestAnimationFrame(loop);
        if (video.currentTime === lastT) return;
        lastT = video.currentTime;
        const now = performance.now();

        const hand = handLandmarker.detectForVideo(video, now);
        const face = faceLandmarker.detectForVideo(video, now);
        const cfg = renderConfigRef.current;
        const faceFound = face.faceLandmarks.length > 0;

        const W = canvas.width, H = canvas.height;
        ctx.save();
        ctx.clearRect(0, 0, W, H);
        ctx.translate(W, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(video, 0, 0, W, H);

        if (cfg.mode === "onboarding") {
          for (const lm of hand.landmarks) {
            draw.drawConnectors(lm, HandLandmarker.HAND_CONNECTIONS, {
              color: "rgba(25,227,255,0.85)",
              lineWidth: 3,
            });
            draw.drawLandmarks(lm, {
              color: "#7c5cff",
              fillColor: "#19e3ff",
              radius: 4,
              lineWidth: 1,
            });
          }
        } else if (cfg.mode === "tryon" && faceFound && cfg.faceImg) {
          drawMask(
            ctx,
            face.faceLandmarks[0],
            cfg.faceImg,
            cfg.anchor,
            cfg.opacity,
            W,
            H
          );
        } else if (!faceFound) {
          // Face lost: drop the smoothed head frame so it snaps cleanly on re-acquire
          // instead of sliding in from the last known pose.
          resetMaskSmoothing();
        }

        ctx.restore(); // back to identity transform

        // === Dark background: AI person segmentation ===
        // Runs AFTER everything is composited, so the face mask is included correctly.
        if (cfg.darkBg && segmenter) {
          try {
            const segResult = segmenter.segmentForVideo(video, now);
            const masks = segResult?.confidenceMasks;
            // selfie_segmenter: if 2 masks → [0]=bg [1]=person; if 1 mask → [0]=person
            const personMask = masks && masks.length > 1 ? masks[1] : masks?.[0];
            const conf = personMask?.getAsFloat32Array();
            if (conf && conf.length === W * H) {
              // Draw mirrored video + composited content to offscreen canvas,
              // then apply segmentation mask to alpha channel.
              segCtx.clearRect(0, 0, W, H);
              segCtx.drawImage(canvas, 0, 0); // copy current canvas state

              const imgData = segCtx.getImageData(0, 0, W, H);
              const d = imgData.data;
              // conf is in video (unmirrored) space; canvas is mirrored.
              // conf[r*W + c] applies to canvas pixel at row r, col (W-1-c).
              for (let r = 0; r < H; r++) {
                const row = r * W;
                for (let c = 0; c < W; c++) {
                  const ci = (row + (W - 1 - c)) * 4; // mirrored canvas index
                  const existing = d[ci + 3];
                  if (existing === 0) continue; // already transparent
                  // Boost confidence slightly for crisper edges, clamp to 1.
                  const boost = conf[row + c] * 1.8;
                  d[ci + 3] = boost >= 1 ? existing : (existing * boost) | 0;
                }
              }
              segCtx.putImageData(imgData, 0, 0);

              // Repaint: black background + masked person on top.
              ctx.fillStyle = "#000000";
              ctx.fillRect(0, 0, W, H);
              ctx.drawImage(segCanvas, 0, 0);
            }
          } catch {
            /* segmenter API mismatch – skip silently */
          }
        }

        // Merge gestures across all detected hands.
        const g = emptyGesture();
        let palmOverFace = false;
        let palmX: number | null = null;
        const bounds = faceFound ? faceBounds(face.faceLandmarks[0]) : null;
        for (const lm of hand.landmarks) {
          const d = detectGesture(lm);
          g.pointing ||= d.pointing;
          g.crossFingers ||= d.crossFingers;
          g.thumbsUp ||= d.thumbsUp;
          g.openPalm ||= d.openPalm;
          g.fist ||= d.fist;
          g.gunSign ||= d.gunSign;
          if (d.openPalm && bounds) {
            const px = lm[9].x; // palm center ~ middle-finger base
            const py = lm[9].y;
            if (
              px > bounds.minX &&
              px < bounds.maxX &&
              py > bounds.minY &&
              py < bounds.maxY
            ) {
              palmOverFace = true;
            }
          }
          // Track palm center x for wave-to-change detection.
          if (d.openPalm && palmX === null) {
            palmX = (1 - lm[9].x) * canvas.clientWidth; // mirrored CSS px
          }
        }

        // Pointer = first hand's index fingertip (landmark 8), mapped to mirrored
        // on-screen CSS pixels.
        let pointer = { x: 0, y: 0, visible: false };
        if (hand.landmarks.length > 0) {
          const tip = hand.landmarks[0][8];
          pointer = {
            x: (1 - tip.x) * canvas.clientWidth,
            y: tip.y * canvas.clientHeight,
            visible: true,
          };
        }

        onFrameRef.current?.({ gesture: g, pointer, palmX, faceFound, palmOverFace });
      };
      loop();
    } catch (err) {
      console.error(err);
      setStatus("error");
      setErrorMsg(
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "Camera permission was denied. Allow camera access and try again."
          : "Could not start tracking. Check your camera and connection, then retry."
      );
    }
  }, [renderConfigRef, onFrameRef]);

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current);
      const stream = videoRef.current?.srcObject as MediaStream | null;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return { videoRef, canvasRef, status, errorMsg, start };
}
