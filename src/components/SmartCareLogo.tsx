import React, { useId } from 'react';

interface SmartCareLogoProps {
  size?: 'sm' | 'md';
  showWordmark?: boolean;
}

export const SmartCareLogo: React.FC<SmartCareLogoProps> = ({
  size = 'md',
  showWordmark = true,
}) => {
  const uid = useId().replace(/:/g, '');
  const bgGradId = `smartcare_seal_bg_${uid}`;
  const goldGradId = `smartcare_seal_gold_${uid}`;
  const iconDimensions = size === 'sm' ? 'w-5 h-5' : 'w-8 h-8';

  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <svg
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className={`${iconDimensions} shrink-0`}
      >
        <defs>
          <linearGradient id={bgGradId} x1="6" y1="4" x2="34" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#115E59" />
            <stop offset="55%" stopColor="#0D4844" />
            <stop offset="100%" stopColor="#082D2B" />
          </linearGradient>
          <linearGradient id={goldGradId} x1="8" y1="6" x2="32" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ECD08B" />
            <stop offset="50%" stopColor="#CFA652" />
            <stop offset="100%" stopColor="#A98234" />
          </linearGradient>
        </defs>

        {/* Outer Precision Octagonal Crest */}
        <path
          d="M13.2 3.5H26.8L36.5 13.2V26.8L26.8 36.5H13.2L3.5 26.8V13.2L13.2 3.5Z"
          fill={`url(#${bgGradId})`}
        />

        {/* Subtle Architectural Top-Left Facet */}
        <path
          d="M13.2 3.5H26.8L36.5 13.2L20 20L3.5 26.8V13.2L13.2 3.5Z"
          fill="#FFFFFF"
          fillOpacity="0.04"
        />

        {/* Engraved Satin-Gold Inner Octagon Bezel */}
        <path
          d="M14.37 6.4H25.63L33.6 14.37V25.63L25.63 33.6H14.37L6.4 25.63V14.37L14.37 6.4Z"
          stroke={`url(#${goldGradId})`}
          strokeWidth="1.25"
        />

        {/* Chamfered Swiss Precision Medical Cross */}
        <path
          d="M17.5 10.9L18.4 10H21.6L22.5 10.9V17.5H29.1L30 18.4V21.6L29.1 22.5H22.5V29.1L21.6 30H18.4L17.5 29.1V22.5H10.9L10 21.6V18.4L10.9 17.5H17.5V10.9Z"
          fill="#FFFFFF"
        />

        {/* Precision Satin-Gold Center Diamond */}
        <path
          d="M20 17.4L22.6 20L20 22.6L17.4 20L20 17.4Z"
          fill={`url(#${goldGradId})`}
        />
      </svg>

      {showWordmark && (
        <span className="font-display text-[21px] leading-none tracking-[-0.02em] text-slate-900">
          <span className="font-semibold">Smart</span>
          <span className="font-bold text-teal-800">Care</span>
        </span>
      )}
    </span>
  );
};
