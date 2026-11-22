import type { harness } from './harness.js';
import { made, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;

/** A chapter > section > lesson in a course, with one text block. Published unless told otherwise. */
export async function lessonIn(
  h: H,
  w: World,
  o: {
    title?: string;
    skill?: string;
    publish?: boolean;
    courseId?: string;
    cookie?: string;
    blocks?: unknown[];
  } = {},
) {
  const cookie = o.cookie ?? w.teacher.cookie;
  const courseId = o.courseId ?? w.course.id;
  const node = (body: Record<string, unknown>) =>
    made<{ id: string }>(h.call('POST', `/content/courses/${courseId}/nodes`, cookie, body));
  const chapter = await node({ kind: 'chapter', title: 'Chapter' });
  const section = await node({ kind: 'section', parentId: chapter.id, title: 'Section' });
  const lesson = await node({
    kind: 'lesson',
    parentId: section.id,
    title: o.title ?? 'Lesson',
    skill: o.skill,
  });
  await made(
    h.call('PUT', `/content/nodes/${lesson.id}/blocks`, cookie, {
      blocks: o.blocks ?? [{ kind: 'text', body: 'Hello class' }],
    }),
  );
  if (o.publish !== false) {
    for (const n of [chapter, section, lesson])
      await made(h.call('PATCH', `/content/nodes/${n.id}`, cookie, { status: 'published' }));
  }
  return { chapter: chapter.id, section: section.id, lesson: lesson.id };
}

export const complete = (h: H, cookie: string, lessonId: string) =>
  h.call('POST', `/content/mine/lessons/${lessonId}/complete`, cookie);
