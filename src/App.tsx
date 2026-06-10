import { useEffect, useRef, useState } from "react";
import { useEngine, type Frame, type RenderConfig } from "./engine";
import { GestureMachine } from "./gestureMachine";
import { useVoice } from "./voice";
import { loadCatalog, applyTheme } from "./catalogStore";
import type { Face } from "./types";

type Screen = "welcome" | "onboarding" | "gallery" | "tryon" | "photo";

// Onboarding teaches each gesture AND what it does.
const STEPS = [
  { key: "slide", emoji: "👉", name: "Point & move", meaning: "browse faces", how: "Point your finger and move it left or right." },
  { key: "cross", emoji: "🤞", name: "Cross fingers", meaning: "pick a face", how: "Cross your index and middle fingers." },
  { key: "wave", emoji: "🖐️", name: "Wave your hand", meaning: "switch masks", how: "Open palm, sweep left or right to change masks." },
  { key: "thumb", emoji: "👍", name: "Thumbs-up", meaning: "take a photo", how: 'Give a thumbs-up — or say "cheese".' },
] as const;

export default function App() {
  const [catalog] = useState(loadCatalog);
  const [seriesIndex, setSeriesIndex] = useState(0);
  const faces = catalog.series[seriesIndex]?.faces ?? [];

  const [screen, setScreen] = useState<Screen>("welcome");
  const [stepIndex, setStepIndex] = useState(0);
  const [stepDone, setStepDone] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [faceIndex, setFaceIndex] = useState(0);
  const [worn, setWorn] = useState(false);
  const [showStory, setShowStory] = useState(false);
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [liveLabel, setLiveLabel] = useState("—");

  const renderConfigRef = useRef<RenderConfig>({
    mode: "idle",
    faceImg: null,
    anchor: {
      eyeL: { x: 0.39, y: 0.394 },
      eyeR: { x: 0.61, y: 0.394 },
      nose: { x: 0.5, y: 0.55 },
      scale: 1,
      offsetY: 0,
    },
    opacity: 1,
    darkBg: false,
  });
  const onFrameRef = useRef<((f: Frame) => void) | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const imgCache = useRef<Record<string, HTMLImageElement>>({});
  const machine = useRef(new GestureMachine());
  const lastLabel = useRef("—");

  const { videoRef, canvasRef, status, errorMsg, start } = useEngine(
    renderConfigRef,
    onFrameRef
  );
  const voice = useVoice(() => capturePhoto());

  useEffect(() => {
    applyTheme(catalog.theme);
  }, [catalog]);

  // Preload every face across every series (so switching series is instant).
  useEffect(() => {
    for (const s of catalog.series) {
      for (const f of s.faces) {
        const img = new Image();
        img.src = f.imageUrl;
        imgCache.current[f.id] = img;
      }
    }
  }, [catalog]);

  // Render mode + dark background follow the screen.
  useEffect(() => {
    const rc = renderConfigRef.current;
    rc.mode = screen === "welcome" ? "idle" : screen === "photo" ? "tryon" : screen as typeof rc.mode;
    // Dark background on during active mask use; off during onboarding so skeleton is visible.
    rc.darkBg = screen === "gallery" || screen === "tryon" || screen === "photo";
  }, [screen]);

  // Mask opacity: solid when worn, faint preview before.
  useEffect(() => {
    renderConfigRef.current.opacity = worn ? 1 : 0.45;
  }, [worn]);

  // Start onboarding once the camera is live.
  useEffect(() => {
    if (status === "running" && screen === "welcome") {
      machine.current.reset();
      setScreen("onboarding");
      setStepIndex(0);
      setStepDone(false);
    }
  }, [status, screen]);

  // Voice listens only while a mask is worn in try-on.
  useEffect(() => {
    if (screen === "tryon" && worn) voice.start();
    else voice.stop();
  }, [screen, worn, voice]);

  useEffect(() => {
    if (screen !== "gallery") return;
    document
      .querySelector(`[data-idx="${highlight}"]`)
      ?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [highlight, screen]);

  // ---- single point of truth for screen transitions ----
  function goto(next: Screen) {
    machine.current.reset(); // clears gesture state + brief input lock
    setScreen(next);
  }

  function applyFace(face: Face) {
    renderConfigRef.current.faceImg = imgCache.current[face.id] ?? null;
    renderConfigRef.current.anchor = face.anchor;
  }

  function enterGallery() {
    setHighlight(0);
    setShowStory(false);
    goto("gallery");
  }

  function chooseFace(index: number) {
    setFaceIndex(index);
    applyFace(faces[index]);
    setWorn(true); // mask goes on immediately — no extra "wear" gesture needed
    setShowStory(false);
    goto("tryon");
  }

  function stepFace(dir: 1 | -1) {
    setFaceIndex((i) => {
      const next = (i + dir + faces.length) % faces.length;
      applyFace(faces[next]);
      return next;
    });
    setShowStory(false);
  }

  function flashToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2200);
  }

  function capturePhoto() {
    const src = canvasRef.current;
    if (!src || !worn) {
      flashToast("Put a mask on first 🎭");
      return;
    }
    const off = document.createElement("canvas");
    off.width = src.width;
    off.height = src.height;
    const c = off.getContext("2d")!;
    c.drawImage(src, 0, 0);
    c.font = `${Math.round(off.width * 0.028)}px ui-sans-serif, sans-serif`;
    c.fillStyle = "rgba(255,255,255,0.9)";
    c.textAlign = "right";
    c.fillText(catalog.theme.siteTitle, off.width - 22, off.height - 22);
    setCapturedUrl(off.toDataURL("image/png"));
    setSaved(false);
    goto("photo");
  }

  function downloadPhoto() {
    if (!capturedUrl) return;
    const a = document.createElement("a");
    a.href = capturedUrl;
    a.download = `craft-faces-${Date.now()}.png`;
    a.click();
    setSaved(true);
  }

  async function sharePhoto() {
    if (!capturedUrl) return;
    try {
      const blob = await (await fetch(capturedUrl)).blob();
      const file = new File([blob], "craft-faces.png", { type: "image/png" });
      const nav = navigator as any;
      if (nav.canShare && nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title: "Craft Faces" });
      } else {
        downloadPhoto();
      }
    } catch {
      /* cancelled */
    }
  }

  // ---- per-frame handler (reassigned each render -> always fresh state) ----
  onFrameRef.current = (f: Frame) => {
    // live label
    const label = f.gesture.fist
      ? "✊ Fist"
      : f.gesture.gunSign
        ? "🔫 Gun"
        : f.gesture.crossFingers
          ? "🤞 Cross"
          : f.gesture.openPalm
            ? "🖐️ Palm"
            : f.gesture.thumbsUp
              ? "👍 Thumb"
              : f.gesture.pointing
                ? "👉 Point"
                : "—";
    if (label !== lastLabel.current) {
      lastLabel.current = label;
      setLiveLabel(label);
    }

    // cursor
    const cursor = cursorRef.current;
    if (cursor) {
      const show = f.pointer.visible && (screen === "gallery" || screen === "onboarding");
      cursor.style.opacity = show ? "1" : "0";
      if (show) cursor.style.transform = `translate(${f.pointer.x}px, ${f.pointer.y}px)`;
    }

    const e = machine.current.update(
      f.gesture,
      f.palmOverFace,
      f.pointer.visible ? f.pointer.x : null,
      f.palmX
    );

    if (screen === "onboarding") {
      if (stepDone) return;
      const key = STEPS[stepIndex].key;
      const ok =
        key === "slide" ? e.slide !== 0
        : key === "cross" ? e.select
        : key === "wave" ? e.wave !== 0
        : e.capture;
      if (ok) {
        setStepDone(true);
        machine.current.reset(600);
        window.setTimeout(() => {
          setStepDone(false);
          setStepIndex((s) => {
            if (s < STEPS.length - 1) {
              machine.current.reset(500);
              return s + 1;
            }
            enterGallery();
            return s;
          });
        }, 700);
      }
    } else if (screen === "gallery") {
      // Direct selection: highlight the face nearest the fingertip (1:1, intuitive).
      if (f.pointer.visible && stageRef.current) {
        const vx = stageRef.current.getBoundingClientRect().left + f.pointer.x;
        let best = highlight;
        let bestD = Infinity;
        stageRef.current
          .querySelectorAll<HTMLElement>("[data-idx]")
          .forEach((el) => {
            const r = el.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const d = Math.abs(cx - vx);
            if (d < bestD) {
              bestD = d;
              best = Number(el.dataset.idx);
            }
          });
        if (best !== highlight) setHighlight(best);
      }
      if (e.select) chooseFace(highlight);
    } else if (screen === "tryon") {
      if (!worn && e.wear) setWorn(true); // fallback: palm-over-face still works
      if (worn && e.capture) capturePhoto();
      if (e.wave !== 0) {
        setWorn(true);
        stepFace(e.wave as 1 | -1);
      }
      if (e.backToGallery) enterGallery();
      if (e.back) {
        if (worn) setWorn(false);
        else enterGallery();
      }
    } else if (screen === "photo") {
      if (e.back) goto("tryon");
      if (e.backToGallery) enterGallery();
    }
  };

  const currentFace = faces[faceIndex];

  return (
    <div className="app">
      <h1 className="title">{catalog.theme.siteTitle}</h1>
      {screen === "welcome" && (
        <p className="subtitle">{catalog.theme.welcomeText}</p>
      )}

      <div className="stage" ref={stageRef}>
        <video ref={videoRef} playsInline muted />
        <canvas ref={canvasRef} />
        <div className="cursor" ref={cursorRef} />

        {screen === "welcome" && (
          <div className="panel center">
            {status === "loading" ? (
              <p className="notice">Loading models &amp; camera…</p>
            ) : status === "error" ? (
              <>
                <p className="notice">{errorMsg}</p>
                <button className="btn" onClick={start}>Retry</button>
              </>
            ) : (
              <>
                <p className="notice">
                  Your video stays on <strong>your device</strong> and is never uploaded.
                </p>
                <button className="btn" onClick={start}>Start camera</button>
                <a className="link admin-link" href="?admin">⚙ Admin</a>
              </>
            )}
          </div>
        )}

        {screen === "onboarding" && (
          <div className="panel bottom">
            <div className="ob-head">
              <span className="ob-emoji">{STEPS[stepIndex].emoji}</span>
              <div>
                <div className="ob-title">
                  {STEPS[stepIndex].name} <span className="ob-arrow">→</span>{" "}
                  <span className="ob-meaning">{STEPS[stepIndex].meaning}</span>
                </div>
                <div className="ob-how">{STEPS[stepIndex].how}</div>
              </div>
              {stepDone && <span className="ob-check">✓</span>}
            </div>
            <div className="ob-track">
              {STEPS.map((s, i) => (
                <span
                  key={s.key}
                  className={`ob-pip ${i < stepIndex || (i === stepIndex && stepDone) ? "done" : ""} ${i === stepIndex ? "active" : ""}`}
                >
                  {s.emoji}
                </span>
              ))}
            </div>
            <button className="link" onClick={enterGallery}>Skip tutorial →</button>
          </div>
        )}

        {screen === "gallery" && (
          <>
            <div className="hint">Point at a face · 🤞 Cross fingers to choose</div>
            {catalog.series.length > 1 && (
              <div className="series-tabs">
                <span className="series-label">Collection:</span>
                {catalog.series.map((s, i) => (
                  <button
                    key={s.id}
                    className={`series-tab ${i === seriesIndex ? "active" : ""}`}
                    onClick={() => {
                      setSeriesIndex(i);
                      setHighlight(0);
                    }}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            )}
            <div className="gallery-strip">
              {faces.length === 0 ? (
                <div className="empty-series">No faces in this series yet</div>
              ) : (
                faces.map((f, i) => (
                  <button
                    key={f.id}
                    data-idx={i}
                    className={`thumb ${highlight === i ? "hl" : ""}`}
                    onClick={() => chooseFace(i)}
                  >
                    <img src={f.imageUrl} alt={f.title} />
                    <span>{f.title}</span>
                  </button>
                ))
              )}
            </div>
          </>
        )}

        {screen === "tryon" && (
          <>
            <div className="tryon-top">
              <button className="btn ghost" onClick={enterGallery}>← Faces</button>
              <div className="face-name">{currentFace.title}</div>
              <button className="btn ghost" onClick={() => setShowStory((v) => !v)}>
                {showStory ? "Hide" : "ℹ Story"}
              </button>
            </div>

            {showStory && (
              <div className="story">
                <strong>{currentFace.title}</strong>
                <p>{currentFace.story}</p>
                <p className="credit">{currentFace.credit}</p>
              </div>
            )}

            <div className="tryon-controls">
              <button className="btn ghost" onClick={() => stepFace(-1)}>‹</button>
              {worn ? (
                <>
                  <button className="btn" onClick={capturePhoto}>📸 Photo</button>
                  <button className="btn ghost" onClick={() => setWorn(false)}>🙂 My face</button>
                </>
              ) : (
                <span className="hint-inline">choose a different face</span>
              )}
              <button className="btn ghost" onClick={() => stepFace(1)}>›</button>
            </div>

            <div className="legend">🖐️ Wave = change mask · 👍 Thumbs-up = photo · ✊ Fist = back</div>
            {toast && <div className="toast">{toast}</div>}
          </>
        )}

        {screen === "photo" && capturedUrl && (
          <div className="photo-view">
            <img className="photo-img" src={capturedUrl} alt="Your craft face" />
            <div className="photo-actions">
              <button className="btn" onClick={downloadPhoto}>⬇ Download</button>
              <button className="btn ghost" onClick={sharePhoto}>↗ Share</button>
              <button className="btn ghost" onClick={() => goto("tryon")}>🔄 Retake</button>
              <button className="btn ghost" onClick={enterGallery}>🎭 New face</button>
            </div>
            {saved && (
              <div className="saved-msg">✓ Saved to your <strong>Downloads</strong> folder</div>
            )}
          </div>
        )}
      </div>

      {screen !== "welcome" && (
        <div className="hud">
          <span className="chip">Detected: {liveLabel}</span>
          <span className="chip">
            {voice.supported ? "🎤 Voice ready" : "🎤 Voice: Chrome/Edge only"}
          </span>
        </div>
      )}
    </div>
  );
}
