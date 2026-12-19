/**
 * The Fogcast logo: the name alone, with three bars of fog trailing under it. Three
 * horizontal bars are the weather-chart symbol for fog; here each is shorter and fainter than
 * the one above, as a bank thins out, and the first is lit warm. The bars are sized in em, so
 * the logo scales with its font size.
 */
export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`relative inline-block pb-[0.3em] text-mist-50 ${className}`}>
      <span className="display block leading-none">
        Fog<em>cast</em>
      </span>
      <svg
        aria-hidden="true"
        viewBox="0 0 100 12"
        preserveAspectRatio="none"
        fill="none"
        strokeLinecap="round"
        className="absolute bottom-0 left-[0.04em] h-[0.3em] w-[66%] overflow-visible"
      >
        {/* Each bar slides a little on hover, as banks drift at different speeds. */}
        <path d="M1 1.5h98" stroke="var(--color-runway)" strokeWidth="1.7" vectorEffect="non-scaling-stroke" className="transition-transform duration-700 ease-out group-hover:translate-x-[3px]" />
        <path d="M18 6h74" stroke="currentColor" strokeWidth="1.7" opacity="0.55" vectorEffect="non-scaling-stroke" className="transition-transform duration-700 ease-out group-hover:-translate-x-[3px]" />
        <path d="M38 10.5h42" stroke="currentColor" strokeWidth="1.7" opacity="0.28" vectorEffect="non-scaling-stroke" className="transition-transform duration-700 ease-out group-hover:translate-x-[2px]" />
      </svg>
    </span>
  )
}
