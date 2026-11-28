/**
 * Client-safe sponsor package definitions shared by /advertise, its intake
 * form, and POST /api/sponsor-inquiry.
 *
 * Payment is a Stripe Payment Link sent by email after a request is approved,
 * never a button on /advertise.
 */

export const SPONSOR_EMAIL = 'barnir@agentmail.to';

export const SPONSOR_PACKAGES = [
  {
    id: '1-week',
    name: '1 week',
    includes: ['The homepage Sponsored slot for 7 days', "That week's drop page", 'The Sponsored label for the term'],
    price: '$29',
  },
  {
    id: '4-weeks',
    name: '4 weeks',
    includes: ['The homepage Sponsored slot for 28 days', 'Four weekly drop pages', 'The Sponsored label for the term'],
    price: '$99',
  },
  {
    id: '12-weeks',
    name: '12 weeks',
    includes: ['The homepage Sponsored slot for 84 days', 'Twelve weekly drop pages', 'The Sponsored label for the term'],
    price: '$249',
  },
] as const;

export type SponsorPackageId = (typeof SPONSOR_PACKAGES)[number]['id'];
export const SPONSOR_PACKAGE_IDS = SPONSOR_PACKAGES.map((p) => p.id) as [SponsorPackageId, ...SponsorPackageId[]];
