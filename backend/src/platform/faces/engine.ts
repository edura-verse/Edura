/** One photo, as the face engine read it. */
export interface FaceReading {
  /** Faces found with a detector score >= MIN_SCORE. */
  count: number;
  /** Present only when exactly one face was found. */
  face?: {
    box: [number, number, number, number];
    score: number;
    /** right eye, left eye, nose tip, right mouth corner, left mouth corner (pixels). */
    landmarks: [number, number][];
    /** 128 numbers (SFace). */
    embedding: number[];
  };
}

export interface FaceEngine {
  read(jpeg: Buffer): Promise<FaceReading>;
}

export const FACE_ENGINE = Symbol('FACE_ENGINE');

/** Spec: detector score >= 0.9 and a face box at least 120 px wide (enrolment). */
export const MIN_SCORE = 0.9;
export const MIN_BOX = 120;
