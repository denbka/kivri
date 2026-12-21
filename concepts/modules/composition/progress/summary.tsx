import React from 'react';
import { Text, View } from 'react-native';
import type { ProgressScreen } from '../contract';

export const Progress: ProgressScreen = ({ lessonId }) => (
  <View testID="progress-summary">
    <Text>Lesson complete</Text>
    <Text>{lessonId}</Text>
  </View>
);
