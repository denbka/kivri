import type { ComponentType } from 'react';

// The app owns navigation. The screen only knows its input and result.
export type TrainingScreen = ComponentType<{
  lessonId: string;
  onComplete: (lessonId: string) => void;
}>;

export type ProgressScreen = ComponentType<{ lessonId: string }>;
