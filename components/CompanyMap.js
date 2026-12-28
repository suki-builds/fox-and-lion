'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

// A world map of approved companies at their headquarters, in an accordion.
// The background is a plain longitude/latitude grid, so a company's position is
// simple arithmetic. It is drawn on a canvas (WorldCanvas) to stay sharp at any
// zoom. Pins that would overlap are grouped; choosing a group zooms in, or lists
// its companies if zooming can't separate them.
const MAX_ZOOM = 128;
const CELL = 36; // pixels: pins closer than this are grouped
const DRAG_START = 5; // pixels: less movement than this is still a click or tap

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const position = (c) => ({ x: (Number(c.hq_lng) + 180) / 360, y: (90 - Number(c.hq_lat)) / 180 });
// Keeps the visible window on the map.
const bounded = ({ zoom, x, y }) => ({ zoom, x: clamp(x, 0.5 / zoom, 1 - 0.5 / zoom), y: clamp(y, 0.5 / zoom, 1 - 0.5 / zoom) });

// Zooms by `factor` and pans so that the map point at `from` ends up at `to`.
// Both are positions inside the visible window, from 0 to 1.
function moved(view, from, to, factor = 1) {
  const zoom = clamp(view.zoom * factor, 1, MAX_ZOOM);
  return bounded({
    zoom,
    x: view.x + (from.x - 0.5) / view.zoom - (to.x - 0.5) / zoom,
    y: view.y + (from.y - 0.5) / view.zoom - (to.y - 0.5) / zoom,
  });
}

// The centre of the fingers (or the mouse) and how far apart two fingers are.
function gesture(points) {
  const [a, b = a] = points;
  return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
}

const DETAIL_FROM = 6; // zoom at which the detailed coastlines take over

// Coastlines and borders (Natural Earth, public domain). Each ring is stored as
// its bounding box, its first point, then steps, in a 200000 x 100000 world.
const downloads = {};
function loadRings(name) {
  downloads[name] ||= fetch(`/map/world-${name}.json`)
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((rings) => rings.map((r) => {
      const path = new Path2D();
      let x = r[4];
      let y = r[5];
      path.moveTo(x, y);
      for (let i = 6; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; path.lineTo(x, y); }
      path.closePath();
      return { left: r[0], top: r[1], right: r[2], bottom: r[3], path };
    }))
    .catch((error) => { delete downloads[name]; throw error; });
  return downloads[name];
}

// Nothing is downloaded until the map is opened, and the large detailed file
// only once someone zooms in.
function WorldCanvas({ view, width }) {
  const canvas = useRef(null);
  const [coarse, setCoarse] = useState(null);
  const [detail, setDetail] = useState(null);
  const shown = width > 0;
  const close = shown && view.zoom >= DETAIL_FROM;

  useEffect(() => { if (shown) loadRings('50m').then(setCoarse, () => {}); }, [shown]);
  useEffect(() => { if (close) loadRings('10m').then(setDetail, () => {}); }, [close]);

  useEffect(() => {
    const rings = (close && detail) || coarse;
    const el = canvas.current;
    if (!rings || !shown) return;
    const ratio = window.devicePixelRatio || 1;
    const w = Math.round(width * ratio);
    const h = Math.round(w / 2);
    if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
    const scale = (w * view.zoom) / 200000;
    const left = view.x * 200000 - w / scale / 2;
    const top = view.y * 100000 - h / scale / 2;
    const ctx = el.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
    ctx.fillStyle = '#232734';
    ctx.strokeStyle = '#5a6178';
    ctx.lineWidth = (0.8 * ratio) / scale;
    ctx.lineJoin = 'round';
    for (const ring of rings) {
      if (ring.right < left || ring.left > left + w / scale || ring.bottom < top || ring.top > top + h / scale) continue;
      ctx.fill(ring.path);
      ctx.stroke(ring.path);
    }
  }, [view, width, shown, close, coarse, detail]);

  return <canvas ref={canvas} className="company-map__world" aria-hidden="true" />;
}

function Logo({ company }) {
  return company.logo_url ? (
    <img src={company.logo_url} alt="" width="300" height="300" loading="lazy" draggable="false" />
  ) : (
    <span className="company-map__initials" aria-hidden="true">{company.name.slice(0, 2).toUpperCase()}</span>
  );
}

export default function CompanyMap({ companies }) {
  const [view, setView] = useState({ zoom: 1, x: 0.5, y: 0.5 });
  const [width, setWidth] = useState(0); // 0 while the accordion is closed
  const [open, setOpen] = useState(null); // companies shown in the bubble
  const stage = useRef(null);
  const pointers = useRef(new Map()); // fingers or mouse button currently down
  const dragged = useRef(false); // true once a press has become a drag or pinch
  const zoomNow = useRef(1);
  zoomNow.current = view.zoom;

  const onMap = companies.filter((c) => c.hq_lat != null && c.hq_lng != null);
  const hasMap = onMap.length > 0;

  // Scroll to zoom, towards the cursor. Added by hand because React's wheel
  // listener can't stop the page scrolling. At either zoom limit the page
  // scrolls as usual, so the map never traps it.
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    function onWheel(e) {
      // A trackpad pinch arrives as a ctrl+wheel with much smaller steps.
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
      const factor = Math.exp(-delta * (e.ctrlKey ? 0.015 : 0.003));
      const zoom = zoomNow.current;
      if (!e.ctrlKey && ((factor < 1 && zoom <= 1) || (factor > 1 && zoom >= MAX_ZOOM))) return;
      e.preventDefault();
      const box = el.getBoundingClientRect();
      const at = { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
      zoomNow.current = clamp(zoom * factor, 1, MAX_ZOOM);
      setView((v) => moved(v, at, at, factor));
    }
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [hasMap]);

  // Follows the map's size as it opens, and as the window or phone turns.
  useEffect(() => {
    if (!stage.current) return undefined;
    const watch = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    watch.observe(stage.current);
    return () => watch.disconnect();
  }, [hasMap]);

  if (!hasMap) return null;

  const groups = new Map();
  const height = width / 2;
  for (const company of width ? onMap : []) {
    const p = position(company);
    const key = `${Math.floor((p.x * width * view.zoom) / CELL)}:${Math.floor((p.y * height * view.zoom) / CELL)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ company, ...p });
  }

  const onScreen = (x, y) => ({ left: (x - view.x) * view.zoom + 0.5, top: (y - view.y) * view.zoom + 0.5 });

  function choose(members, x, y) {
    const samePlace = members.every((m) => m.x === members[0].x && m.y === members[0].y);
    if (samePlace || view.zoom >= MAX_ZOOM) {
      setOpen({ companies: members.map((m) => m.company), x, y });
      return;
    }
    setOpen(null);
    setView(bounded({ zoom: Math.min(MAX_ZOOM, view.zoom * 4), x, y }));
  }

  // A drag may start anywhere, logos included: on a phone they cover much of
  // the map. The pointer is only captured once it moves, so taps still click.
  function onPointerDown(e) {
    if (e.isPrimary) {
      pointers.current.clear();
      dragged.current = false;
    }
    if (e.button !== 0 || e.target.closest('.company-map__bubble')) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  function onPointerMove(e) {
    const down = pointers.current;
    const from = down.get(e.pointerId);
    if (!from) return;
    if (e.pointerType === 'mouse' && e.buttons === 0) { down.delete(e.pointerId); return; }
    if (!dragged.current && down.size === 1 && Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_START) return;
    dragged.current = true;
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);

    const before = gesture([...down.values()]);
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = gesture([...down.values()]);
    const box = e.currentTarget.getBoundingClientRect();
    const inBox = (g) => ({ x: (g.cx - box.left) / box.width, y: (g.cy - box.top) / box.height });
    const factor = before.spread && after.spread ? after.spread / before.spread : 1;
    setView((v) => moved(v, inBox(before), inBox(after), factor));
  }

  const release = (e) => { pointers.current.delete(e.pointerId); };

  // Letting go at the end of a drag must not also open the logo underneath.
  function onClickCapture(e) {
    if (!dragged.current || e.detail === 0) return; // detail 0 = keyboard
    e.preventDefault();
    e.stopPropagation();
  }

  const bubbleAt = open && onScreen(open.x, open.y);

  return (
    <details className="company-map">
      <summary>Map</summary>
      <div
        ref={stage}
        className="company-map__stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
        onClickCapture={onClickCapture}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(null)}
      >
        <WorldCanvas view={view} width={width} />
        {[...groups.values()].map((members) => {
          const x = members.reduce((sum, m) => sum + m.x, 0) / members.length;
          const y = members.reduce((sum, m) => sum + m.y, 0) / members.length;
          const at = onScreen(x, y);
          if (at.left < 0 || at.left > 1 || at.top < 0 || at.top > 1) return null;
          const [first] = members;
          return (
            <button
              key={first.company.slug}
              type="button"
              className="company-map__pin"
              style={{ left: `${at.left * 100}%`, top: `${at.top * 100}%` }}
              aria-label={members.length > 1 ? `${members.length} companies` : first.company.name}
              onClick={() => choose(members, x, y)}
            >
              <Logo company={first.company} />
              {members.length > 1 && <span className="company-map__count">{members.length}</span>}
            </button>
          );
        })}
        {open && (
          <div
            className={`company-map__bubble${bubbleAt.top > 0.5 ? ' company-map__bubble--above' : ''}`}
            style={{ left: `${clamp(bubbleAt.left, 0.2, 0.8) * 100}%`, top: `${bubbleAt.top * 100}%` }}
          >
            <button type="button" className="company-map__close" onClick={() => setOpen(null)} aria-label="Close">×</button>
            <ul>
              {open.companies.map((company) => (
                <li key={company.slug}>
                  <Link prefetch={false} href={`/companies/${company.slug}`}>
                    <Logo company={company} />
                    <strong>{company.name}</strong>
                  </Link>
                  {company.product_category && <span>{company.product_category}</span>}
                  {company.hq_city && <span>{company.hq_city}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}
