import React from 'react';

interface MoguLogoProps {
  className?: string;
}

export function MoguLogo({ className = '' }: MoguLogoProps) {
  return (
    <span
      className={`inline-flex items-center font-display font-extrabold tracking-[0.14em] select-none ${className}`}
      aria-label="MOGU"
    >
      <span aria-hidden="true">M</span>
      <svg
        viewBox="0 0 32 32"
        aria-hidden="true"
        className="w-[0.96em] h-[0.96em] mx-[0.04em] -mt-[0.04em] shrink-0"
      >
        <circle cx="16" cy="16" r="14.5" fill="#E11D48" />
        {/* Happy squinting eyes */}
        <path
          d="M9.2 13.6 Q11.5 9.8 13.8 13.6"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M18.2 13.6 Q20.5 9.8 22.8 13.6"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        {/* Big joyful smile */}
        <path
          d="M9.2 17.6 C10.6 25 21.4 25 22.8 17.6 Z"
          fill="#FFFFFF"
        />
      </svg>
      <span aria-hidden="true">GU</span>
    </span>
  );
}
