'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import CompanyLogo from './CompanyLogo';

const PAGE_SIZE = 30;

// Query param names, kept short since they end up in the visible URL.
const FILTER_PARAMS = {
  company: 'company',
  roleType: 'role',
  country: 'country',
  workplaceType: 'workplace',
};

function formatDate(iso) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

// Filters live in the URL's query string, not local state - a plain
// useState reset to its defaults every time this component remounted,
// which happens whenever a visitor filters, clicks into a job, then
// presses the browser's back button (a fresh navigation back to /careers,
// not the same component instance). Query params survive that because
// they're part of the page's own history entry: router.replace() below
// updates the current entry as filters change, so going back from the job
// detail page returns to exactly that URL, filters included. Shareable
// filtered links are a free side effect of the same fix.
export default function JobsBoard({ jobs: firstJobs, total, companies, options }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const company = searchParams.get(FILTER_PARAMS.company) || 'all';
  const roleType = searchParams.get(FILTER_PARAMS.roleType) || 'all';
  const country = searchParams.get(FILTER_PARAMS.country) || 'all';
  const workplaceType = searchParams.get(FILTER_PARAMS.workplaceType) || 'all';
  // No UI control for this anymore (sort dropdown hidden) - always newest.
  const sort = 'newest';
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const { roleTypes, countries, workplaceTypes } = options;

  // The page arrives with the first PAGE_SIZE roles. The full list is fetched
  // once, when a filter is in use or "Load more" is pressed.
  const [allJobs, setAllJobs] = useState(null);
  const [failed, setFailed] = useState(false);
  const filtering = [company, roleType, country, workplaceType].some((value) => value !== 'all');
  const complete = allJobs !== null || firstJobs.length >= total;
  const jobs = allJobs || firstJobs;
  const needsAll = !complete && (filtering || visibleCount > firstJobs.length) && !failed;

  useEffect(() => {
    if (!needsAll) return;
    fetch('/api/job-items')
      .then((response) => {
        if (!response.ok) throw new Error(response.status);
        return response.json();
      })
      .then(setAllJobs)
      .catch(() => setFailed(true));
  }, [needsAll]);

  // Filtering only the first batch would show wrong results, so wait.
  const waiting = filtering && !complete;

  const filtered = useMemo(() => {
    let list = jobs;
    if (company !== 'all') list = list.filter((job) => job.companySlug === company);
    if (roleType !== 'all') list = list.filter((job) => job.roleType === roleType);
    if (country !== 'all') {
      list = list.filter((job) => job.locations.some((loc) => loc.country === country));
    }
    if (workplaceType !== 'all') list = list.filter((job) => job.workplaceType === workplaceType);

    const sorted = [...list];
    if (sort === 'newest') {
      sorted.sort((a, b) => (b.postedAt || '').localeCompare(a.postedAt || ''));
    } else if (sort === 'company') {
      sorted.sort((a, b) => a.company.localeCompare(b.company) || a.title.localeCompare(b.title));
    } else if (sort === 'title') {
      sorted.sort((a, b) => a.title.localeCompare(b.title));
    }
    return sorted;
  }, [jobs, company, roleType, country, workplaceType, sort]);

  const visible = waiting ? [] : filtered.slice(0, visibleCount);
  const matching = complete || filtering ? filtered.length : total;

  function updateFilter(paramName) {
    return (event) => {
      const value = event.target.value;
      const params = new URLSearchParams(searchParams.toString());
      if (value === 'all') {
        params.delete(paramName);
      } else {
        params.set(paramName, value);
      }
      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
      setVisibleCount(PAGE_SIZE);
      setFailed(false);
    };
  }

  return (
    <>
      <div className="jobs-board__filters">
        <div className="jobs-board__filter">
          <label htmlFor="filter-company">Company</label>
          <select
            id="filter-company"
            className="jobs-board__select"
            value={company}
            onChange={updateFilter(FILTER_PARAMS.company)}
          >
            <option value="all">All companies</option>
            {companies.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="jobs-board__filter">
          <label htmlFor="filter-role">Role type</label>
          <select
            id="filter-role"
            className="jobs-board__select"
            value={roleType}
            onChange={updateFilter(FILTER_PARAMS.roleType)}
          >
            <option value="all">All role types</option>
            {roleTypes.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>

        <div className="jobs-board__filter">
          <label htmlFor="filter-country">Country</label>
          <select
            id="filter-country"
            className="jobs-board__select"
            value={country}
            onChange={updateFilter(FILTER_PARAMS.country)}
          >
            <option value="all">All countries</option>
            {countries.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="jobs-board__filter">
          <label htmlFor="filter-workplace">Workplace</label>
          <select
            id="filter-workplace"
            className="jobs-board__select"
            value={workplaceType}
            onChange={updateFilter(FILTER_PARAMS.workplaceType)}
          >
            <option value="all">All workplace types</option>
            {workplaceTypes.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="jobs-board__count">
        {waiting ? (failed ? 'Couldn’t load the roles. Please refresh the page.' : 'Loading…') : `Showing ${visible.length} of ${matching} open roles`}
      </p>

      <div className="jobs-board__list">
        {!waiting && visible.length === 0 && (
          <p className="jobs-board__empty">No roles match those filters.</p>
        )}
        {visible.map((job) => (
          <Link prefetch={false}
            href={`/careers/${job.companySlug}/${job.platformId}`}
            className="job-row"
            key={job.id}
          >
            <CompanyLogo name={job.company} domain={job.companyDomain} className="job-row__avatar" />
            <div className="job-row__main">
              <div className="job-row__title-line">
                <span className="job-row__title">{job.title}</span>
                {job.roleType !== 'Other' && (
                  <span className="job-row__tag">{job.roleType}</span>
                )}
              </div>
              <div className="job-row__company">
                {job.company} &middot; {job.location || 'Location unspecified'}
              </div>
            </div>
            <div className="job-row__meta">
              {formatDate(job.postedAt) && <span>{formatDate(job.postedAt)}</span>}
              {job.workplaceType && <span className="job-row__badge">{job.workplaceType}</span>}
              {job.employmentType && <span className="job-row__badge">{job.employmentType}</span>}
            </div>
          </Link>
        ))}
      </div>

      {!waiting && visible.length < matching && (
        <button
          type="button"
          className="jobs-board__load-more"
          onClick={() => {
            // After a failed fetch, pressing again retries it.
            if (failed) setFailed(false);
            else setVisibleCount((v) => v + PAGE_SIZE);
          }}
        >
          {failed ? 'Couldn’t load more. Try again' : visibleCount > visible.length ? 'Loading…' : 'Load more roles'}
        </button>
      )}
    </>
  );
}
