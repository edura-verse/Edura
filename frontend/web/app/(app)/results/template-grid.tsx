'use client';

import { useState } from 'react';
import s from './certificates.module.css';

export interface Template {
  key: string;
  name: string;
  layout: string;
  orientation: 'landscape' | 'portrait';
}

/** The 50 built-in certificate looks as thumbnails, filterable by layout, with a sample PDF. */
export function TemplateGrid({
  templates,
  value,
  onChange,
}: {
  templates: Template[];
  value: string;
  onChange: (key: string) => void;
}) {
  const [layout, setLayout] = useState('');
  const layouts = [...new Map(templates.map((t) => [t.layout, t.name.split(' · ')[0]]))];
  const shown = templates.filter((t) => !layout || t.layout === layout);
  return (
    <div className="stack-sm">
      <div className="row">
        <label>
          Layout
          <select value={layout} onChange={(e) => setLayout(e.target.value)}>
            <option value="">All layouts</option>
            {layouts.map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {value && (
          <a
            className="btn secondary small"
            href={`/api/certificates/templates/${value}/pdf`}
            download
          >
            Preview PDF
          </a>
        )}
      </div>
      <div className={s.grid}>
        {shown.map((t) => (
          <button
            key={t.key}
            type="button"
            className={s.tpl}
            aria-pressed={t.key === value}
            onClick={() => onChange(t.key)}
          >
            {/* biome-ignore lint/performance/noImgElement: small static thumbnails, no resizing needed */}
            <img src={`/certificate-templates/${t.key}.png`} alt="" loading="lazy" />
            {t.name}
          </button>
        ))}
      </div>
    </div>
  );
}
