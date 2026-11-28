'use client';

import { useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import { SPONSOR_EMAIL, SPONSOR_PACKAGES, type SponsorPackageId } from '@/lib/sponsor-packages';

type FormStatus =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'received'; message: string }
  | { kind: 'rate_limited'; message: string }
  | { kind: 'error'; message: string };

const LISTING_MIN = 2;
const LISTING_MAX = 200;
const TARGET_MAX = 120;
const NOTE_MAX = 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const INPUT_CLASS =
  'w-full rounded-none border-2 border-[var(--dir-ink)]! bg-[var(--dir-paper)] p-3 text-[17px] text-[var(--dir-ink)] placeholder:text-[var(--dir-muted)] focus:outline-2 focus:outline-offset-2 focus:outline-[var(--dir-ink)]';

export function SponsorInquiryForm() {
  const [listing, setListing] = useState('');
  const [email, setEmail] = useState('');
  const [tier, setTier] = useState<SponsorPackageId>('4-weeks');
  const [target, setTarget] = useState('');
  const [note, setNote] = useState('');
  const [website, setWebsite] = useState('');
  const [status, setStatus] = useState<FormStatus>({ kind: 'idle' });

  function resetForm() {
    setListing('');
    setEmail('');
    setTier('4-weeks');
    setTarget('');
    setNote('');
    setWebsite('');
    setStatus({ kind: 'idle' });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedListing = listing.trim();
    const trimmedEmail = email.trim();

    if (trimmedListing.length < LISTING_MIN) {
      setStatus({
        kind: 'error',
        message: 'Enter your company or listing name, slug, or product URL.',
      });
      return;
    }
    if (!EMAIL_RE.test(trimmedEmail)) {
      setStatus({
        kind: 'error',
        message: 'Enter a valid work email address so we can reply with availability.',
      });
      return;
    }

    const payload: Record<string, string> = {
      listing: trimmedListing.slice(0, LISTING_MAX),
      email: trimmedEmail,
      tier,
    };
    const trimmedTarget = target.trim();
    if (trimmedTarget) payload.target = trimmedTarget.slice(0, TARGET_MAX);
    const trimmedNote = note.trim();
    if (trimmedNote) payload.note = trimmedNote.slice(0, NOTE_MAX);
    if (website) payload.website = website;

    setStatus({ kind: 'submitting' });
    try {
      const res = await fetch('/api/sponsor-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as { status?: string; message?: string } | null;

      if (res.status === 202 || data?.status === 'received') {
        setStatus({
          kind: 'received',
          message:
            data?.message ??
            'Request received. The maintainer reviews every sponsor request manually and will reply to your work email.',
        });
        return;
      }

      if (res.status === 429) {
        const retryHeader = Number.parseInt(res.headers.get('Retry-After') ?? '', 10);
        const fallback =
          Number.isFinite(retryHeader) && retryHeader > 0
            ? `Too many requests right now. Try again in about ${Math.ceil(retryHeader / 60)} minutes, or email ${SPONSOR_EMAIL}.`
            : `Too many requests right now. Please try again later, or email ${SPONSOR_EMAIL}.`;
        setStatus({
          kind: 'rate_limited',
          message: data?.message ?? fallback,
        });
        return;
      }

      setStatus({
        kind: 'error',
        message: data?.message ?? `Could not send your request (HTTP ${res.status}). Email ${SPONSOR_EMAIL} instead.`,
      });
    } catch {
      setStatus({
        kind: 'error',
        message: `Network error while sending your request. Please try again or email ${SPONSOR_EMAIL}.`,
      });
    }
  }

  if (status.kind === 'received') {
    return (
      <div className="border-[3px] border-[var(--dir-ink)]! p-6" role="status">
        <p className="text-lg font-bold mb-2">Sponsor request received</p>
        <p className="text-[16px] leading-relaxed text-[var(--dir-muted)] mb-5">{status.message}</p>
        <button
          type="button"
          onClick={resetForm}
          className="inline-flex min-h-10 items-center rounded-none border-2 border-[var(--dir-ink)]! bg-[var(--dir-paper)] px-4 text-sm font-extrabold uppercase tracking-[0.06em] text-[var(--dir-ink)] hover:bg-[var(--dir-yellow)] hover:text-[var(--dir-on-yellow)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dir-ink)]"
        >
          Send another request
        </button>
      </div>
    );
  }

  const pending = status.kind === 'submitting';

  return (
    <form onSubmit={handleSubmit} noValidate className="text-left space-y-5">
      <div>
        <label htmlFor="sponsor-listing" className="dir-label block mb-1.5">
          Company or listing
        </label>
        <input
          id="sponsor-listing"
          name="listing"
          type="text"
          required
          minLength={LISTING_MIN}
          maxLength={LISTING_MAX}
          value={listing}
          onChange={(e) => setListing(e.target.value)}
          placeholder='Listing name, slug, or product URL (e.g. "AgentMail" or https://example.com)'
          className={INPUT_CLASS}
        />
      </div>

      <div>
        <label htmlFor="sponsor-email" className="dir-label block mb-1.5">
          Work email
        </label>
        <input
          id="sponsor-email"
          name="email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@company.com"
          className={INPUT_CLASS}
        />
      </div>

      <div>
        <label htmlFor="sponsor-tier" className="dir-label block mb-1.5">
          Package
        </label>
        <select
          id="sponsor-tier"
          name="tier"
          value={tier}
          onChange={(e) => setTier(e.target.value as SponsorPackageId)}
          className={INPUT_CLASS}
        >
          {SPONSOR_PACKAGES.map((pkg) => (
            <option key={pkg.id} value={pkg.id}>
              {pkg.name} — {pkg.price} (one payment)
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="sponsor-target" className="dir-label block mb-1.5">
          Target task or category{' '}
          <span className="font-semibold normal-case tracking-normal text-[var(--dir-muted)]">(optional)</span>
        </label>
        <input
          id="sponsor-target"
          name="target"
          type="text"
          maxLength={TARGET_MAX}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder="e.g. send-and-read-email or Code & DevTools"
          className={INPUT_CLASS}
        />
      </div>

      <div>
        <label htmlFor="sponsor-note" className="dir-label block mb-1.5">
          Note or preferred start week{' '}
          <span className="font-semibold normal-case tracking-normal text-[var(--dir-muted)]">(optional)</span>
        </label>
        <textarea
          id="sponsor-note"
          name="note"
          rows={3}
          maxLength={NOTE_MAX}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Preferred start week, listing URL if not listed yet, or any context for review."
          className={INPUT_CLASS}
        />
      </div>

      {/* Honeypot — hidden from humans */}
      <input
        type="text"
        name="website"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        className="hidden"
        aria-hidden="true"
      />

      <p className="text-[15px] leading-relaxed text-[var(--dir-muted)]">
        Requests go privately to the maintainer for manual review — nothing is published or billed on this page. If
        approved, we reply to your work email with a start week and a Stripe payment link.
      </p>

      {(status.kind === 'error' || status.kind === 'rate_limited') && (
        <p role="alert" className="border-l-[3px] border-[var(--rose)]! pl-3 font-semibold text-[var(--rose)]">
          {status.message}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="inline-flex min-h-11 items-center gap-2 rounded-none border-2 border-[var(--dir-ink)]! bg-[var(--dir-yellow)] px-6 text-lg font-extrabold tracking-[0.02em] text-[var(--dir-on-yellow)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dir-ink)] disabled:cursor-wait disabled:no-underline"
      >
        <Send className="w-4 h-4" aria-hidden="true" />
        {pending ? 'Sending…' : 'Request a slot'}
      </button>

      <p className="text-[14px] text-[var(--dir-muted)]">
        Prefer email? Write to{' '}
        <a
          href={`mailto:${SPONSOR_EMAIL}?subject=${encodeURIComponent('Sponsored slot request — Agent Switchboard')}`}
          className="font-semibold text-[var(--dir-ink)] underline decoration-1 underline-offset-2 hover:decoration-2"
        >
          {SPONSOR_EMAIL}
        </a>
        .
      </p>
    </form>
  );
}
