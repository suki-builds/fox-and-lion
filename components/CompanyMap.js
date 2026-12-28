'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

// A world map of approved companies at their headquarters, in an accordion.
// The background (public/world-map.svg) is a plain longitude/latitude grid, so
// a company's position is simple arithmetic. Pins that would overlap are
// grouped; choosing a group zooms in, and at full zoom lists its companies.
const MAX_ZOOM = 16;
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

function Logo({ company }) {
  return company.logo_url ? (
    <img src={company.logo_url} alt="" width="300" height="300" loading="lazy" draggable="false" />
  ) : (
    <span className="company-map__initials" aria-hidden="true">{company.name.slice(0, 2).toUpperCase()}</span>
  );
}

export default function CompanyMap({ companies }) {
  const [view, setView] = useState({ zoom: 1, x: 0.5, y: 0.5 });
  const [width, setWidth] = useState(1000);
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
      const factor = Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.002));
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
  if (!hasMap) return null;

  const height = width / 2;
  const groups = new Map();
  for (const company of onMap) {
    const p = position(company);
    const key = `${Math.floor((p.x * width * view.zoom) / CELL)}:${Math.floor((p.y * height * view.zoom) / CELL)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ company, ...p });
  }

  const onScreen = (x, y) => ({ left: (x - view.x) * view.zoom + 0.5, top: (y - view.y) * view.zoom + 0.5 });

  function zoomTo(zoom, x = view.x, y = view.y) {
    setOpen(null);
    setView(bounded({ zoom: clamp(zoom, 1, MAX_ZOOM), x, y }));
  }

  function choose(members, x, y) {
    if (members.length > 1 && view.zoom < MAX_ZOOM) zoomTo(view.zoom * 2, x, y);
    else setOpen({ companies: members.map((m) => m.company), x, y });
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
    <details
      className="company-map"
      onToggle={(e) => e.currentTarget.open && setWidth(stage.current.clientWidth || 1000)}
    >
      <summary>Map</summary>
      <div className="company-map__tools">
        <button type="button" onClick={() => zoomTo(view.zoom * 2)} disabled={view.zoom >= MAX_ZOOM}>Zoom in</button>
        <button type="button" onClick={() => zoomTo(view.zoom / 2)} disabled={view.zoom <= 1}>Zoom out</button>
        <button type="button" onClick={() => zoomTo(1, 0.5, 0.5)}>Whole world</button>
      </div>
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
        <img
          className="company-map__world"
          src="/world-map.svg"
          loading="lazy"
          alt=""
          draggable="false"
          style={{ width: `${view.zoom * 100}%`, left: `${(0.5 - view.x * view.zoom) * 100}%`, top: `${(0.5 - view.y * view.zoom) * 100}%` }}
        />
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
