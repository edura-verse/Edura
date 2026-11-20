/** A file the school uploaded, shown by what it is. Files are served by the API behind the signed-in session. */
export interface FileRef {
  id: string;
  kind: string | null;
}
export const fileUrl = (id: string) => `/api/files/${id}`;

export function Media({ file, caption }: { file: FileRef; caption?: string | null }) {
  return (
    <figure className="media">
      {file.kind === 'image' && (
        // biome-ignore lint/performance/noImgElement: a private, session-protected file, not a static asset
        <img src={fileUrl(file.id)} alt={caption ?? ''} loading="lazy" />
      )}
      {file.kind === 'audio' && (
        // biome-ignore lint/a11y/useMediaCaption: teacher-supplied audio clips have no captions to offer
        <audio controls preload="none" src={fileUrl(file.id)} />
      )}
      {file.kind === 'pdf' && (
        <a className="btn secondary" href={fileUrl(file.id)} download>
          Download the PDF{caption ? `: ${caption}` : ''}
        </a>
      )}
      {caption && file.kind !== 'pdf' && <figcaption>{caption}</figcaption>}
    </figure>
  );
}
