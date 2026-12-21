import React, { useState } from 'react';
import { Button } from 'react-native';
import type { TrainingScreen } from '../contract';

export const Training: TrainingScreen = ({ lessonId, onComplete }) => {
  const [repeated, setRepeated] = useState(false);

  if (repeated) return <Button title="Finish" onPress={() => onComplete(lessonId)} />;

  return <Button testID="training-repeat" title="Repeat" onPress={() => setRepeated(true)} />;
};
