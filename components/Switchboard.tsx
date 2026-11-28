import { JACK_PITCH, JACK_RADIUS } from '@/lib/board';

/** What the three kinds of jack mean, drawn as the board draws them. */
export function BoardLegend({ dropName, lit }: { dropName: string; lit: number }) {
  const keys = [
    { className: undefined, label: 'A listing' },
    { className: 'o', label: 'Official' },
    ...(lit > 0 ? [{ className: 'l', label: `Added in ${dropName}` }] : []),
    ...(lit > 0 ? [{ className: 'o l', label: 'Both' }] : []),
  ];
  return (
    <ul className="jacks flex flex-wrap gap-x-5 gap-y-1 text-[15px] font-semibold">
      {keys.map(({ className, label }) => (
        <li key={label} className="flex items-center gap-1.5">
          <svg viewBox={`0 0 ${JACK_PITCH} ${JACK_PITCH}`} width={JACK_PITCH} height={JACK_PITCH} aria-hidden="true">
            <g className={className}>
              <circle cx={JACK_PITCH / 2} cy={JACK_PITCH / 2} r={JACK_RADIUS} />
            </g>
          </svg>
          {label}
        </li>
      ))}
    </ul>
  );
}
