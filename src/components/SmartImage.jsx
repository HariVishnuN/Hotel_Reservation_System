import { useState } from 'react';
import { Building2 } from 'lucide-react';

export function SmartImage({ src, alt, fallbackTitle, style, className = '' }) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        className={`smart-image-fallback ${className}`}
        style={style}
        role="img"
        aria-label={alt}
      >
        <Building2 size={28} color="#0d9488" />
        <span>{fallbackTitle || alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      style={style}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
