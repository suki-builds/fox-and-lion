import { pageMetadata } from '../../../lib/seo';
import Link from 'next/link';
import SubmissionPortalForm from '../../../components/SubmissionPortalForm';

export const metadata = pageMetadata({
  title: 'Submission Portal',
  description: 'Pitch an analysis piece to the Fox and Lion editors.',
  path: '/submission-portal',
});

export default function SubmissionPortalPage() {
  return (
    <div className="container page">
      <h1>Submission Portal</h1>
      <p style={{ color: 'var(--color-text-body)', maxWidth: '680px' }}>
        Before pitching, please read our{' '}
        <Link prefetch={false} href="/submission-guidelines" style={{ color: 'var(--color-accent)' }}>
          Submissions Guidelines
        </Link>{' '}
        in full &mdash; it will save contributors and editors alike a great deal of time.
      </p>

      <div className="submission-layout">
        <SubmissionPortalForm />
        <aside className="submission-sidebar">
          <div className="submission-sidebar__box">
            <p>Read the full submissions guidelines before you pitch.</p>
            <Link prefetch={false} href="/submission-guidelines" className="submission-sidebar__link">
              Submissions Guidelines &rarr;
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
