import React from 'react';
import { Text } from 'react-native';
import type { ProgressScreen } from '../contract';

export const Progress: ProgressScreen = ({ lessonId }) => (
  <Text testID="progress-v1">Completed {lessonId}</Text>
);
