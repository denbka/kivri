import React from 'react';
import { Button } from 'react-native';
import type { TrainingScreen } from '../contract';

export const Training: TrainingScreen = ({ lessonId, onComplete }) => (
  <Button testID="training-local" title="Finish" onPress={() => onComplete(lessonId)} />
);
