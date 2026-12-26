import React from 'react';

interface MoguLogoProps {
  className?: string;
}

export function MoguLogo({ className = '' }: MoguLogoProps) {
  return (
    <span
      className={`inline-flex items-center font-display font-extrabold tracking-[0.14em] text-white select-none ${className}`}
      aria-label="MOGU"
    >
      <span aria-hidden="true">M</span>
      <svg
        viewBox="0 0 32 32"
        aria-hidden="true"
        className="w-[0.96em] h-[0.96em] mx-[0.04em] -mt-[0.04em] shrink-0"
      >
        <circle cx="16" cy="16" r="14.5" fill="#FFFFFF" />
        {/* Two black "^" happy eyes, no mouth */}
        <path
          d="M7.5 17 L10.75 11.5 L14 17"
          fill="none"
          stroke="#09090B"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M18 17 L21.25 11.5 L24.5 17"
          fill="none"
          stroke="#09090B"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span aria-hidden="true">GU</span>
    </span>
  );
}
