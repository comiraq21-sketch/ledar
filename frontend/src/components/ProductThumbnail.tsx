import React, { useState } from 'react';

interface ProductThumbnailProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'pos' | 'preview';
  testId?: string;
}

const SIZE_STYLES: Record<'xs' | 'sm' | 'pos' | 'preview', React.CSSProperties> = {
  xs: { width: 32, height: 32, borderRadius: 7, flexShrink: 0 },
  sm: { width: 42, height: 42, borderRadius: 9, flexShrink: 0 },
  pos: { width: '100%', aspectRatio: '1 / 1', maxHeight: 148, borderRadius: 10 },
  preview: { width: 120, height: 120, borderRadius: 12, flexShrink: 0 },
};

export const ProductThumbnail: React.FC<ProductThumbnailProps> = ({
  src,
  name,
  size = 'sm',
  testId,
}) => {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(src) && !failed;
  const boxStyle = SIZE_STYLES[size];

  return (
    <div
      className={`product-thumb product-thumb-${size}`}
      style={{
        ...boxStyle,
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: showImage
          ? '#f4f7fb'
          : 'linear-gradient(135deg, #0b2142 0%, #0f3a5d 60%, #0d9488 100%)',
        border: '1px solid #e2e8f0',
        position: 'relative',
      }}
      data-testid={testId}
    >
      {showImage ? (
        <img
          src={src!}
          alt={name}
          loading="lazy"
          onError={() => setFailed(true)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
          }}
        />
      ) : (
        /* Elegant LEDAR geometric brand emblem placeholder (not a generic box icon) */
        <svg
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
          style={{ width: size === 'pos' ? 48 : size === 'preview' ? 44 : '62%', height: 'auto' }}
        >
          <rect x="7" y="10" width="7" height="28" rx="2" fill="#ffffff" fillOpacity="0.92" />
          <rect x="17" y="16" width="7" height="22" rx="2" fill="#2dd4bf" />
          <rect x="27" y="22" width="7" height="16" rx="2" fill="#f59e0b" />
          <path d="M12 32L20 38L39 15" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </div>
  );
};
