import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const stock = String.raw`REACT_NATIVE_XCODE=\"$REACT_NATIVE_PATH/scripts/react-native-xcode.sh\"\n`;
const capture = String.raw`KIVRI_XCODE=\"$PROJECT_DIR/../node_modules/@kivri/react-native-sdk/scripts/bundle-ios.sh\"\nif [ -x \"$KIVRI_XCODE\" ]; then REACT_NATIVE_XCODE=\"$KIVRI_XCODE\"; fi\n`;

export function capturePhase(before, enable) {
  if (before.split(stock).length !== 2) return;
  if (enable) {
    if (!before.includes('KIVRI_XCODE')) return before.replace(stock, () => stock + capture);
  } else if (before.includes(stock + capture)) {
    const updated = before.replace(stock + capture, () => stock);
    if (!updated.includes('KIVRI_XCODE')) return updated;
  }
}

// Only touch the single standard React Native shell phase. Keep its original
// command as a fallback for older SDKs and never rewrite a custom wrapper.
export function xcodeCapture(root, enable) {
  const ios = join(root, 'ios');
  if (!lstatSync(ios, { throwIfNoEntry: false })?.isDirectory()) return;
  const projects = readdirSync(ios, { withFileTypes: true }).filter(
    (entry) => entry.isDirectory() && entry.name.endsWith('.xcodeproj'),
  );
  if (projects.length !== 1) return;
  const file = join(ios, projects[0].name, 'project.pbxproj');
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1) return;
  const before = readFileSync(file, 'utf8');
  const content = capturePhase(before, enable);
  if (content !== undefined) return { file, before, content };
}
