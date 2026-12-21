import React, { useRef, useState } from 'react';
import { ImagePlus, RefreshCw, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { ProductThumbnail } from './ProductThumbnail';

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 8 * 1024 * 1024;

interface ProductImageUploaderProps {
  productName: string;
  currentImageUrl?: string | null;
  previewUrl: string | null;
  removed: boolean;
  onSelectFile: (file: File, objectUrl: string) => void;
  onRemove: () => void;
  error: string | null;
  onError: (msg: string | null) => void;
}

export const ProductImageUploader: React.FC<ProductImageUploaderProps> = ({
  productName,
  currentImageUrl,
  previewUrl,
  removed,
  onSelectFile,
  onRemove,
  error,
  onError,
}) => {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const effectiveSrc = previewUrl ?? (removed ? null : currentImageUrl ?? null);

  const validateAndAccept = (file: File | undefined | null) => {
    if (!file) return;
    if (!ALLOWED_TYPES.has(file.type) || file.size <= 0 || file.size > MAX_BYTES) {
      onError(t('productImage.invalidFile'));
      return;
    }
    onError(null);
    const url = URL.createObjectURL(file);
    onSelectFile(file, url);
  };

  return (
    <div className="field" style={{ gridColumn: '1 / -1' }} data-testid="product-image-uploader">
      <label>{t('productImage.label')}</label>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          validateAndAccept(e.dataTransfer.files?.[0]);
        }}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          padding: 14,
          borderRadius: 12,
          border: `2px dashed ${dragging ? '#0d9488' : '#cbd5e1'}`,
          background: dragging ? '#f0fdfa' : '#f8fafc',
          transition: 'all 0.15s ease',
          flexWrap: 'wrap',
        }}
      >
        <ProductThumbnail
          src={effectiveSrc}
          name={productName || 'LEDAR'}
          size="preview"
          testId="product-image-preview"
        />

        <div style={{ flex: 1, minWidth: 200 }}>
          <p style={{ margin: '0 0 10px', fontSize: 13, color: '#475569' }}>
            {t('productImage.dropHint')}
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-ref-outline"
              onClick={() => inputRef.current?.click()}
              data-testid="product-image-choose-btn"
            >
              {effectiveSrc ? <RefreshCw size={14} /> : <ImagePlus size={14} />}
              <span>{effectiveSrc ? t('productImage.replace') : t('productImage.choose')}</span>
            </button>
            {effectiveSrc && (
              <button
                type="button"
                className="btn-ref-outline"
                style={{ color: '#dc2626', borderColor: '#fecaca' }}
                onClick={() => {
                  if (inputRef.current) inputRef.current.value = '';
                  onError(null);
                  onRemove();
                }}
                data-testid="product-image-remove-btn"
              >
                <Trash2 size={14} />
                <span>{t('productImage.remove')}</span>
              </button>
            )}
          </div>
          {error && (
            <div style={{ marginTop: 8, fontSize: 12.5, color: '#dc2626', fontWeight: 600 }} data-testid="product-image-error">
              {error}
            </div>
          )}
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          style={{ display: 'none' }}
          onChange={(e) => validateAndAccept(e.target.files?.[0])}
          data-testid="product-image-input"
        />
      </div>
    </div>
  );
};
