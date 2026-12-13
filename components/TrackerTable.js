'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { createClient } from '../lib/supabase/client';
import {
  EVENT_COLUMNS,
  TRACKER_PAGE_SIZE,
  countryName,
  formatAmount,
  formatEventDate,
  subtypeLabel,
  typeLabel,
} from '../lib/tracker';

// The searchable table. The first page is rendered on the server (so it is
// in the HTML), and every later search, filter or "Load more" reads the
// tracker_public_events view directly from the browser, so the page itself
// stays static.
export default function TrackerTable({ initialRows, initialTotal, options }) {
  const [rows, setRows] = useState(initialRows);
  const [total, setTotal] = useState(initialTotal);
  const [search, setSearch] = useState('');
  const [country, setCountry] = useState('all');
  const [sector, setSector] = useState('all');
  const [type, setType] = useState('all');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // What the table currently shows, so the effect below only fetches when
  // the search or a filter actually changed (not on first render, and not on
  // the extra effect run React makes in development).
  const shownKey = useRef(JSON.stringify(['', 'all', 'all', 'all']));
  const requestId = useRef(0);

  async function fetchPage(offset) {
    const supabase = createClient();
    let query = supabase
      .from('tracker_public_events')
      .select(EVENT_COLUMNS, { count: 'exact' })
      .order('event_date', { ascending: false, nullsFirst: false })
      .range(offset, offset + TRACKER_PAGE_SIZE - 1);
    if (country !== 'all') query = query.eq('country', country);
    if (sector !== 'all') query = query.eq('sector', sector);
    if (type !== 'all') query = query.eq('type', type);
    // Lower-cased, with the characters that mean something in a PostgREST
    // filter removed, so a search for "Smith, Jones" or "(x)" is plain text.
    const term = search.replace(/[,()*%\\_"]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    if (term) query = query.ilike('search_text', `%${term}%`);
    return query;
  }

  // New search or filter: start again from the first page.
  useEffect(() => {
    const key = JSON.stringify([search, country, sector, type]);
    if (key === shownKey.current) return undefined;
    const id = ++requestId.current;
    const timer = setTimeout(async () => {
      setLoading(true);
      setFailed(false);
      const { data, count, error } = await fetchPage(0);
      if (id !== requestId.current) return;
      setLoading(false);
      if (error) {
        setFailed(true);
        return;
      }
      shownKey.current = key;
      setRows(data || []);
      setTotal(count || 0);
    }, search ? 300 : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, country, sector, type]);

  async function loadMore() {
    const id = ++requestId.current;
    setLoading(true);
    setFailed(false);
    const { data, error } = await fetchPage(rows.length);
    if (id !== requestId.current) return;
    setLoading(false);
    if (error) {
      setFailed(true);
      return;
    }
    setRows((prev) => [...prev, ...(data || [])]);
  }

  return (
    <div className="jobs-board">
      <div className="jobs-board__filters">
        <div className="jobs-board__filter">
          <label htmlFor="tracker-search">Search</label>
          <input
            id="tracker-search"
            type="search"
            className="jobs-board__select"
            placeholder="Company or investor"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="jobs-board__filter">
          <label htmlFor="tracker-country">Country</label>
          <select id="tracker-country" className="jobs-board__select" value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="all">All countries</option>
            {options.countries.map((code) => (
              <option key={code} value={code}>{countryName(code)}</option>
            ))}
          </select>
        </div>
        <div className="jobs-board__filter">
          <label htmlFor="tracker-sector">Sector</label>
          <select id="tracker-sector" className="jobs-board__select" value={sector} onChange={(e) => setSector(e.target.value)}>
            <option value="all">All sectors</option>
            {options.sectors.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <div className="jobs-board__filter">
          <label htmlFor="tracker-type">Event type</label>
          <select id="tracker-type" className="jobs-board__select" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="all">All events</option>
            {options.types.map((t) => (
              <option key={t} value={t}>{typeLabel(t) || t}</option>
            ))}
          </select>
        </div>
      </div>

      <p className="jobs-board__count" aria-live="polite">
        {loading ? 'Loading…' : `${total.toLocaleString('en-GB')} ${total === 1 ? 'entry' : 'entries'}`}
      </p>
      {failed && <p className="jobs-board__empty">Couldn’t load the tracker. Please try again.</p>}

      <div className="tracker-table__wrap">
        <table className="tracker-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Company</th>
              <th>Country</th>
              <th>Sector</th>
              <th>Event</th>
              <th className="tracker-table__num">Amount</th>
              <th>Investors / counterparties</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{formatEventDate(row.event_date)}</td>
                <td>
                  {row.company_slug ? (
                    <Link prefetch={false} href={`/companies/${row.company_slug}`}>{row.company_name}</Link>
                  ) : (
                    row.company_name
                  )}
                </td>
                <td>{countryName(row.country)}</td>
                {row.sanctioned ? (
                  <td colSpan={5}><span className="tracker-table__flag">Sanctioned</span></td>
                ) : (
                  <>
                    <td>{row.sector}</td>
                    <td>
                      {typeLabel(row.type)}
                      {row.subtype ? ` · ${subtypeLabel(row.subtype)}` : ''}
                    </td>
                    <td className="tracker-table__num">{formatAmount(row.amount, row.currency, row.amount_is_ceiling)}</td>
                    <td>{(row.parties || []).map((p) => p.name).join(', ')}</td>
                    <td>
                      {row.source_url ? (
                        <a href={row.source_url} target="_blank" rel="noopener noreferrer">
                          {row.source_title || 'Source'}
                        </a>
                      ) : null}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!loading && rows.length === 0 && !failed && <p className="jobs-board__empty">No entries match.</p>}
      {rows.length < total && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: '1.5rem' }}>
          <button type="button" className="load-more-button" onClick={loadMore} disabled={loading}>
            Load more
          </button>
        </div>
      )}
    </div>
  );
}
