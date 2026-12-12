import React from 'react';

export default function LogoBackground({
  logoUrl,
  logoSize = 40,      // Width/height of the PNG logo in pixels
  spacing = 120,      // Grid size (higher = more space between logos)
  opacity = 0.05,     // 0.03 to 0.08 is best for a subtle/discrete look
  children
}) {
  const halfGrid = spacing / 2;
  const offset = (halfGrid - logoSize) / 2;

  return (
    <div style={{ position: 'relative', minHeight: '100vh', width: '100%' }}>
      {/* Background Pattern Layer */}
      <svg
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          opacity: opacity,
          zIndex: 0,
        }}
      >
        <defs>
          <pattern
            id="half-drop-logo-pattern"
            width={spacing}
            height={spacing}
            patternUnits="userSpaceOnUse"
          >
            {/* Top-Left Logo */}
            <image
              href={logoUrl}
              x={offset}
              y={offset}
              width={logoSize}
              height={logoSize}
            />
            {/* Staggered / Half-Drop Offset Logo */}
            <image
              href={logoUrl}
              x={halfGrid + offset}
              y={halfGrid + offset}
              width={logoSize}
              height={logoSize}
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#half-drop-logo-pattern)" />
      </svg>

      {/* Main Page Content */}
      <div style={{ position: 'relative', zIndex: 1 }}>
        {children}
      </div>
    </div>
  );
}