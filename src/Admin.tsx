import { useEffect, useRef, useState } from "react";
import { loadCatalog, saveCatalog, resetCatalog, applyTheme } from "./catalogStore";
import type { Anchor, Catalog, Face, Series, Point } from "./types";

// NOTE: this is a simple client-side gate for local use. Real authentication (so only
// you can edit the live site) arrives with Supabase in the deploy phase.
const ADMIN_PASSWORD = "craft-admin";

const newId = () =>
  (crypto as any).randomUUID?.() ?? `id-${Date.now()}-${Math.random()}`;

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

// Estimate eye positions for a freshly uploaded mask: find the artwork's content box
// (ignoring transparent + near-white padding) and place two eye dots near its middle.
// A good starting guess — the user fine-tunes by dragging in the eye editor.
async function estimateEyes(
  url: string
): Promise<{ eyeL: Point; eyeR: Point; nose: Point }> {
  const fallback = {
    eyeL: { x: 0.4, y: 0.45 },
    eyeR: { x: 0.6, y: 0.45 },
    nose: { x: 0.5, y: 0.6 },
  };
  try {
    const img = await loadImage(url);
    const w = Math.min(img.naturalWidth || 300, 300);
    const h = Math.round(((img.naturalHeight || 300) * w) / (img.naturalWidth || 300));
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = 0, maxY = 0, found = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const a = data[i + 3];
        const near = data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240;
        if (a > 40 && !near) {
          found = true;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (!found) return fallback;
    const cx = (minX + maxX) / 2 / w;
    const cy = (minY + maxY) / 2 / h;
    const half = ((maxX - minX) / w) * 0.16;
    const noseDrop = ((maxY - minY) / h) * 0.22;
    return {
      eyeL: { x: cx - half, y: cy },
      eyeR: { x: cx + half, y: cy },
      nose: { x: cx, y: cy + noseDrop },
    };
  } catch {
    return fallback;
  }
}

export default function Admin() {
  const [unlocked, setUnlocked] = useState(false);
  const [pw, setPw] = useState("");
  const [cat, setCat] = useState<Catalog>(() => loadCatalog());
  const [status, setStatus] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ si: number; fi: number } | null>(null);

  // Live-preview theme edits.
  useEffect(() => {
    applyTheme(cat.theme);
  }, [cat.theme]);

  function update(mutator: (draft: Catalog) => void) {
    setCat((prev) => {
      const draft: Catalog = structuredClone(prev);
      mutator(draft);
      return draft;
    });
  }

  function flash(msg: string) {
    setStatus(msg);
    window.setTimeout(() => setStatus((s) => (s === msg ? null : s)), 2500);
  }

  function save() {
    if (saveCatalog(cat)) flash("✓ Saved. Reload the app to see changes.");
    else
      flash(
        "⚠ Storage full — too many large images for browser storage. (Supabase removes this limit at deploy.)"
      );
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(cat, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "catalog.json";
    a.click();
  }

  function reset() {
    if (!confirm("Reset everything to the built-in default catalog?")) return;
    resetCatalog();
    setCat(loadCatalog());
    flash("Reset to default.");
  }

  async function addFace(seriesIdx: number, file: File) {
    const url = await fileToDataUrl(file);
    const eyes = await estimateEyes(url);
    update((d) => {
      const face: Face = {
        id: newId(),
        title: file.name.replace(/\.[^.]+$/, ""),
        imageUrl: url,
        story: "",
        artist: "",
        credit: "",
        anchor: { ...eyes, scale: 1, offsetY: 0 },
      };
      d.series[seriesIdx].faces.push(face);
    });
    flash("Face added — open “👁 Eyes” to line up the eye-holes.");
  }

  if (!unlocked) {
    return (
      <div className="admin-gate">
        <h1 className="title">Craft Faces · Admin</h1>
        <input
          className="adm-input"
          type="password"
          placeholder="Admin password"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && setUnlocked(pw === ADMIN_PASSWORD)}
        />
        <button className="btn" onClick={() => setUnlocked(pw === ADMIN_PASSWORD)}>
          Unlock
        </button>
        {pw && pw !== ADMIN_PASSWORD && <p className="notice">Wrong password.</p>}
        <a className="link" href="./">← Back to app</a>
      </div>
    );
  }

  return (
    <div className="admin">
      <header className="adm-bar">
        <h1 className="title" style={{ fontSize: 22 }}>Admin</h1>
        <div className="adm-actions">
          <button className="btn" onClick={save}>💾 Save</button>
          <button className="btn ghost" onClick={exportJson}>⬇ Export JSON</button>
          <button className="btn ghost" onClick={reset}>↺ Reset</button>
          <a className="btn ghost" href="./">← App</a>
        </div>
      </header>
      {status && <div className="adm-status">{status}</div>}

      {/* Appearance */}
      <section className="adm-card">
        <h2>Appearance</h2>
        <label className="adm-field">
          <span>Site title</span>
          <input
            className="adm-input"
            value={cat.theme.siteTitle}
            onChange={(e) => update((d) => (d.theme.siteTitle = e.target.value))}
          />
        </label>
        <label className="adm-field">
          <span>Welcome text</span>
          <input
            className="adm-input"
            value={cat.theme.welcomeText}
            onChange={(e) => update((d) => (d.theme.welcomeText = e.target.value))}
          />
        </label>
        <div className="adm-colors">
          {([
            ["primaryColor", "Accent"],
            ["secondaryColor", "Accent 2"],
            ["backgroundColor", "Background"],
            ["textColor", "Text"],
          ] as const).map(([key, label]) => (
            <label key={key} className="adm-color">
              <span>{label}</span>
              <input
                type="color"
                value={cat.theme[key]}
                onChange={(e) => update((d) => (d.theme[key] = e.target.value))}
              />
            </label>
          ))}
        </div>
      </section>

      {/* Series + faces */}
      {cat.series.map((series, si) => (
        <SeriesEditor
          key={series.id}
          series={series}
          onChange={(fn) => update((d) => fn(d.series[si]))}
          onDelete={() =>
            confirm(`Delete series “${series.name}”?`) &&
            update((d) => d.series.splice(si, 1))
          }
          onAddFace={(file) => addFace(si, file)}
          onEditEyes={(fi) => setEditing({ si, fi })}
        />
      ))}

      <button
        className="btn ghost"
        onClick={() =>
          update((d) =>
            d.series.push({
              id: newId(),
              name: "New series",
              description: "",
              faces: [],
            })
          )
        }
      >
        + Add series
      </button>

      <p className="notice adm-foot">
        Changes are stored in this browser. Click <strong>Save</strong>, then reload the
        app. (When we deploy with Supabase, edits will publish to the live site for
        everyone, with proper login.)
      </p>

      {editing && cat.series[editing.si]?.faces[editing.fi] && (
        <EyeEditor
          face={cat.series[editing.si].faces[editing.fi]}
          onChange={(fn) =>
            update((d) => fn(d.series[editing.si].faces[editing.fi].anchor))
          }
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function SeriesEditor({
  series,
  onChange,
  onDelete,
  onAddFace,
  onEditEyes,
}: {
  series: Series;
  onChange: (fn: (s: Series) => void) => void;
  onDelete: () => void;
  onAddFace: (file: File) => void;
  onEditEyes: (fi: number) => void;
}) {
  return (
    <section className="adm-card">
      <div className="adm-series-head">
        <input
          className="adm-input"
          value={series.name}
          onChange={(e) => onChange((s) => (s.name = e.target.value))}
        />
        <button className="btn ghost danger" onClick={onDelete}>Delete series</button>
      </div>
      <input
        className="adm-input"
        placeholder="Series description"
        value={series.description}
        onChange={(e) => onChange((s) => (s.description = e.target.value))}
      />

      <div className="adm-faces">
        {series.faces.map((face, fi) => (
          <div key={face.id} className="adm-face">
            <img src={face.imageUrl} alt="" />
            <div className="adm-face-fields">
              <input
                className="adm-input"
                placeholder="Title"
                value={face.title}
                onChange={(e) => onChange((s) => (s.faces[fi].title = e.target.value))}
              />
              <textarea
                className="adm-input"
                placeholder="Story / cultural context"
                rows={2}
                value={face.story}
                onChange={(e) => onChange((s) => (s.faces[fi].story = e.target.value))}
              />
              <input
                className="adm-input"
                placeholder="Artist"
                value={face.artist}
                onChange={(e) => onChange((s) => (s.faces[fi].artist = e.target.value))}
              />
              <input
                className="adm-input"
                placeholder="Credit / license"
                value={face.credit}
                onChange={(e) => onChange((s) => (s.faces[fi].credit = e.target.value))}
              />
              <label className="adm-slider">
                Size {face.anchor.scale.toFixed(2)}
                <input
                  type="range" min={0.6} max={1.6} step={0.02}
                  value={face.anchor.scale}
                  onChange={(e) =>
                    onChange((s) => (s.faces[fi].anchor.scale = Number(e.target.value)))
                  }
                />
              </label>
              <label className="adm-slider">
                Vertical {face.anchor.offsetY.toFixed(2)}
                <input
                  type="range" min={-0.3} max={0.3} step={0.01}
                  value={face.anchor.offsetY}
                  onChange={(e) =>
                    onChange((s) => (s.faces[fi].anchor.offsetY = Number(e.target.value)))
                  }
                />
              </label>
              <div className="adm-face-actions">
                <button className="btn" onClick={() => onEditEyes(fi)}>👁 Eyes</button>
                <button className="btn ghost" disabled={fi === 0}
                  onClick={() => onChange((s) => { const [f] = s.faces.splice(fi, 1); s.faces.splice(fi - 1, 0, f); })}>↑</button>
                <button className="btn ghost" disabled={fi === series.faces.length - 1}
                  onClick={() => onChange((s) => { const [f] = s.faces.splice(fi, 1); s.faces.splice(fi + 1, 0, f); })}>↓</button>
                <button className="btn ghost danger"
                  onClick={() => onChange((s) => s.faces.splice(fi, 1))}>Delete</button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <label className="btn upload">
        + Add face (image)
        <input
          type="file"
          accept="image/png,image/svg+xml,image/jpeg,image/webp"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onAddFace(file);
            e.target.value = "";
          }}
        />
      </label>
    </section>
  );
}

function EyeEditor({
  face,
  onChange,
  onClose,
}: {
  face: Face;
  onChange: (fn: (a: Anchor) => void) => void;
  onClose: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<null | "L" | "R" | "N">(null);

  function place(which: "L" | "R" | "N", clientX: number, clientY: number) {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r) return;
    const p: Point = {
      x: Math.min(1, Math.max(0, (clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (clientY - r.top) / r.height)),
    };
    onChange((a) => {
      if (which === "L") a.eyeL = p;
      else if (which === "R") a.eyeR = p;
      else a.nose = p;
    });
  }

  return (
    <div
      className="eye-modal"
      onClick={onClose}
      onMouseUp={() => setDrag(null)}
      onMouseMove={(e) => drag && place(drag, e.clientX, e.clientY)}
    >
      <div className="eye-panel" onClick={(e) => e.stopPropagation()}>
        <h2>Line up the eyes &amp; nose</h2>
        <p className="notice">
          Drag the dots onto the mask — <span className="eye-key l">●</span> left eye,{" "}
          <span className="eye-key r">●</span> right eye,{" "}
          <span className="eye-key n">●</span> nose.
        </p>
        <div
          className="eye-img-box"
          ref={boxRef}
          onMouseDown={(e) => {
            const r = boxRef.current!.getBoundingClientRect();
            const px = (e.clientX - r.left) / r.width;
            const py = (e.clientY - r.top) / r.height;
            const d = (p: Point) => Math.hypot(px - p.x, py - p.y);
            const dists: [("L" | "R" | "N"), number][] = [
              ["L", d(face.anchor.eyeL)],
              ["R", d(face.anchor.eyeR)],
              ["N", d(face.anchor.nose)],
            ];
            dists.sort((m, n) => m[1] - n[1]);
            const which = dists[0][0];
            setDrag(which);
            place(which, e.clientX, e.clientY);
          }}
        >
          <img src={face.imageUrl} alt="" draggable={false} />
          <span
            className="eye-dot l"
            style={{ left: `${face.anchor.eyeL.x * 100}%`, top: `${face.anchor.eyeL.y * 100}%` }}
            onMouseDown={(e) => {
              e.stopPropagation();
              setDrag("L");
            }}
          />
          <span
            className="eye-dot r"
            style={{ left: `${face.anchor.eyeR.x * 100}%`, top: `${face.anchor.eyeR.y * 100}%` }}
            onMouseDown={(e) => {
              e.stopPropagation();
              setDrag("R");
            }}
          />
          <span
            className="eye-dot n"
            style={{ left: `${face.anchor.nose.x * 100}%`, top: `${face.anchor.nose.y * 100}%` }}
            onMouseDown={(e) => {
              e.stopPropagation();
              setDrag("N");
            }}
          />
        </div>
        <button className="btn" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}
