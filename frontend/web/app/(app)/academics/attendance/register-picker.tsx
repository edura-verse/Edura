'use client';

import { useState } from 'react';

/**
 * Class and course for the attendance form (a plain GET form): the course list follows the class
 * picked, so a teacher with several courses in one class chooses which lesson to take.
 * Empty course = the class's daily register.
 */
export function RegisterPicker({
  classes,
  courses,
  classId,
  courseId,
}: {
  classes: { id: string; label: string }[];
  courses: { id: string; name: string; classId: string }[];
  classId?: string;
  courseId?: string;
}) {
  const [cls, setCls] = useState(classId ?? '');
  const [course, setCourse] = useState(courseId ?? '');
  const mine = courses.filter((c) => c.classId === cls);
  return (
    <>
      <label>
        Class
        <select
          name="classId"
          value={cls}
          required
          onChange={(e) => {
            setCls(e.target.value);
            setCourse('');
          }}
        >
          <option value="">Choose…</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Course
        <select
          name="courseId"
          value={course}
          disabled={!cls}
          onChange={(e) => setCourse(e.target.value)}
        >
          <option value="">Whole day (class register)</option>
          {mine.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
