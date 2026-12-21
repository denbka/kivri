#import "NowPushLaunch.h"
#import <React/RCTUtils.h>

// Only the app's static launch storyboard may cover the swap. Never capture
// a screenshot or present another window over system prompts or other scenes.
static UIView *cover;
static id activation;
static BOOL finished;
static BOOL armed;

BOOL NowPushIsActive(void) {
  UIApplication *app = RCTSharedApplication();
  return app && app.applicationState == UIApplicationStateActive;
}

BOOL NowPushCanActivate(void) {
  return !finished && NowPushIsActive();
}

static void dismiss(void) {
  finished = YES;
  if (activation) {
    [NSNotificationCenter.defaultCenter removeObserver:activation];
    activation = nil;
  }
  [cover removeFromSuperview];
  cover = nil;
}

static void show(void) {
  if (finished || RCTSharedApplication().applicationState == UIApplicationStateBackground)
    return;
  // Even if there is no compatible storyboard, never reload an app that has
  // already outlived its launch window. Recovery of a previous trial still runs.
  if (!armed && NowPushIsActive()) {
    armed = YES;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      dismiss();
    });
  }
  if (cover)
    return;
  UIWindow *window = RCTKeyWindow();
  if (!window || window.windowLevel != UIWindowLevelNormal ||
      window.rootViewController.presentedViewController)
    return;
  NSBundle *bundle = NSBundle.mainBundle;
  NSString *name = [bundle objectForInfoDictionaryKey:@"UILaunchStoryboardName"];
  if (![name isKindOfClass:NSString.class] || ![bundle URLForResource:name withExtension:@"storyboardc"])
    return;

  @try {
    UIStoryboard *storyboard = [UIStoryboard storyboardWithName:name bundle:bundle];
    cover = storyboard.instantiateInitialViewController.view;
    if (!cover)
      return;
    cover.accessibilityElementsHidden = YES;
    cover.frame = window.bounds;
    cover.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    [window addSubview:cover];
  } @catch (NSException *exception) {
    // A missing or incompatible storyboard cannot block a working application.
    dismiss();
    return;
  }
}

void NowPushHoldLaunch(void) {
  // The host creates the RN root immediately after requesting the bundle URL.
  // On a headless wake the window might not exist for hours.
  dispatch_async(dispatch_get_main_queue(), ^{
    if (finished)
      return;
    if (!NowPushIsActive()) {
      activation = [NSNotificationCenter.defaultCenter
          addObserverForName:UIApplicationDidBecomeActiveNotification
                      object:nil
                       queue:NSOperationQueue.mainQueue
                  usingBlock:^(NSNotification *note) {
                    [NSNotificationCenter.defaultCenter removeObserver:activation];
                    activation = nil;
                    show();
                  }];
    }
    show();
  });
}

void NowPushFinishLaunch(void) {
  dispatch_async(dispatch_get_main_queue(), ^{
    dismiss();
  });
}
