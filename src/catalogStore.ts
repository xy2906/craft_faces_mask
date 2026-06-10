import { catalog as defaultCatalog } from "./catalog";
import type { Catalog, Theme } from "./types";

// For now the catalog lives in the browser's localStorage, edited by the admin panel.
// In Phase 4 (deploy) the same shape will be served from / saved to Supabase so every
// visitor sees the same content. Nothing else in the app needs to change then.
const KEY = "craftFacesCatalog.v1";

// Ensure every face has the new eye-point anchor fields (older saved catalogs predate
// them). We give a neutral default that the admin's eye-calibrator can refine.
function migrate(c: Catalog): Catalog {
  for (const s of c.series) {
    for (const f of s.faces) {
      const a = f.anchor as any;
      if (!a || !a.eyeL || !a.eyeR) {
        f.anchor = {
          eyeL: { x: 0.4, y: 0.45 },
          eyeR: { x: 0.6, y: 0.45 },
          nose: { x: 0.5, y: 0.6 },
          scale: 1,
          offsetY: 0,
        };
      } else if (!a.nose) {
        // Add a sensible nose point below the eye midpoint for older calibrations.
        a.nose = {
          x: (a.eyeL.x + a.eyeR.x) / 2,
          y: (a.eyeL.y + a.eyeR.y) / 2 + 0.16,
        };
      }
    }
  }
  return c;
}

export function loadCatalog(): Catalog {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = migrate(JSON.parse(raw) as Catalog);
      // If the saved catalog has no series or faces, discard it and use the default.
      if (parsed.series.length === 0 || parsed.series.every((s) => s.faces.length === 0)) {
        localStorage.removeItem(KEY);
        return defaultCatalog;
      }
      return parsed;
    }
  } catch {
    localStorage.removeItem(KEY);
  }
  return defaultCatalog;
}

export function saveCatalog(c: Catalog): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
    return true;
  } catch {
    // Most likely the localStorage quota (uploaded images are large data URLs).
    return false;
  }
}

export function resetCatalog() {
  localStorage.removeItem(KEY);
}

// Push the theme into CSS variables so color/branding edits take effect live.
export function applyTheme(t: Theme) {
  const r = document.documentElement.style;
  r.setProperty("--accent", t.primaryColor);
  r.setProperty("--accent-2", t.secondaryColor);
  r.setProperty("--bg", t.backgroundColor);
  r.setProperty("--bg-2", t.backgroundColor);
  r.setProperty("--text", t.textColor);
}
