import { pageMetadata } from '../../../lib/seo';
import ContactForm from '../../../components/ContactForm';

export const metadata = pageMetadata({
  title: 'Contact',
  description: 'Contact the Fox and Lion editorial team with questions, corrections or story tips.',
  path: '/contact',
});

export default function ContactPage() {
  return (
    <div className="container page">
      <h1>Contact</h1>
      <p style={{ color: 'var(--color-text-body)', maxWidth: '680px' }}>
        Have a question or something to raise with the editorial team? Send us a message
        and we&rsquo;ll get back to you.
      </p>

      <ContactForm />
    </div>
  );
}
