#!/bin/sh
set -e
"$REACT_NATIVE_PATH/scripts/react-native-xcode.sh"
case "$CONFIGURATION" in
  *Debug*) exit 0 ;;
esac
if [ -z "$SKIP_BUNDLING" ] && [ "$USE_HERMES" != false ] && [ "${BUNDLE_NAME:-main}" = main ]; then
  bundle="$CONFIGURATION_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/main.jsbundle"
  if [ -f "$bundle" ]; then
    "${NODE_BINARY:-node}" "$(dirname "$0")/capture.mjs" ios "$PROJECT_DIR/.." "$bundle" ||
      echo 'warning: Kivri could not save the local Hermes base.'
  fi
fi
