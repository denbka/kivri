import React, { useState } from 'react';
import { AppRegistry } from 'react-native';
import { Progress, Training } from './screens';

function App() {
  const [lastLesson, setLastLesson] = useState<string>();

  if (lastLesson) return <Progress lessonId={lastLesson} />;

  return <Training lessonId="lesson-12" onComplete={setLastLesson} />;
}

AppRegistry.registerComponent('CompositionDemo', () => App);
