import type { Verdict } from '@/lib/insights/types';
import VerdictTab from '../beranda/VerdictTab';

const tag = 'flex h-[27px] items-center bg-primary-tint px-3 font-mono text-xs font-medium text-primary uppercase';

/** A chat card's top edge: the verdict tab and the source and category tags, as on a Beranda card. */
export default function TrendLabels({ verdict, tags }: { verdict: Verdict | null; tags: string[] }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      {verdict && <VerdictTab verdict={verdict} />}
      {tags.length > 0 && (
        <ul aria-label="Sumber dan kategori" className="flex min-w-0 flex-wrap gap-[5px]">
          {tags.map((label) => (
            <li key={label} className={tag}>
              {label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
