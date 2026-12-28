import { pageMetadata } from '../../../lib/seo';
import { Suspense } from 'react';
import { getAllJobs } from '../../../lib/ats';
import JobsBoard from '../../../components/JobsBoard';
import FeaturedJobs from '../../../components/FeaturedJobs';

// getAllJobs() itself has no cache of its own - manual postings read live
// from Prismic, ATS-sourced jobs read live from the ats_jobs Supabase table
// (populated once a day by the cron-triggered app/api/sync-jobs route, not
// by this page). This revalidate window just governs how often the page
// itself regenerates; a Prismic publish busts it sooner via revalidatePath.
export const revalidate = 3600;

export const metadata = pageMetadata({
  title: 'Defence Tech Jobs and Careers',
  description: 'Open roles across UK and European defence technology companies, updated daily.',
  path: '/careers',
});

const unique = (values) => Array.from(new Set(values.filter(Boolean))).sort();

// The choices in the filter menus, worked out from every role.
const filterOptions = (jobs) => ({
  roleTypes: unique(jobs.map((job) => job.roleType)),
  countries: unique(jobs.flatMap((job) => job.locations.map((loc) => loc.country))),
  workplaceTypes: unique(jobs.map((job) => job.workplaceType)),
});

export default async function JobsPage() {
  const jobs = await getAllJobs();

  // Derived from the jobs themselves (not lib/ats.js's COMPANIES) so a
  // manually-posted job's company shows up as its own Company filter
  // option too, not just the three hardcoded ATS sources.
  const companies = Array.from(
    new Map(jobs.map((job) => [job.companySlug, { name: job.company, slug: job.companySlug }])).values()
  ).sort((a, b) => a.name.localeCompare(b.name));

  // Featured jobs also appear in the regular list below (not deduped) —
  // capped at 3, taking the most recently posted if more than 3 are
  // flagged featured in Prismic, since jobs is already sorted newest-first.
  const featuredJobs = jobs.filter((job) => job.featured).slice(0, 3);

  return (
    <div className="container page">
      <div className="jobs-board__header">
        <h1>Defence Tech Careers</h1>
      </div>
      <FeaturedJobs jobs={featuredJobs} />
      {/* JobsBoard reads/writes its filters via useSearchParams(), which
          requires a Suspense boundary so that dynamic read doesn't bail
          the whole (otherwise static/ISR) page out of static rendering. */}
      <Suspense fallback={null}>
        {/* Only the first 30 roles are sent; JobsBoard fetches the rest if asked. */}
        <JobsBoard jobs={jobs.slice(0, 30)} total={jobs.length} companies={companies} options={filterOptions(jobs)} />
      </Suspense>
    </div>
  );
}
