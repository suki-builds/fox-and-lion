'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';

// A world map of approved companies at their headquarters, in an accordion.
// The background (public/world-map.svg) is a plain longitude/latitude grid, so
// a company's position is simple arithmetic. Pins that would overlap are
// grouped; choosing a group zooms in, and at full zoom lists its companies.
const MAX_ZOOM = 16;
const CELL = 36; // pixels: pins closer than this are grouped

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const position = (c) => ({ x: (Number(c.hq_lng) + 180) / 360, y: (90 - Number(c.hq_lat)) / 180 });
// Keeps the visible window on the map.
const bounded = ({ zoom, x, y }) => ({ zoom, x: clamp(x, 0.5 / zoom, 1 - 0.5 / zoom), y: clamp(y, 0.5 / zoom, 1 - 0.5 / zoom) });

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
  const drag = useRef(null);

  const onMap = companies.filter((c) => c.hq_lat != null && c.hq_lng != null);
  if (onMap.length === 0) return null;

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

  function onPointerDown(e) {
    if (e.target.closest('button, a, .company-map__bubble')) return;
    drag.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e) {
    const from = drag.current;
    if (!from) return;
    setView((v) => bounded({ zoom: v.zoom, x: from.x - (e.clientX - from.px) / (width * v.zoom), y: from.y - (e.clientY - from.py) / (height * v.zoom) }));
  }

  const bubbleAt = open && onScreen(open.x, open.y);

  return (
    <details
      className="company-map"
      onToggle={(e) => e.currentTarget.open && setWidth(stage.current.clientWidth || 1000)}
    >
      <summary>World map of company headquarters</summary>
      <div className="company-map__tools">
        <button type="button" onClick={() => zoomTo(view.zoom * 2)} disabled={view.zoom >= MAX_ZOOM}>Zoom in</button>
        <button type="button" onClick={() => zoomTo(view.zoom / 2)} disabled={view.zoom <= 1}>Zoom out</button>
        <button type="button" onClick={() => zoomTo(1, 0.5, 0.5)}>Whole world</button>
        <span>{onMap.length} of {companies.length} companies placed</span>
      </div>
      <div
        ref={stage}
        className="company-map__stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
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
